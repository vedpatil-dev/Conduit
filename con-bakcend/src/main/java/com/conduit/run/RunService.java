package com.conduit.run;

import com.conduit.pipeline.*;
import com.conduit.storage.SqliteStorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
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

        // Validate pipeline git/path fields before queuing so unsafe inputs fail fast as RunException.
        // Prevents command injection or path traversal even on pipelines saved prior to validation rules.
        try {
            PipelineService.validateRepoInputs(pipeline.getRepoUrl(), pipeline.getBranch(), pipeline.getConduitFilePath());
        } catch (PipelineService.PipelineException e) {
            throw new RunException(e.getMessage());
        }

        List<StageResult> stageResults = buildStageResults(pipeline);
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

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            runs.add(run);
            return runs;
        });
        sseEmitterService.broadcast(run.getId(), run);

        log.info("Triggered run '{}' for pipeline '{}'", run.getId(), pipeline.getName());

        updatePipelineStatus(pipelineId, PipelineStatus.RUNNING);

        // Invoke async execution on the separate RunExecutor bean so Spring's @Async proxy dispatches to a worker thread.
        // Keeps POST /trigger non-blocking instead of running the whole build synchronously on the HTTP request thread.
        runExecutor.executeRunAsync(run.getId(), pipelineId);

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
    private List<StageResult> buildStageResults(Pipeline pipeline) {
        List<StageResult> results = new ArrayList<>();

        if (pipeline.getStages() != null && !pipeline.getStages().isEmpty()) {
            List<Stage> sorted = new ArrayList<>(pipeline.getStages());
            sorted.sort(Comparator.comparingInt(Stage::getOrder));
            for (Stage stage : sorted) {
                results.add(new StageResult(stage.getId(), stage.getName(), stage.getCommand()));
            }
        } else if (pipeline.getBuildSteps() != null && !pipeline.getBuildSteps().isEmpty()) {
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
            String repo = pipeline.getRepoUrl();
            boolean hasRepo = repo != null && !repo.isBlank();
            String branch = pipeline.getBranch() != null && !pipeline.getBranch().isBlank() ? pipeline.getBranch() : "main";
            String filePath = pipeline.getConduitFilePath() != null && !pipeline.getConduitFilePath().isBlank()
                    ? pipeline.getConduitFilePath()
                    : "ConduitFile";
            boolean isWindows = System.getProperty("os.name").toLowerCase().startsWith("windows");

            // Use structured GIT_CHECKOUT and READ_FILE actions instead of shell-interpolated git/cat strings.
            // Keeps user-controlled URLs, branch names, and file paths completely out of shell command evaluation.
            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch));
            }
            results.add(StageResult.readFile(UUID.randomUUID().toString(), filePath));
            results.add(new StageResult(UUID.randomUUID().toString(), "Build", isWindows ? "build.bat" : "sh ./build.sh"));
            results.add(new StageResult(UUID.randomUUID().toString(), "Test", isWindows ? "test.bat" : "sh ./test.sh"));
            results.add(new StageResult(UUID.randomUUID().toString(), "Deploy", isWindows ? "deploy.bat" : "sh ./deploy.sh"));
        } else if (pipeline.getDefinitionType() == DefinitionType.SCRIPT) {
            String repo = pipeline.getRepoUrl();
            boolean hasRepo = repo != null && !repo.isBlank();
            String branch = pipeline.getBranch() != null && !pipeline.getBranch().isBlank() ? pipeline.getBranch() : "main";

            if (hasRepo) {
                results.add(StageResult.gitCheckout(UUID.randomUUID().toString(), repo, branch));
            }

            String script = pipeline.getScript();
            if (script != null && !script.isBlank()) {
                boolean parsedDeclarative = false;
                Pattern shPattern = Pattern.compile("^sh\\s*\\(?\\s*['\"](.*?)['\"]\\s*\\)?$", Pattern.DOTALL);

                if (script.contains("pipeline") && script.contains("stage")) {
                    Pattern pattern = Pattern.compile("stage\\s*\\(\\s*['\"](.*?)['\"]\\s*\\)\\s*\\{.*?steps\\s*\\{(.*?)\\}(?=\\s*\\}|\\s*stage)", Pattern.DOTALL);
                    java.util.regex.Matcher matcher = pattern.matcher(script);
                    while (matcher.find()) {
                        String stageName = matcher.group(1).trim();
                        String cmds = matcher.group(2).trim();

                        String finalCmd = cmds;
                        java.util.regex.Matcher shMatcher = shPattern.matcher(cmds);
                        if (shMatcher.find()) {
                            finalCmd = shMatcher.group(1);
                        }

                        results.add(new StageResult(UUID.randomUUID().toString(), stageName, finalCmd));
                        parsedDeclarative = true;
                    }
                }

                if (!parsedDeclarative) {
                    String[] lines = script.split("\\r?\\n");
                    int stepNum = 1;
                    for (String line : lines) {
                        String trimmed = line.trim();
                        if (trimmed.isEmpty() || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;
                        String stageName = "Step " + stepNum + ": " + (trimmed.length() > 30 ? trimmed.substring(0, 30) + "..." : trimmed);

                        String finalCmd = trimmed;
                        java.util.regex.Matcher shMatcher = shPattern.matcher(trimmed);
                        if (shMatcher.find()) {
                            finalCmd = shMatcher.group(1);
                        }

                        results.add(new StageResult(UUID.randomUUID().toString(), stageName, finalCmd));
                        stepNum++;
                    }
                }
            } else {
                results.add(new StageResult(UUID.randomUUID().toString(), "Execute Script", "echo 'No script defined'"));
            }

            results.add(new StageResult(UUID.randomUUID().toString(), "Finalize", "echo 'Pipeline complete'"));
        }

        return results;
    }

    // --- Exception ---

    public static class RunException extends RuntimeException {
        public RunException(String message) {
            super(message);
        }
    }
}
