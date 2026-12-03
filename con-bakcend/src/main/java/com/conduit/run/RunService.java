package com.conduit.run;

import com.conduit.pipeline.*;
import com.conduit.storage.SqliteStorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Run management — trigger, list, cancel.
 */
@Service
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);
    private static final String RUNS_PATH = "runs";

    private final SqliteStorageService storageService;
    private final PipelineService pipelineService;
    private final SseEmitterService sseEmitterService;
    private final RunExecutor runExecutor;

    public RunService(
            SqliteStorageService storageService,
            PipelineService pipelineService,
            SseEmitterService sseEmitterService,
            RunExecutor runExecutor
    ) {
        this.storageService = storageService;
        this.pipelineService = pipelineService;
        this.sseEmitterService = sseEmitterService;
        this.runExecutor = runExecutor;
    }

    /**
     * List all runs, optionally filtered by pipelineId.
     */
    public List<Run> list(String pipelineId) {
        List<Run> runs = storageService.readList(RUNS_PATH, Run.class);
        if (pipelineId != null && !pipelineId.isBlank()) {
            runs = runs.stream().filter(r -> r.getPipelineId().equals(pipelineId)).toList();
        }
        runs = new ArrayList<>(runs);
        runs.sort((a, b) -> {
            if (a.getStartedAt() == null) return 1;
            if (b.getStartedAt() == null) return -1;
            return b.getStartedAt().compareTo(a.getStartedAt());
        });
        return runs;
    }

    /**
     * Find a run by ID.
     */
    public Optional<Run> findById(String id) {
        return storageService.readList(RUNS_PATH, Run.class).stream()
                .filter(r -> r.getId().equals(id))
                .findFirst();
    }

    /**
     * Trigger a new pipeline run.
     */
    public Run trigger(String pipelineId, String triggeredBy) {
        Pipeline pipeline = pipelineService.findById(pipelineId)
                .orElseThrow(() -> new RunException("Pipeline not found"));

        if (pipeline.getStatus() != PipelineStatus.ACTIVE) {
            throw new RunException("Pipeline is not active — set it to ACTIVE before running");
        }

        // Validate pipeline git/path, target Docker platform, and per-stage Docker overrides before queuing.
        // Prevents command injection or path traversal even on pipelines saved prior to validation rules.
        List<StageResult> stageResults;
        try {
            PipelineService.validateRepoInputs(pipeline.getRepoUrl(), pipeline.getBranch(), pipeline.getConduitFilePath());
            PipelineService.validateDockerInputs(pipeline.getDockerImage(), pipeline.getDockerRegistry(), pipeline.getDockerPlatform());
            PipelineService.validateStageDockerConfigs(pipeline.getStages());
            stageResults = buildStageResults(pipeline);
        } catch (PipelineService.PipelineException e) {
            throw new RunException(e.getMessage());
        }

        if (stageResults.isEmpty()) {
            throw new RunException("Pipeline has no stages or build steps to execute");
        }

        Run run = new Run(
                pipeline.getId(),
                pipeline.getName(),
                pipeline.getBranch(),
                pipeline.getTrigger() != null ? pipeline.getTrigger().name() : "MANUAL",
                triggeredBy
        );
        run.setStageResults(stageResults);
        // Copy agent routing constraints onto Run so remote agents claim matching jobs atomically via poll.
        // Records whether this run runs locally or waits for a matching remote agent node.
        Pipeline.ExecutionMode executionMode = pipeline.getExecutionMode();
        run.setExecutionMode(executionMode.name());
        run.setTargetAgentId(pipeline.getAgentId());
        run.setTargetAgentLabels(pipeline.getAgentLabels());

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            runs.add(run);
            return runs;
        });
        sseEmitterService.broadcast(run.getId(), run);

        updatePipelineStatus(pipelineId, PipelineStatus.RUNNING);

        // Dispatch LOCAL runs immediately to RunExecutor while leaving AGENT runs QUEUED for agent polling.
        // Avoids executing agent-targeted pipelines inside the controller container.
        if (executionMode == Pipeline.ExecutionMode.AGENT) {
            log.info("Queued agent run '{}' for pipeline '{}' (agentId={}, labels={})",
                    run.getId(), pipeline.getName(), pipeline.getAgentId(), pipeline.getAgentLabels());
        } else {
            log.info("Triggered local run '{}' for pipeline '{}'", run.getId(), pipeline.getName());
            runExecutor.executeRunAsync(run.getId(), pipelineId);
        }

        return run;
    }

    /**
     * Cancel a running or queued run.
     */
    public Run cancel(String id) {
        final Run[] cancelledRun = new Run[1];
        final RunException[] error = new RunException[1];

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            Run run = runs.stream().filter(r -> r.getId().equals(id)).findFirst().orElse(null);
            if (run == null) {
                error[0] = new RunException("Run not found");
                return runs;
            }
            if (run.getStatus() != RunStatus.RUNNING && run.getStatus() != RunStatus.QUEUED) {
                error[0] = new RunException("Run is not running or queued");
                return runs;
            }

            run.setStatus(RunStatus.CANCELLED);
            run.setFinishedAt(Instant.now());
            if (run.getStartedAt() != null) {
                run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
            }

            for (StageResult sr : run.getStageResults()) {
                if (sr.getStatus() == RunStatus.QUEUED || sr.getStatus() == RunStatus.RUNNING) {
                    sr.setStatus(RunStatus.CANCELLED);
                    sr.setFinishedAt(Instant.now());
                    sr.getLogs().add("[CANCELLED]");
                }
            }
            cancelledRun[0] = run;
            return runs;
        });

        if (error[0] != null) {
            throw error[0];
        }

        // Notify RunExecutor immediately so any active subprocess tree is terminated without waiting for DB polling.
        // Restores pipeline status to ACTIVE and broadcasts the cancelled state to connected SSE listeners.
        runExecutor.cancelActiveRun(id);
        sseEmitterService.broadcast(id, cancelledRun[0]);
        updatePipelineStatus(cancelledRun[0].getPipelineId(), PipelineStatus.ACTIVE);

        log.info("Cancelled run '{}'", id);
        return cancelledRun[0];
    }

    private void updatePipelineStatus(String pipelineId, PipelineStatus status) {
        try {
            pipelineService.updateStatus(pipelineId, status);
        } catch (Exception e) {
            log.warn("Failed to update pipeline status: {}", e.getMessage());
        }
    }

    /**
     * Build StageResult list from pipeline definition.
     */
    List<StageResult> buildStageResults(Pipeline pipeline) {
        List<StageResult> results = new ArrayList<>();
        String repo = pipeline.getRepoUrl();
        boolean hasRepo = repo != null && !repo.isBlank();
        String branch = pipeline.getBranch() != null && !pipeline.getBranch().isBlank() ? pipeline.getBranch().trim() : "main";
        String gitCredId = pipeline.getGitCredentialId() != null && !pipeline.getGitCredentialId().isBlank()
                ? pipeline.getGitCredentialId().trim()
                : null;
        String dockerImage = pipeline.getDockerImage() != null && !pipeline.getDockerImage().isBlank()
                ? pipeline.getDockerImage().trim()
                : null;
        String dockerPlatform = pipeline.getDockerPlatform() != null && !pipeline.getDockerPlatform().isBlank()
                ? pipeline.getDockerPlatform().trim()
                : null;
        AgentDockerSpec scriptDefaultAgent = null;

        if (pipeline.getStages() != null && !pipeline.getStages().isEmpty()) {
            // Prepend an authenticated GIT_CHECKOUT stage and map Condition vs Shell stages with dependency edges.
            // Preserves per-stage Docker overrides and upstream dependsOn links for both local and remote DAG execution.
            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch, gitCredId));
            }
            List<Stage> sorted = new ArrayList<>(pipeline.getStages());
            sorted.sort(Comparator.comparingInt(Stage::getOrder));
            for (Stage stage : sorted) {
                StageResult sr;
                if (stage.getType() == Stage.StageType.CONDITION) {
                    sr = StageResult.condition(stage.getId(), stage.getName(), stage.getCondition());
                } else {
                    sr = new StageResult(stage.getId(), stage.getName(), stage.getCommand());
                    if (stage.getDockerImage() != null && !stage.getDockerImage().isBlank()) {
                        sr.setDockerImage(stage.getDockerImage().trim());
                    }
                    if (stage.getDockerPlatform() != null && !stage.getDockerPlatform().isBlank()) {
                        sr.setDockerPlatform(stage.getDockerPlatform().trim());
                    }
                }
                if (stage.getDependsOn() != null && !stage.getDependsOn().isEmpty()) {
                    sr.setDependsOn(new ArrayList<>(stage.getDependsOn()));
                }
                results.add(sr);
            }
        } else if (pipeline.getBuildSteps() != null && !pipeline.getBuildSteps().isEmpty()) {
            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch, gitCredId));
            }
            List<BuildStep> sorted = new ArrayList<>(pipeline.getBuildSteps());
            sorted.sort(Comparator.comparingInt(BuildStep::getOrder));
            for (BuildStep step : sorted) {
                results.add(new StageResult(
                        step.getId(),
                        step.getName() != null && !step.getName().isBlank() ? step.getName() : "Step " + (step.getOrder() + 1),
                        step.getCommand()
                ));
            }
        } else if (pipeline.getDefinitionType() == DefinitionType.CONDUIT_FILE) {
            String filePath = pipeline.getConduitFilePath() != null && !pipeline.getConduitFilePath().isBlank()
                    ? pipeline.getConduitFilePath()
                    : "ConduitFile";
            boolean isWindows = System.getProperty("os.name").toLowerCase().startsWith("windows");

            // Use structured GIT_CHECKOUT and READ_FILE actions instead of shell-interpolated git/cat strings.
            // Keeps user-controlled URLs, branch names, and file paths completely out of shell command evaluation.
            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch, gitCredId));
            }
            results.add(StageResult.readFile(UUID.randomUUID().toString(), filePath));
            results.add(new StageResult(UUID.randomUUID().toString(), "Build", isWindows ? "build.bat" : "sh ./build.sh"));
            results.add(new StageResult(UUID.randomUUID().toString(), "Test", isWindows ? "test.bat" : "sh ./test.sh"));
            results.add(new StageResult(UUID.randomUUID().toString(), "Deploy", isWindows ? "deploy.bat" : "sh ./deploy.sh"));
        } else if (pipeline.getDefinitionType() == DefinitionType.SCRIPT) {
            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch, gitCredId));
            }

            String script = pipeline.getScript();
            if (script != null && !script.isBlank()) {
                // Extract pipeline-level and per-stage Docker agent blocks with balanced braces alongside stage shell commands.
                // Validates any script-supplied image or --platform string before attaching it to queued SHELL stages.
                scriptDefaultAgent = extractTopLevelAgentDocker(script);
                if (scriptDefaultAgent != null) {
                    PipelineService.validateDockerInputs(scriptDefaultAgent.image(), null, scriptDefaultAgent.platform());
                }

                boolean parsedDeclarative = false;
                Pattern stagePattern = Pattern.compile("stage\\s*\\(\\s*['\"]([^'\"]+)['\"]\\s*\\)\\s*\\{");
                Matcher stageMatcher = stagePattern.matcher(script);
                while (stageMatcher.find()) {
                    String stageName = stageMatcher.group(1).trim();
                    int openIdx = stageMatcher.end() - 1;
                    BraceBlock stageBlock = extractBraceBlock(script, openIdx);
                    if (stageBlock == null) {
                        continue;
                    }

                    AgentDockerSpec stageAgent = extractAgentDocker(stageBlock.content());
                    if (stageAgent != null) {
                        PipelineService.validateDockerInputs(stageAgent.image(), null, stageAgent.platform());
                    }

                    String stepSource = stageBlock.content();
                    Matcher stepsMatcher = Pattern.compile("\\bsteps\\s*\\{").matcher(stageBlock.content());
                    if (stepsMatcher.find()) {
                        BraceBlock stepsBlock = extractBraceBlock(stageBlock.content(), stepsMatcher.end() - 1);
                        if (stepsBlock != null) {
                            stepSource = stepsBlock.content();
                        }
                    }

                    List<String> cmds = new ArrayList<>();
                    for (String line : stepSource.split("\\r?\\n")) {
                        String trimmed = line.trim();
                        if (isIgnorableScriptLine(trimmed)) continue;
                        String unwrapped = unwrapShellStep(trimmed);
                        if (!unwrapped.isBlank()) {
                            cmds.add(unwrapped);
                        }
                    }
                    String finalCmd = cmds.isEmpty() ? "echo 'No command'" : String.join(" && ", cmds);

                    StageResult sr = new StageResult(UUID.randomUUID().toString(), stageName, finalCmd);
                    if (stageAgent != null) {
                        sr.setDockerImage(stageAgent.image());
                        sr.setDockerPlatform(stageAgent.platform());
                    }
                    results.add(sr);
                    parsedDeclarative = true;
                    stageMatcher.region(stageBlock.endIndex() + 1, script.length());
                }

                if (!parsedDeclarative) {
                    String[] lines = script.split("\\r?\\n");
                    int stepNum = 1;
                    for (String line : lines) {
                        String trimmed = line.trim();
                        if (isIgnorableScriptLine(trimmed)
                                || trimmed.matches("^(pipeline|stages|steps|post)\\s*\\{$")
                                || trimmed.matches("^agent\\s+\\S+$")
                                || trimmed.equals("{") || trimmed.equals("}")) {
                            continue;
                        }
                        String stageName = "Step " + stepNum + ": " + (trimmed.length() > 30 ? trimmed.substring(0, 30) + "..." : trimmed);
                        String finalCmd = unwrapShellStep(trimmed);
                        if (!finalCmd.isBlank()) {
                            results.add(new StageResult(UUID.randomUUID().toString(), stageName, finalCmd));
                            stepNum++;
                        }
                    }
                }
            } else {
                results.add(new StageResult(UUID.randomUUID().toString(), "Execute Script", "echo 'No script defined'"));
            }

            results.add(new StageResult(UUID.randomUUID().toString(), "Finalize", "echo 'Pipeline complete'"));
        }

        // Resolve effective Docker image and target platform per SHELL stage in precedence: stage -> script agent -> pipeline default.
        // Clears dockerPlatform when no container image applies so host shell stages never carry orphaned platform flags.
        String fallbackImage = (scriptDefaultAgent != null && scriptDefaultAgent.image() != null)
                ? scriptDefaultAgent.image()
                : dockerImage;
        String fallbackPlatform = (scriptDefaultAgent != null && scriptDefaultAgent.platform() != null)
                ? scriptDefaultAgent.platform()
                : dockerPlatform;

        for (StageResult sr : results) {
            if (sr.getAction() != StageResult.StepAction.SHELL) {
                continue;
            }
            String effectiveImage = (sr.getDockerImage() != null && !sr.getDockerImage().isBlank())
                    ? sr.getDockerImage().trim()
                    : fallbackImage;
            String effectivePlatform = (sr.getDockerPlatform() != null && !sr.getDockerPlatform().isBlank())
                    ? sr.getDockerPlatform().trim()
                    : fallbackPlatform;

            sr.setDockerImage(effectiveImage);
            sr.setDockerPlatform(effectiveImage != null ? effectivePlatform : null);
        }

        return results;
    }

    private static AgentDockerSpec extractTopLevelAgentDocker(String script) {
        int stagesIdx = script.indexOf("stages");
        String header = stagesIdx > 0 ? script.substring(0, stagesIdx) : script;
        return extractAgentDocker(header);
    }

    // Parse Groovy `agent { docker { image '...' [platform '...'] } }` or shorthand `agent { docker '...' }` blocks.
    // Lets declarative pipeline scripts specify per-stage or pipeline-wide multi-arch build containers safely.
    private static AgentDockerSpec extractAgentDocker(String block) {
        if (block == null || block.isBlank()) {
            return null;
        }
        Matcher agentMatcher = Pattern.compile("\\bagent\\s*\\{").matcher(block);
        if (!agentMatcher.find()) {
            return null;
        }
        BraceBlock agentBlock = extractBraceBlock(block, agentMatcher.end() - 1);
        if (agentBlock == null) {
            return null;
        }

        String body = agentBlock.content();
        Matcher shortDocker = Pattern.compile("\\bdocker\\s+['\"]([^'\"]+)['\"]").matcher(body);
        if (shortDocker.find()) {
            return new AgentDockerSpec(shortDocker.group(1).trim(), null);
        }

        Matcher dockerBlockMatcher = Pattern.compile("\\bdocker\\s*\\{").matcher(body);
        if (!dockerBlockMatcher.find()) {
            return null;
        }
        BraceBlock dockerBlock = extractBraceBlock(body, dockerBlockMatcher.end() - 1);
        if (dockerBlock == null) {
            return null;
        }

        String dockerBody = dockerBlock.content();
        Matcher imageMatcher = Pattern.compile("\\bimage\\s+['\"]([^'\"]+)['\"]").matcher(dockerBody);
        if (!imageMatcher.find()) {
            return null;
        }
        String image = imageMatcher.group(1).trim();
        Matcher platformMatcher = Pattern.compile("\\bplatform\\s+['\"]([^'\"]+)['\"]").matcher(dockerBody);
        String platform = platformMatcher.find() ? platformMatcher.group(1).trim() : null;
        return new AgentDockerSpec(image, platform);
    }

    private static BraceBlock extractBraceBlock(String source, int openBraceIndex) {
        if (openBraceIndex < 0 || openBraceIndex >= source.length() || source.charAt(openBraceIndex) != '{') {
            return null;
        }
        int depth = 0;
        char quote = 0;
        boolean escaped = false;
        for (int i = openBraceIndex; i < source.length(); i++) {
            char ch = source.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch == '\\' && quote != 0) {
                escaped = true;
                continue;
            }
            if (quote != 0) {
                if (ch == quote) quote = 0;
                continue;
            }
            if (ch == '\'' || ch == '"') {
                quote = ch;
                continue;
            }
            if (ch == '{') {
                depth++;
            } else if (ch == '}') {
                depth--;
                if (depth == 0) {
                    return new BraceBlock(source.substring(openBraceIndex + 1, i), i);
                }
            }
        }
        return null;
    }

    private static String unwrapShellStep(String raw) {
        String trimmed = raw.trim().replaceFirst(";\\s*$", "").trim();
        Matcher m = Pattern.compile("^sh\\s*\\(?\\s*(['\"])([\\s\\S]*)\\1\\s*\\)?$").matcher(trimmed);
        if (m.matches()) {
            return m.group(2).trim();
        }
        return raw.trim();
    }

    private static boolean isIgnorableScriptLine(String line) {
        return line.isEmpty() || line.startsWith("//") || line.startsWith("#")
                || line.startsWith("/*") || line.startsWith("*") || line.startsWith("*/");
    }

    private record BraceBlock(String content, int endIndex) {}

    private record AgentDockerSpec(String image, String platform) {}

    // --- Exception ---

    public static class RunException extends RuntimeException {
        public RunException(String message) {
            super(message);
        }
    }
}
