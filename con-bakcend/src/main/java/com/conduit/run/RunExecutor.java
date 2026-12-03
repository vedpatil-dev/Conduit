package com.conduit.run;

import com.conduit.config.ConduitProperties;
import com.conduit.config.DataDirectoryInitializer;
import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
import com.conduit.credential.CredentialType;
import com.conduit.pipeline.Pipeline;
import com.conduit.pipeline.PipelineService;
import com.conduit.pipeline.PipelineStatus;
import com.conduit.storage.SqliteStorageService;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Asynchronous stage executor separated from RunService so Spring's @Async proxy runs off the HTTP thread.
 */
@Service
public class RunExecutor {

    private static final Logger log = LoggerFactory.getLogger(RunExecutor.class);
    private static final String RUNS_PATH = "runs";

    private final SqliteStorageService storageService;
    private final PipelineService pipelineService;
    private final CredentialService credentialService;
    private final ConduitProperties properties;
    private final SseEmitterService sseEmitterService;

    // Track active runs in memory so cancellation and step timeouts kill child process trees without polling SQLite per line.
    // Eliminates O(lines * runs) database reads during active builds.
    private final Map<String, ActiveRun> activeRuns = new ConcurrentHashMap<>();
    private final ScheduledExecutorService timeoutScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "conduit-step-timeout");
        t.setDaemon(true);
        return t;
    });

    public RunExecutor(
            SqliteStorageService storageService,
            PipelineService pipelineService,
            CredentialService credentialService,
            ConduitProperties properties,
            SseEmitterService sseEmitterService
    ) {
        this.storageService = storageService;
        this.pipelineService = pipelineService;
        this.credentialService = credentialService;
        this.properties = properties;
        this.sseEmitterService = sseEmitterService;
    }

    @PreDestroy
    public void shutdown() {
        timeoutScheduler.shutdownNow();
    }

    /**
     * Cancel an active run in memory and terminate any currently running child process tree or Docker container.
     */
    public void cancelActiveRun(String runId) {
        ActiveRun active = activeRuns.get(runId);
        if (active != null) {
            active.cancelled.set(true);
            Process proc = active.currentProcess;
            if (proc != null) {
                destroyProcessTree(proc);
            }
            String containerName = active.currentContainerName;
            if (containerName != null) {
                forceRemoveContainer(containerName);
            }
        }
    }

    /**
     * Report whether an async execution worker is still active for the given run ID.
     */
    public boolean isRunActive(String runId) {
        return activeRuns.containsKey(runId);
    }

    /**
     * Execute all stages of a run asynchronously.
     */
    @Async
    public void executeRunAsync(String runId, String pipelineId) {
        ActiveRun activeRun = new ActiveRun();
        activeRuns.put(runId, activeRun);
        Path workspacePath = null;
        Path dockerConfigDir = null;

        try {
            // Resolve and validate workspace path inside data/runs to block path-traversal escapes via crafted pipeline IDs.
            // Creates the persistent pipeline workspace and owner-only temp script directory if absent.
            Path baseRunsDir = Paths.get(properties.getDataDir(), "data", "runs").toAbsolutePath().normalize();
            Files.createDirectories(baseRunsDir);
            workspacePath = baseRunsDir.resolve(pipelineId).normalize();
            if (!workspacePath.startsWith(baseRunsDir)) {
                throw new IllegalStateException("Invalid pipeline workspace path");
            }
            Files.createDirectories(workspacePath);

            Path tmpDir = Paths.get(properties.getDataDir(), "tmp").toAbsolutePath().normalize();
            Files.createDirectories(tmpDir);
            DataDirectoryInitializer.applyOwnerOnlyDirPermissions(tmpDir);

            Pipeline pipeline = pipelineService.findById(pipelineId).orElse(null);
            List<Credential> boundCredentials = loadBoundCredentials(pipeline);
            Credential gitCredential = loadOptionalCredential(pipeline != null ? pipeline.getGitCredentialId() : null);
            Credential dockerCredential = loadOptionalCredential(pipeline != null ? pipeline.getDockerCredentialId() : null);

            // Include Git and Docker credentials alongside bound pipeline credentials when collecting secret values to mask.
            // Ensures registry tokens, Git passwords, and SSH passphrases never leak into persisted run logs.
            List<Credential> allMaskCredentials = new ArrayList<>(boundCredentials);
            if (gitCredential != null) allMaskCredentials.add(gitCredential);
            if (dockerCredential != null) allMaskCredentials.add(dockerCredential);
            List<String> secretsToMask = extractSecrets(allMaskCredentials);

            Run initialRun = mutateRun(runId, run -> {
                if (run.getStatus() == RunStatus.CANCELLED) {
                    activeRun.cancelled.set(true);
                    return;
                }
                run.setStatus(RunStatus.RUNNING);
            });
            if (initialRun == null || activeRun.cancelled.get()) {
                return;
            }

            List<StageResult> stages = new ArrayList<>(initialRun.getStageResults());
            String runBranch = initialRun.getBranch() != null && !initialRun.getBranch().isBlank()
                    ? initialRun.getBranch()
                    : (pipeline != null && pipeline.getBranch() != null ? pipeline.getBranch() : "main");
            String runTrigger = initialRun.getTrigger() != null && !initialRun.getTrigger().isBlank()
                    ? initialRun.getTrigger()
                    : "MANUAL";

            // Authenticate to the configured Docker registry in an isolated per-run DOCKER_CONFIG directory before executing stages.
            // Keeps registry credentials scoped to this single run without mutating shared host Docker config files.
            if (dockerCredential != null) {
                dockerConfigDir = Files.createTempDirectory(tmpDir, "conduit-docker-");
                DataDirectoryInitializer.applyOwnerOnlyDirPermissions(dockerConfigDir);
                List<String> loginLogs = new ArrayList<>();
                boolean loginOk = authenticateDockerRegistry(
                        runId,
                        pipeline != null ? pipeline.getDockerRegistry() : null,
                        dockerCredential,
                        dockerConfigDir,
                        workspacePath,
                        secretsToMask,
                        loginLogs,
                        activeRun
                );
                if (!loginOk) {
                    failRunBeforeStages(runId, pipelineId, loginLogs, activeRun);
                    return;
                }
            }

            // Enable per-branch DAG outcome tracking whenever stages declare explicit dependsOn edges or CONDITION gates.
            // Preserves legacy immediate fail-fast behavior for plain linear Freestyle, Script, and ConduitFile runs.
            boolean hasExplicitGraph = stages.stream().anyMatch(
                    s -> (s.getDependsOn() != null && !s.getDependsOn().isEmpty())
                            || s.getAction() == StageResult.StepAction.CONDITION
            );
            Map<String, StageOutcome> outcomes = new HashMap<>();
            boolean anyStageFailed = false;
            boolean checkoutFailed = false;

            for (StageResult stageTemplate : stages) {
                if (activeRun.cancelled.get()) {
                    break;
                }

                String stageId = stageTemplate.getStageId();
                List<String> deps = stageTemplate.getDependsOn() != null
                        ? stageTemplate.getDependsOn()
                        : Collections.emptyList();
                boolean depFailed = false;
                boolean depSkipped = false;
                for (String depId : deps) {
                    StageOutcome out = outcomes.get(depId);
                    if (out == StageOutcome.FAILED) depFailed = true;
                    else if (out == StageOutcome.SKIPPED) depSkipped = true;
                }

                if (checkoutFailed) {
                    markStageSkipped(runId, stageId, "[SKIPPED] Git checkout failed");
                    outcomes.put(stageId, StageOutcome.SKIPPED);
                    continue;
                }

                // Evaluate Condition gates without aborting unrelated sibling branches or failing runs on false predicates.
                // Allows status == 'failure' and always gates to run cleanup/alert branches after earlier stage failures.
                if (stageTemplate.getAction() == StageResult.StepAction.CONDITION) {
                    String expr = stageTemplate.getCondition() != null ? stageTemplate.getCondition() : "";
                    boolean handlesFailure = ConditionEvaluator.handlesUpstreamFailure(expr);
                    if (depSkipped || (depFailed && !handlesFailure)) {
                        String skipMsg = depFailed
                                ? "[SKIPPED] Upstream stage failed"
                                : "[SKIPPED] Upstream branch was skipped";
                        markStageSkipped(runId, stageId, skipMsg);
                        outcomes.put(stageId, StageOutcome.SKIPPED);
                        continue;
                    }

                    List<String> condLogs = new ArrayList<>();
                    condLogs.add(maskSecrets("> if: " + expr, secretsToMask));
                    mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> {
                        if (sr.getStatus() == RunStatus.CANCELLED) {
                            activeRun.cancelled.set(true);
                            return;
                        }
                        sr.setStatus(RunStatus.RUNNING);
                        sr.setStartedAt(Instant.now());
                        sr.setLogs(new ArrayList<>(condLogs));
                    }));
                    if (activeRun.cancelled.get()) {
                        break;
                    }

                    boolean matched;
                    String detail;
                    String shellCmd = ConditionEvaluator.extractShellCommand(expr);
                    if (shellCmd != null) {
                        StageResult probe = new StageResult(stageId, stageTemplate.getStageName(), shellCmd);
                        StageExecutionResult probeRes = executeShellStage(
                                runId,
                                probe,
                                workspacePath,
                                tmpDir,
                                dockerConfigDir,
                                boundCredentials,
                                secretsToMask,
                                condLogs,
                                activeRun
                        );
                        if (activeRun.cancelled.get() || probeRes.cancelled) {
                            condLogs.add("[CANCELLED] Condition check aborted.");
                            mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> {
                                sr.setStatus(RunStatus.CANCELLED);
                                sr.setFinishedAt(Instant.now());
                                sr.setLogs(new ArrayList<>(condLogs));
                            }));
                            break;
                        }
                        matched = !probeRes.timedOut && probeRes.exitCode == 0;
                        detail = probeRes.timedOut ? "timed out" : ("exit code " + probeRes.exitCode);
                    } else {
                        boolean upstreamFailed = deps.isEmpty() ? anyStageFailed : depFailed;
                        ConditionEvaluator.EvaluationResult eval = ConditionEvaluator.evaluate(
                                expr,
                                new ConditionEvaluator.Context(runBranch, runTrigger, upstreamFailed)
                        );
                        matched = eval.matched();
                        detail = eval.detail();
                    }

                    if (matched) {
                        condLogs.add("[CONDITION] " + expr + " -> TRUE (" + detail + ")");
                        outcomes.put(stageId, StageOutcome.PASSED);
                    } else {
                        condLogs.add("[CONDITION] " + expr + " -> FALSE (" + detail + "). Downstream branch skipped.");
                        outcomes.put(stageId, StageOutcome.SKIPPED);
                    }

                    final boolean condMatched = matched;
                    mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> {
                        if (sr.getStatus() != RunStatus.CANCELLED) {
                            sr.setStatus(condMatched ? RunStatus.PASSED : RunStatus.CANCELLED);
                        }
                        sr.setFinishedAt(Instant.now());
                        sr.setLogs(new ArrayList<>(condLogs));
                    }));
                    continue;
                }

                if (hasExplicitGraph && (depFailed || depSkipped)) {
                    String skipMsg = depFailed
                            ? "[SKIPPED] Upstream stage failed"
                            : "[SKIPPED] Upstream condition was not met";
                    markStageSkipped(runId, stageId, skipMsg);
                    outcomes.put(stageId, StageOutcome.SKIPPED);
                    continue;
                }

                List<String> stageLogs = new ArrayList<>();
                String displayCmd = stageTemplate.getCommand() != null ? stageTemplate.getCommand() : "echo 'No command'";
                stageLogs.add(maskSecrets("> " + displayCmd, secretsToMask));
                stageLogs.add("[INFO] Workspace: " + workspacePath.toAbsolutePath());

                mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> {
                    if (sr.getStatus() == RunStatus.CANCELLED) {
                        activeRun.cancelled.set(true);
                        return;
                    }
                    sr.setStatus(RunStatus.RUNNING);
                    sr.setStartedAt(Instant.now());
                    sr.setLogs(new ArrayList<>(stageLogs));
                }));

                if (activeRun.cancelled.get()) {
                    break;
                }

                StageExecutionResult execResult = executeStage(
                        runId,
                        stageTemplate,
                        workspacePath,
                        tmpDir,
                        dockerConfigDir,
                        boundCredentials,
                        secretsToMask,
                        stageLogs,
                        activeRun
                );

                boolean cancelledDuringStage = activeRun.cancelled.get() || execResult.cancelled;
                boolean passed = !cancelledDuringStage && !execResult.timedOut && execResult.exitCode == 0;

                if (cancelledDuringStage) {
                    stageLogs.add("[CANCELLED] Process killed by user.");
                } else if (execResult.timedOut) {
                    stageLogs.add("[ERROR] Stage timed out after " + properties.getStepTimeoutSeconds() + "s.");
                } else if (passed) {
                    stageLogs.add("[SUCCESS] Exit code 0");
                } else {
                    stageLogs.add("[ERROR] Failed with exit code " + execResult.exitCode);
                }

                outcomes.put(stageId, passed ? StageOutcome.PASSED : StageOutcome.FAILED);
                if (!passed && !cancelledDuringStage) {
                    anyStageFailed = true;
                    if (stageTemplate.getAction() == StageResult.StepAction.GIT_CHECKOUT) {
                        checkoutFailed = true;
                    }
                }

                Run updatedAfterStage = mutateRun(runId, run -> {
                    findStage(run, stageId).ifPresent(sr -> {
                        sr.setLogs(new ArrayList<>(stageLogs));
                        sr.setFinishedAt(Instant.now());
                        if (cancelledDuringStage || run.getStatus() == RunStatus.CANCELLED) {
                            sr.setStatus(RunStatus.CANCELLED);
                        } else {
                            sr.setStatus(passed ? RunStatus.PASSED : RunStatus.FAILED);
                        }
                    });

                    if (cancelledDuringStage || run.getStatus() == RunStatus.CANCELLED) {
                        activeRun.cancelled.set(true);
                        return;
                    }

                    if (!passed && !hasExplicitGraph) {
                        run.setStatus(RunStatus.FAILED);
                        run.setFinishedAt(Instant.now());
                        if (run.getStartedAt() != null) {
                            run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
                        }
                        boolean foundFailed = false;
                        for (StageResult sr : run.getStageResults()) {
                            if (sr.getStageId().equals(stageId)) {
                                foundFailed = true;
                                continue;
                            }
                            if (foundFailed && sr.getStatus() == RunStatus.QUEUED) {
                                sr.setStatus(RunStatus.CANCELLED);
                                sr.getLogs().add("[SKIPPED] Previous stage failed");
                            }
                        }
                    }
                });

                if (cancelledDuringStage || (updatedAfterStage != null && updatedAfterStage.getStatus() == RunStatus.CANCELLED)) {
                    break;
                }

                if (!passed && !hasExplicitGraph) {
                    updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
                    log.info("Run '{}' FAILED at stage '{}'", runId, stageTemplate.getStageName());
                    return;
                }
            }

            final boolean runFailed = anyStageFailed;
            Run finalRun = mutateRun(runId, run -> {
                if (run.getStatus() == RunStatus.RUNNING) {
                    run.setStatus(runFailed ? RunStatus.FAILED : RunStatus.PASSED);
                    run.setFinishedAt(Instant.now());
                    if (run.getStartedAt() != null) {
                        run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
                    }
                }
            });

            if (finalRun != null && (finalRun.getStatus() == RunStatus.PASSED || finalRun.getStatus() == RunStatus.FAILED)) {
                updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
                log.info("Run '{}' {} cleanly", runId, finalRun.getStatus());
            }
        } catch (Exception e) {
            log.error("Run '{}' execution error: {}", runId, e.getMessage(), e);
            try {
                mutateRun(runId, run -> {
                    if (run.getStatus() == RunStatus.RUNNING || run.getStatus() == RunStatus.QUEUED) {
                        run.setStatus(RunStatus.FAILED);
                        run.setFinishedAt(Instant.now());
                        if (run.getStartedAt() != null) {
                            run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
                        }
                    }
                });
                updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
            } catch (Exception ignored) {
            }
        } finally {
            activeRuns.remove(runId);
            deleteDirectoryRecursively(dockerConfigDir);
            if (workspacePath != null) {
                log.info("Workspace retained at: {}", workspacePath.toAbsolutePath());
            }
        }
    }

    private StageExecutionResult executeStage(
            String runId,
            StageResult stage,
            Path workspacePath,
            Path tmpDir,
            Path dockerConfigDir,
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        return switch (stage.getAction()) {
            case READ_FILE -> executeReadFileStage(stage, workspacePath, secretsToMask, stageLogs);
            case GIT_CHECKOUT -> executeGitCheckoutStage(runId, stage, workspacePath, tmpDir, boundCredentials, secretsToMask, stageLogs, activeRun);
            case SHELL -> executeShellStage(runId, stage, workspacePath, tmpDir, dockerConfigDir, boundCredentials, secretsToMask, stageLogs, activeRun);
            case CONDITION -> new StageExecutionResult(0, false, false);
        };
    }

    private void markStageSkipped(String runId, String stageId, String message) {
        Instant now = Instant.now();
        mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> {
            sr.setStatus(RunStatus.CANCELLED);
            if (sr.getStartedAt() == null) sr.setStartedAt(now);
            sr.setFinishedAt(now);
            sr.getLogs().add(message);
        }));
    }

    private StageExecutionResult executeReadFileStage(
            StageResult stage,
            Path workspacePath,
            List<String> secretsToMask,
            List<String> stageLogs
    ) {
        // Read ConduitFile directly with Java NIO inside the normalized workspace instead of invoking cat/type via a shell.
        // Eliminates shell command injection and path traversal through custom ConduitFile paths.
        try {
            String relPath = stage.getFilePath() != null && !stage.getFilePath().isBlank()
                    ? stage.getFilePath().trim()
                    : "ConduitFile";
            Path target = workspacePath.resolve(relPath).normalize();
            if (!target.startsWith(workspacePath)) {
                stageLogs.add("[ERROR] Invalid ConduitFile path outside workspace");
                return new StageExecutionResult(1, false, false);
            }
            if (!Files.exists(target)) {
                stageLogs.add("[ERROR] ConduitFile not found: " + relPath);
                return new StageExecutionResult(1, false, false);
            }
            String content = Files.readString(target, StandardCharsets.UTF_8);
            for (String line : content.split("\\r?\\n")) {
                stageLogs.add(maskSecrets(line, secretsToMask));
            }
            return new StageExecutionResult(0, false, false);
        } catch (IOException e) {
            stageLogs.add("[ERROR] Failed to read ConduitFile: " + e.getMessage());
            return new StageExecutionResult(1, false, false);
        }
    }

    private StageExecutionResult executeGitCheckoutStage(
            String runId,
            StageResult stage,
            Path workspacePath,
            Path tmpDir,
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        // Execute git checkout using argument arrays and ephemeral askpass/SSH key files rather than embedding credentials in URLs.
        // Prevents credential leakage into .git/config, process argument lists, or persistent tmp files.
        String repoUrl = stage.getRepoUrl();
        String branch = stage.getBranch() != null && !stage.getBranch().isBlank() ? stage.getBranch().trim() : "main";
        PipelineService.validateRepoInputs(repoUrl, branch, null);

        String trimmedUrl = repoUrl.trim();
        Map<String, String> gitEnv = new HashMap<>();
        gitEnv.put("GIT_TERMINAL_PROMPT", "0");
        List<Path> tempAuthFiles = new ArrayList<>();
        boolean isWindows = System.getProperty("os.name").toLowerCase().startsWith("windows");

        try {
            String gitCredId = stage.getGitCredentialId();
            if (gitCredId != null && !gitCredId.isBlank()) {
                Optional<Credential> credOpt = credentialService.findById(gitCredId);
                if (credOpt.isEmpty()) {
                    stageLogs.add("[ERROR] Bound Git credential was not found.");
                    return new StageExecutionResult(1, false, false);
                }
                configureGitAuthEnvironment(credOpt.get(), trimmedUrl, tmpDir, isWindows, gitEnv, tempAuthFiles, stageLogs);
            }

            if (Files.isDirectory(workspacePath.resolve(".git"))) {
                StageExecutionResult remoteRes = runProcess(
                        runId, stage.getStageId(),
                        List.of("git", "remote", "set-url", "origin", "--", trimmedUrl),
                        workspacePath, boundCredentials, gitEnv, null, secretsToMask, stageLogs, activeRun
                );
                if (remoteRes.exitCode != 0 || remoteRes.cancelled || remoteRes.timedOut) {
                    return remoteRes;
                }
                StageExecutionResult fetchRes = runProcess(
                        runId, stage.getStageId(),
                        List.of("git", "fetch", "origin"),
                        workspacePath, boundCredentials, gitEnv, null, secretsToMask, stageLogs, activeRun
                );
                if (fetchRes.exitCode != 0 || fetchRes.cancelled || fetchRes.timedOut) {
                    return fetchRes;
                }
                return runProcess(
                        runId, stage.getStageId(),
                        List.of("git", "reset", "--hard", "origin/" + branch),
                        workspacePath, boundCredentials, gitEnv, null, secretsToMask, stageLogs, activeRun
                );
            }

            return runProcess(
                    runId, stage.getStageId(),
                    List.of("git", "clone", "--branch", branch, "--", trimmedUrl, "."),
                    workspacePath, boundCredentials, gitEnv, null, secretsToMask, stageLogs, activeRun
            );
        } finally {
            for (Path tempFile : tempAuthFiles) {
                Files.deleteIfExists(tempFile);
            }
        }
    }

    private void configureGitAuthEnvironment(
            Credential cred,
            String repoUrl,
            Path tmpDir,
            boolean isWindows,
            Map<String, String> gitEnv,
            List<Path> tempAuthFiles,
            List<String> stageLogs
    ) throws IOException {
        boolean isHttps = repoUrl.startsWith("https://") || repoUrl.startsWith("http://");
        boolean isSsh = repoUrl.startsWith("git@") || repoUrl.startsWith("ssh://");

        // Wire HTTPS credentials through an ephemeral GIT_ASKPASS helper and SSH keys through an isolated 0600 keyfile + GIT_SSH_COMMAND.
        // Keeps authentication compatible with private Git providers without mutating user ~/.ssh or ~/.git-credentials state.
        if (isSsh && cred.getType() == CredentialType.SSH_KEY) {
            String keyMaterial = cred.getSshKey() != null ? cred.getSshKey() : "";
            if (!keyMaterial.endsWith("\n")) {
                keyMaterial = keyMaterial + "\n";
            }
            Path keyFile = Files.createTempFile(tmpDir, "conduit-git-key-", ".pem");
            Files.deleteIfExists(keyFile);
            DataDirectoryInitializer.createOwnerOnlyFile(keyFile);
            Files.writeString(keyFile, keyMaterial, StandardCharsets.UTF_8);
            tempAuthFiles.add(keyFile);

            Path knownHostsFile = Files.createTempFile(tmpDir, "conduit-known-hosts-", ".txt");
            Files.deleteIfExists(knownHostsFile);
            DataDirectoryInitializer.createOwnerOnlyFile(knownHostsFile);
            tempAuthFiles.add(knownHostsFile);

            boolean hasPassphrase = cred.getSshPassphrase() != null && !cred.getSshPassphrase().isBlank();
            gitEnv.put("GIT_SSH_COMMAND", buildGitSshCommand(keyFile, knownHostsFile, !hasPassphrase));
            if (hasPassphrase) {
                Path sshAskPass = createSshAskPassScript(tmpDir, isWindows);
                tempAuthFiles.add(sshAskPass);
                gitEnv.put("SSH_ASKPASS", sshAskPass.toAbsolutePath().toString());
                gitEnv.put("SSH_ASKPASS_REQUIRE", "force");
                gitEnv.put("DISPLAY", "conduit:0");
                gitEnv.put("CONDUIT_SSH_PASSPHRASE", cred.getSshPassphrase());
            }
            stageLogs.add("[INFO] Using SSH key credential '" + cred.getName() + "' for Git authentication");
            return;
        }

        if (isHttps && cred.getType() != CredentialType.SSH_KEY) {
            Path askPassScript = createGitAskPassScript(tmpDir, isWindows);
            tempAuthFiles.add(askPassScript);

            String username = switch (cred.getType()) {
                case USERNAME_PASSWORD -> cred.getUsername() != null && !cred.getUsername().isBlank()
                        ? cred.getUsername()
                        : "git";
                case TOKEN, SECRET_TEXT -> "x-access-token";
                case SSH_KEY -> "git";
            };
            String secret = switch (cred.getType()) {
                case USERNAME_PASSWORD -> cred.getPassword() != null ? cred.getPassword() : "";
                case TOKEN -> cred.getToken() != null ? cred.getToken() : "";
                case SECRET_TEXT -> cred.getSecretText() != null ? cred.getSecretText() : "";
                case SSH_KEY -> "";
            };

            gitEnv.put("GIT_ASKPASS", askPassScript.toAbsolutePath().toString());
            gitEnv.put("CONDUIT_GIT_USERNAME", username);
            gitEnv.put("CONDUIT_GIT_PASSWORD", secret);
            stageLogs.add("[INFO] Using credential '" + cred.getName() + "' for Git HTTPS authentication");
            return;
        }

        stageLogs.add("[WARN] Git credential '" + cred.getName() + "' type " + cred.getType()
                + " does not match repository URL transport; proceeding without credential injection.");
    }

    private StageExecutionResult executeShellStage(
            String runId,
            StageResult stage,
            Path workspacePath,
            Path tmpDir,
            Path dockerConfigDir,
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        boolean isWindows = System.getProperty("os.name").toLowerCase().startsWith("windows");
        String cmd = stage.getCommand() != null ? stage.getCommand() : "echo 'No command'";
        Map<String, String> extraEnv = new HashMap<>();
        if (dockerConfigDir != null) {
            extraEnv.put("DOCKER_CONFIG", dockerConfigDir.toAbsolutePath().toString());
        }

        String dockerImage = stage.getDockerImage();
        String dockerPlatform = stage.getDockerPlatform();
        if (dockerImage != null && !dockerImage.isBlank()) {
            // Re-validate image and target platform at execution time and stream commands via stdin into an isolated container.
            // Prevents CLI flag injection and avoids exposing credential values in docker run arguments.
            String trimmedImage = dockerImage.trim();
            String trimmedPlatform = dockerPlatform != null && !dockerPlatform.isBlank()
                    ? dockerPlatform.trim()
                    : null;
            PipelineService.validateDockerInputs(trimmedImage, null, trimmedPlatform);
            String containerName = buildContainerName(runId, stage.getStageId());
            List<String> forwardedEnvNames = collectForwardedEnvNames(boundCredentials);
            List<String> dockerCmd = buildDockerRunCommand(
                    containerName,
                    workspacePath,
                    trimmedImage,
                    trimmedPlatform,
                    forwardedEnvNames
            );

            stageLogs.add("[INFO] Executing stage inside Docker image: " + trimmedImage
                    + (trimmedPlatform != null ? " (platform: " + trimmedPlatform + ")" : ""));
            activeRun.currentContainerName = containerName;
            try {
                return runProcess(
                        runId,
                        stage.getStageId(),
                        dockerCmd,
                        workspacePath,
                        boundCredentials,
                        extraEnv,
                        cmd + "\n",
                        secretsToMask,
                        stageLogs,
                        activeRun
                );
            } finally {
                activeRun.currentContainerName = null;
            }
        }

        // Create temporary step scripts inside the private 0700 dataDir/tmp folder and delete them deterministically in finally.
        // Avoids exposing build commands in world-shared /tmp and prevents orphaned script files between runs.
        Path scriptPath = Files.createTempFile(tmpDir, "conduit-step-", isWindows ? ".bat" : ".sh");
        try {
            Files.writeString(scriptPath, cmd, StandardCharsets.UTF_8);
            if (!isWindows) {
                scriptPath.toFile().setExecutable(true, true);
            }
            List<String> command = isWindows
                    ? List.of("cmd.exe", "/c", scriptPath.toString())
                    : List.of("sh", scriptPath.toString());
            return runProcess(runId, stage.getStageId(), command, workspacePath, boundCredentials, extraEnv, null, secretsToMask, stageLogs, activeRun);
        } finally {
            Files.deleteIfExists(scriptPath);
        }
    }

    private boolean authenticateDockerRegistry(
            String runId,
            String dockerRegistry,
            Credential cred,
            Path dockerConfigDir,
            Path workspacePath,
            List<String> secretsToMask,
            List<String> loginLogs,
            ActiveRun activeRun
    ) {
        String username;
        String secret;
        switch (cred.getType()) {
            case USERNAME_PASSWORD -> {
                username = cred.getUsername() != null ? cred.getUsername() : "";
                secret = cred.getPassword() != null ? cred.getPassword() : "";
            }
            case TOKEN -> {
                username = "token";
                secret = cred.getToken() != null ? cred.getToken() : "";
            }
            case SECRET_TEXT -> {
                username = "token";
                secret = cred.getSecretText() != null ? cred.getSecretText() : "";
            }
            case SSH_KEY -> {
                loginLogs.add("[ERROR] SSH_KEY credential '" + cred.getName() + "' cannot be used for Docker registry login.");
                return false;
            }
            default -> {
                loginLogs.add("[ERROR] Unsupported credential type for Docker registry login.");
                return false;
            }
        }

        if (username.isBlank() || secret.isBlank()) {
            loginLogs.add("[ERROR] Docker registry credential '" + cred.getName() + "' is missing username or secret.");
            return false;
        }

        List<String> loginCmd = buildDockerLoginCommand(username, dockerRegistry);
        Map<String, String> env = Map.of("DOCKER_CONFIG", dockerConfigDir.toAbsolutePath().toString());
        loginLogs.add("[INFO] Authenticating Docker CLI using credential '" + cred.getName() + "'"
                + (dockerRegistry != null && !dockerRegistry.isBlank() ? " (" + dockerRegistry.trim() + ")" : ""));

        try {
            StageExecutionResult res = runProcess(
                    runId,
                    "docker-login",
                    loginCmd,
                    workspacePath,
                    Collections.emptyList(),
                    env,
                    secret + "\n",
                    secretsToMask,
                    loginLogs,
                    activeRun
            );
            if (res.exitCode != 0 || res.cancelled || res.timedOut) {
                loginLogs.add("[ERROR] Docker registry login failed (exit code " + res.exitCode + ").");
                return false;
            }
            return true;
        } catch (Exception e) {
            loginLogs.add("[ERROR] Failed to invoke docker login: " + e.getMessage());
            return false;
        }
    }

    private void failRunBeforeStages(
            String runId,
            String pipelineId,
            List<String> errorLogs,
            ActiveRun activeRun
    ) {
        mutateRun(runId, run -> {
            run.setStatus(RunStatus.FAILED);
            run.setFinishedAt(Instant.now());
            if (run.getStartedAt() != null) {
                run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
            }
            List<StageResult> srs = run.getStageResults();
            if (!srs.isEmpty()) {
                StageResult first = srs.get(0);
                first.setStatus(RunStatus.FAILED);
                first.setStartedAt(Instant.now());
                first.setFinishedAt(Instant.now());
                first.getLogs().addAll(errorLogs);
                for (int i = 1; i < srs.size(); i++) {
                    srs.get(i).setStatus(RunStatus.CANCELLED);
                    srs.get(i).getLogs().add("[SKIPPED] Registry authentication failed");
                }
            }
        });
        activeRun.cancelled.set(true);
        updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
    }

    private StageExecutionResult runProcess(
            String runId,
            String stageId,
            List<String> command,
            Path workspacePath,
            List<Credential> boundCredentials,
            Map<String, String> extraEnv,
            String stdinPayload,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        ProcessBuilder pb = new ProcessBuilder(command);
        pb.directory(workspacePath.toFile());
        pb.redirectErrorStream(true);
        injectCredentials(pb.environment(), boundCredentials);
        if (extraEnv != null && !extraEnv.isEmpty()) {
            pb.environment().putAll(extraEnv);
        }

        Process process = pb.start();
        activeRun.currentProcess = process;
        AtomicBoolean timedOut = new AtomicBoolean(false);

        long timeoutSec = Math.max(1, properties.getStepTimeoutSeconds());
        ScheduledFuture<?> timeoutTask = timeoutScheduler.schedule(() -> {
            timedOut.set(true);
            destroyProcessTree(process);
            String containerName = activeRun.currentContainerName;
            if (containerName != null) {
                forceRemoveContainer(containerName);
            }
        }, timeoutSec, TimeUnit.SECONDS);

        if (stdinPayload != null) {
            try (OutputStream os = process.getOutputStream()) {
                os.write(stdinPayload.getBytes(StandardCharsets.UTF_8));
                os.flush();
            } catch (IOException ignored) {
            }
        }

        // Drain stdout/stderr with try-with-resources while throttling log persistence to 500ms and masking any secret values.
        // Avoids file-descriptor leaks and removes per-line SQLite polling since cancellation kills the process directly.
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            long lastWrite = System.currentTimeMillis();
            String line;
            while ((line = reader.readLine()) != null) {
                stageLogs.add(maskSecrets(line, secretsToMask));
                if (System.currentTimeMillis() - lastWrite > 500) {
                    mutateRun(runId, run -> findStage(run, stageId).ifPresent(sr -> sr.setLogs(new ArrayList<>(stageLogs))));
                    lastWrite = System.currentTimeMillis();
                }
                if (activeRun.cancelled.get()) {
                    destroyProcessTree(process);
                    break;
                }
            }
        } finally {
            timeoutTask.cancel(false);
            activeRun.currentProcess = null;
        }

        int exitCode;
        if (activeRun.cancelled.get() || timedOut.get()) {
            destroyProcessTree(process);
            process.waitFor(2, TimeUnit.SECONDS);
            exitCode = -1;
        } else {
            exitCode = process.waitFor();
        }

        return new StageExecutionResult(exitCode, activeRun.cancelled.get(), timedOut.get());
    }

    static Path createGitAskPassScript(Path tmpDir, boolean isWindows) throws IOException {
        // Create an owner-only executable askpass script inside private dataDir/tmp so git never reads credentials from argv or URLs.
        // Responds to git's Username and Password prompts using environment variables scoped strictly to the git process.
        Path script = Files.createTempFile(tmpDir, "conduit-git-askpass-", isWindows ? ".bat" : ".sh");
        String content = isWindows
                ? "@echo off\r\necho %~1 | findstr /I \"Username\" >nul\r\nif %ERRORLEVEL%==0 (\r\n  echo %CONDUIT_GIT_USERNAME%\r\n) else (\r\n  echo %CONDUIT_GIT_PASSWORD%\r\n)\r\n"
                : "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$CONDUIT_GIT_USERNAME\" ;;\n  *) printf '%s\\n' \"$CONDUIT_GIT_PASSWORD\" ;;\nesac\n";
        Files.writeString(script, content, StandardCharsets.UTF_8);
        if (!isWindows) {
            script.toFile().setExecutable(true, true);
        }
        return script;
    }

    private static Path createSshAskPassScript(Path tmpDir, boolean isWindows) throws IOException {
        Path script = Files.createTempFile(tmpDir, "conduit-ssh-askpass-", isWindows ? ".bat" : ".sh");
        String content = isWindows
                ? "@echo off\r\necho %CONDUIT_SSH_PASSPHRASE%\r\n"
                : "#!/bin/sh\nprintf '%s\\n' \"$CONDUIT_SSH_PASSPHRASE\"\n";
        Files.writeString(script, content, StandardCharsets.UTF_8);
        if (!isWindows) {
            script.toFile().setExecutable(true, true);
        }
        return script;
    }

    static String buildGitSshCommand(Path keyFile, Path knownHostsFile, boolean batchMode) {
        // Quote private key and known_hosts paths explicitly for GIT_SSH_COMMAND while keeping IdentitiesOnly enabled.
        // Isolates per-run SSH authentication from any local ~/.ssh configuration or agent identities.
        String keyQuoted = "'" + keyFile.toAbsolutePath().toString().replace("'", "'\\''") + "'";
        String hostsQuoted = "'" + knownHostsFile.toAbsolutePath().toString().replace("'", "'\\''") + "'";
        return "ssh -i " + keyQuoted
                + " -o IdentitiesOnly=yes"
                + (batchMode ? " -o BatchMode=yes" : "")
                + " -o StrictHostKeyChecking=accept-new"
                + " -o UserKnownHostsFile=" + hostsQuoted;
    }

    static List<String> buildDockerLoginCommand(String username, String registry) {
        List<String> cmd = new ArrayList<>();
        cmd.add("docker");
        cmd.add("login");
        cmd.add("--username");
        cmd.add(username);
        cmd.add("--password-stdin");
        if (registry != null && !registry.isBlank()) {
            PipelineService.validateDockerInputs(null, registry);
            cmd.add(registry.trim());
        }
        return cmd;
    }

    static List<String> buildDockerRunCommand(
            String containerName,
            Path workspacePath,
            String dockerImage,
            List<String> forwardedEnvNames
    ) {
        return buildDockerRunCommand(containerName, workspacePath, dockerImage, null, forwardedEnvNames);
    }

    static List<String> buildDockerRunCommand(
            String containerName,
            Path workspacePath,
            String dockerImage,
            String dockerPlatform,
            List<String> forwardedEnvNames
    ) {
        // Forward only environment variable names (-e NAME) into docker run and apply --platform when targeting non-native architectures.
        // Mounts the pipeline workspace at /workspace and executes the stage command received over stdin.
        List<String> cmd = new ArrayList<>();
        cmd.add("docker");
        cmd.add("run");
        cmd.add("--rm");
        cmd.add("-i");
        if (dockerPlatform != null && !dockerPlatform.isBlank()) {
            String trimmedPlatform = dockerPlatform.trim();
            PipelineService.validateDockerInputs(null, null, trimmedPlatform);
            cmd.add("--platform");
            cmd.add(trimmedPlatform);
        }
        cmd.add("--name");
        cmd.add(containerName);
        cmd.add("-v");
        cmd.add(workspacePath.toAbsolutePath() + ":/workspace");
        cmd.add("-w");
        cmd.add("/workspace");
        for (String envName : forwardedEnvNames) {
            cmd.add("-e");
            cmd.add(envName);
        }
        cmd.add(dockerImage);
        cmd.add("sh");
        return cmd;
    }

    static List<String> collectForwardedEnvNames(List<Credential> credentials) {
        List<String> names = new ArrayList<>();
        for (Credential cred : credentials) {
            String prefix = cred.getName().toUpperCase().replaceAll("[^A-Z0-9]", "_");
            switch (cred.getType()) {
                case USERNAME_PASSWORD -> {
                    if (cred.getUsername() != null) names.add(prefix + "_USR");
                    if (cred.getPassword() != null) names.add(prefix + "_PSW");
                }
                case SECRET_TEXT, TOKEN -> {
                    if ((cred.getType() == CredentialType.SECRET_TEXT && cred.getSecretText() != null)
                            || (cred.getType() == CredentialType.TOKEN && cred.getToken() != null)) {
                        names.add(prefix);
                    }
                }
                case SSH_KEY -> {
                    if (cred.getSshKey() != null) names.add(prefix);
                    if (cred.getSshPassphrase() != null) names.add(prefix + "_PASSPHRASE");
                }
            }
        }
        return names;
    }

    private static String buildContainerName(String runId, String stageId) {
        String r = runId.replaceAll("[^A-Za-z0-9_-]", "");
        String s = stageId.replaceAll("[^A-Za-z0-9_-]", "");
        String rShort = r.length() > 8 ? r.substring(0, 8) : r;
        String sShort = s.length() > 8 ? s.substring(0, 8) : s;
        return "conduit-run-" + rShort + "-" + sShort;
    }

    private void forceRemoveContainer(String containerName) {
        try {
            new ProcessBuilder("docker", "rm", "-f", containerName)
                    .redirectErrorStream(true)
                    .start();
        } catch (Exception ignored) {
        }
    }

    private void destroyProcessTree(Process process) {
        try {
            process.toHandle().descendants().forEach(ProcessHandle::destroyForcibly);
            process.destroyForcibly();
        } catch (Exception ignored) {
        }
    }

    private static void deleteDirectoryRecursively(Path dir) {
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (var stream = Files.walk(dir)) {
            stream.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private List<Credential> loadBoundCredentials(Pipeline pipeline) {
        if (pipeline == null || pipeline.getCredentialIds() == null) {
            return Collections.emptyList();
        }
        List<Credential> creds = new ArrayList<>();
        for (String credId : pipeline.getCredentialIds()) {
            credentialService.findById(credId).ifPresent(creds::add);
        }
        return creds;
    }

    private Credential loadOptionalCredential(String credentialId) {
        if (credentialId == null || credentialId.isBlank()) {
            return null;
        }
        return credentialService.findById(credentialId).orElse(null);
    }

    private void injectCredentials(Map<String, String> env, List<Credential> credentials) {
        for (Credential cred : credentials) {
            String prefix = cred.getName().toUpperCase().replaceAll("[^A-Z0-9]", "_");
            switch (cred.getType()) {
                case USERNAME_PASSWORD -> {
                    if (cred.getUsername() != null) env.put(prefix + "_USR", cred.getUsername());
                    if (cred.getPassword() != null) env.put(prefix + "_PSW", cred.getPassword());
                }
                case SECRET_TEXT -> {
                    if (cred.getSecretText() != null) env.put(prefix, cred.getSecretText());
                }
                case TOKEN -> {
                    if (cred.getToken() != null) env.put(prefix, cred.getToken());
                }
                case SSH_KEY -> {
                    if (cred.getSshKey() != null) env.put(prefix, cred.getSshKey());
                    if (cred.getSshPassphrase() != null) env.put(prefix + "_PASSPHRASE", cred.getSshPassphrase());
                }
            }
        }
    }

    public static List<String> extractSecrets(List<Credential> credentials) {
        // Collect bound secret values and individual multi-line fragments of length >= 4 so no credential leaks into persisted logs.
        // Sorting longest-first ensures composite strings are masked before shorter substrings.
        Set<String> secrets = new HashSet<>();
        for (Credential cred : credentials) {
            addSecretCandidates(secrets, cred.getPassword());
            addSecretCandidates(secrets, cred.getSecretText());
            addSecretCandidates(secrets, cred.getToken());
            addSecretCandidates(secrets, cred.getSshKey());
            addSecretCandidates(secrets, cred.getSshPassphrase());
        }
        List<String> sorted = new ArrayList<>(secrets);
        sorted.sort((a, b) -> Integer.compare(b.length(), a.length()));
        return sorted;
    }

    private static void addSecretCandidates(Set<String> target, String value) {
        if (value == null || value.isBlank()) {
            return;
        }
        if (value.length() >= 4) {
            target.add(value);
        }
        for (String part : value.split("\\r?\\n")) {
            String trimmed = part.trim();
            if (trimmed.length() >= 4) {
                target.add(trimmed);
            }
        }
    }

    public static String maskSecrets(String line, List<String> secrets) {
        // Scrub any occurrence of bound credential secrets from log output before writing to SQLite or SSE.
        // Prevents accidental `env` dumps or failing command traces from persisting plaintext secrets.
        if (line == null || secrets.isEmpty()) {
            return line;
        }
        String masked = line;
        for (String secret : secrets) {
            if (masked.contains(secret)) {
                masked = masked.replace(secret, "[MASKED]");
            }
        }
        return masked;
    }

    private Run mutateRun(String runId, java.util.function.Consumer<Run> mutator) {
        final Run[] target = new Run[1];
        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            runs.stream()
                    .filter(r -> r.getId().equals(runId))
                    .findFirst()
                    .ifPresent(run -> {
                        mutator.accept(run);
                        target[0] = run;
                    });
            return runs;
        });
        if (target[0] != null) {
            sseEmitterService.broadcast(runId, target[0]);
        }
        return target[0];
    }

    private static Optional<StageResult> findStage(Run run, String stageId) {
        return run.getStageResults().stream()
                .filter(s -> s.getStageId().equals(stageId))
                .findFirst();
    }

    private void updatePipelineStatus(String pipelineId, PipelineStatus status) {
        try {
            pipelineService.updateStatus(pipelineId, status);
        } catch (Exception e) {
            log.warn("Failed to update pipeline status: {}", e.getMessage());
        }
    }

    private enum StageOutcome {
        PASSED,
        FAILED,
        SKIPPED
    }

    private static final class ActiveRun {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile Process currentProcess;
        volatile String currentContainerName;
    }

    private record StageExecutionResult(int exitCode, boolean cancelled, boolean timedOut) {}
}
