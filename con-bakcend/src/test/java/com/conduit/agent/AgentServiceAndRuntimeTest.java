package com.conduit.agent;

import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
import com.conduit.credential.CredentialType;
import com.conduit.pipeline.*;
import com.conduit.run.Run;
import com.conduit.run.RunService;
import com.conduit.run.RunStatus;
import com.conduit.storage.SqliteStorageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("local")
class AgentServiceAndRuntimeTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void configureTempDataDir(DynamicPropertyRegistry registry) {
        registry.add("conduit.data-dir", () -> tempDir.toAbsolutePath().toString());
    }

    @Autowired
    private AgentService agentService;

    @Autowired
    private PipelineService pipelineService;

    @Autowired
    private RunService runService;

    @Autowired
    private CredentialService credentialService;

    @Autowired
    private SqliteStorageService storageService;

    @Autowired
    private AgentRuntimeController agentRuntimeController;

    @BeforeEach
    void resetCollections() {
        storageService.delete("agents");
        storageService.delete("runs");
        storageService.delete("pipelines");
        storageService.delete("credentials");
    }

    // Verify end-to-end remote agent lifecycle: token hashing, capability matching, job claiming, log masking, and completion.
    // Confirms plaintext tokens are issued once while external agents authenticate cleanly and restore pipelines to ACTIVE.
    @Test
    void agentRegistrationHeartbeatMatchingJobExecutionAndSecretMasking() {
        AgentService.RegisterAgentResult reg = agentService.register(
                "arm64-builder",
                List.of("Rust", "ARM64"),
                "admin"
        );
        assertNotNull(reg.token());
        assertTrue(reg.token().startsWith("cnd_agt_"));
        assertEquals("OFFLINE", reg.agent().status());

        Optional<Agent> badAuth = agentService.authenticateByToken("cnd_agt_invalid");
        assertTrue(badAuth.isEmpty());

        Agent authed = agentService.authenticateByToken(reg.token()).orElseThrow();
        assertEquals(reg.agent().id(), authed.getId());

        AgentService.AgentSummary hb = agentService.heartbeat(
                authed.getId(),
                new AgentService.HeartbeatRequest("linux", "arm64", "mac-studio", true, "1.0.0", List.of())
        );
        assertEquals("ONLINE", hb.status());
        assertEquals("linux", hb.os());
        assertEquals("arm64", hb.arch());
        assertTrue(hb.dockerAvailable());

        Credential secretCred = new Credential("api-token", "test", CredentialType.TOKEN, "admin");
        secretCred.setToken("ultraAgentSecret123");
        Map<String, Object> savedCred = credentialService.create(secretCred, "admin");
        String credId = (String) savedCred.get("id");

        // Pipeline requiring unmatched label should NOT be claimed by arm64-builder
        Pipeline unmatched = new Pipeline();
        unmatched.setName("windows-job");
        unmatched.setDefinitionType(DefinitionType.FREESTYLE);
        unmatched.setExecutionMode(Pipeline.ExecutionMode.AGENT);
        unmatched.setAgentLabels(List.of("windows", "amd64"));
        unmatched.setBuildSteps(List.of(new BuildStep("Build", "cargo build")));
        Pipeline savedUnmatched = pipelineService.create(unmatched, "admin");
        runService.trigger(savedUnmatched.getId(), "admin");

        Agent refreshed = agentService.authenticateByToken(reg.token()).orElseThrow();
        assertTrue(agentService.pollAndClaimJob(refreshed).isEmpty());

        // Matching pipeline should be claimed atomically
        Pipeline matching = new Pipeline();
        matching.setName("rust-arm64");
        matching.setDefinitionType(DefinitionType.FREESTYLE);
        matching.setExecutionMode(Pipeline.ExecutionMode.AGENT);
        matching.setAgentLabels(List.of("linux", "arm64", "rust"));
        matching.setCredentialIds(List.of(credId));
        matching.setDockerImage("rust:1.83-slim");
        matching.setDockerPlatform("linux/arm64");
        matching.setBuildSteps(List.of(new BuildStep("Test", "cargo test")));
        Pipeline savedMatching = pipelineService.create(matching, "admin");

        Run queued = runService.trigger(savedMatching.getId(), "admin");
        assertEquals(RunStatus.QUEUED, queued.getStatus());

        AgentService.AgentJobPayload claimed = agentService.pollAndClaimJob(refreshed).orElseThrow();
        assertEquals(queued.getId(), claimed.runId());
        assertEquals(1, claimed.stages().size());
        assertEquals("linux/arm64", claimed.stages().get(0).getDockerPlatform());
        assertTrue(claimed.secretsToMask().contains("ultraAgentSecret123"));

        String stageId = claimed.stages().get(0).getStageId();
        AgentService.StageUpdateResponse updateResp = agentService.reportStageUpdate(
                refreshed,
                queued.getId(),
                new AgentService.StageUpdateRequest(
                        stageId,
                        RunStatus.PASSED,
                        Instant.now(),
                        Instant.now(),
                        List.of("token was ultraAgentSecret123", "[SUCCESS] Exit code 0")
                )
        );
        assertFalse(updateResp.cancelled());

        Run finished = agentService.completeJob(
                refreshed,
                queued.getId(),
                new AgentService.JobCompleteRequest(RunStatus.PASSED, "Done")
        );
        assertEquals(RunStatus.PASSED, finished.getStatus());
        assertEquals("arm64-builder", finished.getAgentName());
        String logs = String.join("\n", finished.getStageResults().get(0).getLogs());
        assertFalse(logs.contains("ultraAgentSecret123"));
        assertTrue(logs.contains("[MASKED]"));

        Pipeline restored = pipelineService.findById(savedMatching.getId()).orElseThrow();
        assertEquals(PipelineStatus.ACTIVE, restored.getStatus());
    }

    // Verify bundled agent runtime and OS installer scripts are packaged on classpath and served cleanly.
    // Confirms remote hosts can bootstrap via curl | sh or PowerShell irm without needing Docker.
    @Test
    void agentRuntimeControllerServesAgentScriptAndOsInstallers() throws Exception {
        var agentResp = agentRuntimeController.downloadAgentScript();
        assertEquals(200, agentResp.getStatusCode().value());
        assertNotNull(agentResp.getBody());
        String agentBody = new String(agentResp.getBody().getInputStream().readAllBytes());
        assertTrue(agentBody.contains("CONDUIT_AGENT_TOKEN"));

        var shResp = agentRuntimeController.downloadInstallSh();
        assertEquals(200, shResp.getStatusCode().value());
        assertNotNull(shResp.getBody());
        String shBody = new String(shResp.getBody().getInputStream().readAllBytes());
        assertTrue(shBody.contains("api/agent-runtime/agent.mjs"));

        var ps1Resp = agentRuntimeController.downloadInstallPs1();
        assertEquals(200, ps1Resp.getStatusCode().value());
        assertNotNull(ps1Resp.getBody());
        String ps1Body = new String(ps1Resp.getBody().getInputStream().readAllBytes());
        assertTrue(ps1Body.contains("api/agent-runtime/agent.mjs"));
    }
}
