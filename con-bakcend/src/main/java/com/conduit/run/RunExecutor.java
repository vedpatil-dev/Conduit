package com.conduit.run;

import com.conduit.config.ConduitProperties;
import com.conduit.config.DataDirectoryInitializer;
import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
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
     * Cancel an active run in memory and terminate any currently running child process tree.
     */
    public void cancelActiveRun(String runId) {
        ActiveRun active = activeRuns.get(runId);
        if (active != null) {
            active.cancelled.set(true);
            Process proc = active.currentProcess;
            if (proc != null) {
                destroyProcessTree(proc);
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

            List<Credential> boundCredentials = loadBoundCredentials(pipelineId);
            List<String> secretsToMask = extractSecrets(boundCredentials);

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
            for (StageResult stageTemplate : stages) {
                if (activeRun.cancelled.get()) {
                    break;
                }

                String stageId = stageTemplate.getStageId();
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

                    if (!passed) {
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

                if (!passed) {
                    updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
                    log.info("Run '{}' FAILED at stage '{}'", runId, stageTemplate.getStageName());
                    return;
                }
            }

            Run finalRun = mutateRun(runId, run -> {
                if (run.getStatus() == RunStatus.RUNNING) {
                    run.setStatus(RunStatus.PASSED);
                    run.setFinishedAt(Instant.now());
                    if (run.getStartedAt() != null) {
                        run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
                    }
                }
            });

            if (finalRun != null && finalRun.getStatus() == RunStatus.PASSED) {
                updatePipelineStatus(pipelineId, PipelineStatus.ACTIVE);
                log.info("Run '{}' PASSED successfully", runId);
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
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        return switch (stage.getAction()) {
            case READ_FILE -> executeReadFileStage(stage, workspacePath, secretsToMask, stageLogs);
            case GIT_CHECKOUT -> executeGitCheckoutStage(runId, stage, workspacePath, boundCredentials, secretsToMask, stageLogs, activeRun);
            case SHELL -> executeShellStage(runId, stage, workspacePath, tmpDir, boundCredentials, secretsToMask, stageLogs, activeRun);
        };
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
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        // Execute git checkout using argument arrays (never shell interpolation) after validating repoUrl and branch.
        // Prevents OS command injection and git flag injection regardless of repository metadata input.
        String repoUrl = stage.getRepoUrl();
        String branch = stage.getBranch() != null && !stage.getBranch().isBlank() ? stage.getBranch().trim() : "main";
        PipelineService.validateRepoInputs(repoUrl, branch, null);

        if (Files.isDirectory(workspacePath.resolve(".git"))) {
            StageExecutionResult fetchRes = runProcess(
                    runId, stage.getStageId(),
                    List.of("git", "fetch", "origin"),
                    workspacePath, boundCredentials, secretsToMask, stageLogs, activeRun
            );
            if (fetchRes.exitCode != 0 || fetchRes.cancelled || fetchRes.timedOut) {
                return fetchRes;
            }
            return runProcess(
                    runId, stage.getStageId(),
                    List.of("git", "reset", "--hard", "origin/" + branch),
                    workspacePath, boundCredentials, secretsToMask, stageLogs, activeRun
            );
        }

        return runProcess(
                runId, stage.getStageId(),
                List.of("git", "clone", "--branch", branch, "--", repoUrl.trim(), "."),
                workspacePath, boundCredentials, secretsToMask, stageLogs, activeRun
        );
    }

    private StageExecutionResult executeShellStage(
            String runId,
            StageResult stage,
            Path workspacePath,
            Path tmpDir,
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        boolean isWindows = System.getProperty("os.name").toLowerCase().startsWith("windows");
        String cmd = stage.getCommand() != null ? stage.getCommand() : "echo 'No command'";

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
            return runProcess(runId, stage.getStageId(), command, workspacePath, boundCredentials, secretsToMask, stageLogs, activeRun);
        } finally {
            Files.deleteIfExists(scriptPath);
        }
    }

    private StageExecutionResult runProcess(
            String runId,
            String stageId,
            List<String> command,
            Path workspacePath,
            List<Credential> boundCredentials,
            List<String> secretsToMask,
            List<String> stageLogs,
            ActiveRun activeRun
    ) throws IOException, InterruptedException {
        ProcessBuilder pb = new ProcessBuilder(command);
        pb.directory(workspacePath.toFile());
        pb.redirectErrorStream(true);
        injectCredentials(pb.environment(), boundCredentials);

        Process process = pb.start();
        activeRun.currentProcess = process;
        AtomicBoolean timedOut = new AtomicBoolean(false);

        long timeoutSec = Math.max(1, properties.getStepTimeoutSeconds());
        ScheduledFuture<?> timeoutTask = timeoutScheduler.schedule(() -> {
            timedOut.set(true);
            destroyProcessTree(process);
        }, timeoutSec, TimeUnit.SECONDS);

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

    private void destroyProcessTree(Process process) {
        try {
            process.toHandle().descendants().forEach(ProcessHandle::destroyForcibly);
            process.destroyForcibly();
        } catch (Exception ignored) {
        }
    }

    private List<Credential> loadBoundCredentials(String pipelineId) {
        Pipeline pipeline = pipelineService.findById(pipelineId).orElse(null);
        if (pipeline == null || pipeline.getCredentialIds() == null) {
            return Collections.emptyList();
        }
        List<Credential> creds = new ArrayList<>();
        for (String credId : pipeline.getCredentialIds()) {
            credentialService.findById(credId).ifPresent(creds::add);
        }
        return creds;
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

    static List<String> extractSecrets(List<Credential> credentials) {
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

    static String maskSecrets(String line, List<String> secrets) {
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

    private static final class ActiveRun {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile Process currentProcess;
    }

    private record StageExecutionResult(int exitCode, boolean cancelled, boolean timedOut) {}
}
