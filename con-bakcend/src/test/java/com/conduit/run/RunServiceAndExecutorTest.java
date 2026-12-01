package com.conduit.run;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
import com.conduit.credential.CredentialType;
import com.conduit.pipeline.*;
import com.conduit.storage.SqliteStorageService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("local")
class RunServiceAndExecutorTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void configureTempDataDir(DynamicPropertyRegistry registry) {
        registry.add("conduit.data-dir", () -> tempDir.toAbsolutePath().toString());
    }

    @Autowired
    private RunService runService;

    @Autowired
    private PipelineService pipelineService;

    @Autowired
    private CredentialService credentialService;

    @Autowired
    private SqliteStorageService storageService;

    @Autowired
    private RunExecutor runExecutor;

    @BeforeEach
    void resetRunsAndPipelines() {
        storageService.delete("runs");
        storageService.delete("pipelines");
        storageService.delete("credentials");
    }

    @AfterEach
    void cleanupTmp() throws Exception {
        Path tmp = tempDir.resolve("tmp");
        if (Files.exists(tmp)) {
            try (var stream = Files.list(tmp)) {
                assertEquals(0, stream.count(), "Temporary step scripts should be deleted after execution");
            }
        }
    }

    @Test
    void triggerIsAsynchronousAndMasksBoundSecretsInLogs() throws Exception {
        Credential credInput = new Credential("deploy-token", "test", CredentialType.TOKEN, "admin");
        credInput.setToken("superSecretValue987");
        Map<String, Object> createdCred = credentialService.create(credInput, "admin");
        String credId = (String) createdCred.get("id");

        Pipeline input = new Pipeline();
        input.setName("mask-test");
        input.setDefinitionType(DefinitionType.FREESTYLE);
        input.setCredentialIds(List.of(credId));
        input.setBuildSteps(List.of(
                new BuildStep("Print secret", "echo \"token=$DEPLOY_TOKEN\"")
        ));
        Pipeline pipeline = pipelineService.create(input, "admin");

        long startMs = System.currentTimeMillis();
        Run triggered = runService.trigger(pipeline.getId(), "admin");
        long triggerDuration = System.currentTimeMillis() - startMs;

        assertEquals(RunStatus.QUEUED, triggered.getStatus());
        assertTrue(triggerDuration < 1500, "trigger() must return asynchronously");

        Run completed = waitForTerminalRun(triggered.getId(), 10_000);
        assertEquals(RunStatus.PASSED, completed.getStatus());
        String joinedLogs = String.join("\n", completed.getStageResults().get(0).getLogs());
        assertFalse(joinedLogs.contains("superSecretValue987"), "Secret value must never appear in logs: " + joinedLogs);
        assertTrue(joinedLogs.contains("[MASKED]"), "Secret value should be replaced with [MASKED], actual logs:\n" + joinedLogs);
    }

    @Test
    void triggerReturnsImmediatelyAndCancelKillsRunningProcess() throws Exception {
        Pipeline input = new Pipeline();
        input.setName("cancel-test");
        input.setDefinitionType(DefinitionType.FREESTYLE);
        input.setBuildSteps(List.of(
                new BuildStep("Sleep", "sleep 20")
        ));
        Pipeline pipeline = pipelineService.create(input, "admin");

        long start = System.currentTimeMillis();
        Run triggered = runService.trigger(pipeline.getId(), "admin");
        assertTrue(System.currentTimeMillis() - start < 1000);

        // Wait briefly for process to spawn
        Thread.sleep(300);
        Run cancelled = runService.cancel(triggered.getId());
        assertEquals(RunStatus.CANCELLED, cancelled.getStatus());

        Run settled = waitForTerminalRun(triggered.getId(), 5000);
        assertEquals(RunStatus.CANCELLED, settled.getStatus());
    }

    private Run waitForTerminalRun(String runId, long timeoutMs) throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            Run current = runService.findById(runId).orElseThrow();
            boolean terminal = current.getStatus() == RunStatus.PASSED
                    || current.getStatus() == RunStatus.FAILED
                    || current.getStatus() == RunStatus.CANCELLED;
            if (terminal && !runExecutor.isRunActive(runId)) {
                return current;
            }
            Thread.sleep(50);
        }
        return runService.findById(runId).orElseThrow();
    }
}
