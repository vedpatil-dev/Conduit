package com.conduit.pipeline;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.storage.SqliteStorageService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class PipelineServiceTest {

    @TempDir
    Path tempDir;

    private SqliteStorageService storageService;
    private PipelineService pipelineService;

    @BeforeEach
    void setUp() {
        ConduitProperties props = new ConduitProperties();
        props.setDataDir(tempDir.toAbsolutePath().toString());
        props.setSecretKey(EncryptionService.generateSecretKey());
        storageService = new SqliteStorageService(props, new EncryptionService(props), new ObjectMapper().findAndRegisterModules());
        storageService.init();
        pipelineService = new PipelineService(storageService);
    }

    @AfterEach
    void tearDown() {
        storageService.close();
    }

    @Test
    void createDefaultsStatusToActiveWhenNotProvided() {
        Pipeline input = new Pipeline();
        input.setName("build-main");

        Pipeline created = pipelineService.create(input, "tester");

        assertEquals(PipelineStatus.ACTIVE, created.getStatus());
        assertNotNull(created.getId());
        assertEquals(1, pipelineService.list().size());
    }

    @Test
    void createUsesProvidedStatusWhenPresent() {
        Pipeline input = new Pipeline();
        input.setName("build-release");
        input.setStatus(PipelineStatus.PAUSED);

        Pipeline created = pipelineService.create(input, "tester");

        assertEquals(PipelineStatus.PAUSED, created.getStatus());
    }

    @Test
    void createRejectsBlankNameAndDuplicateNames() {
        Pipeline blank = new Pipeline();
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(blank, "tester"));

        Pipeline first = new Pipeline();
        first.setName("api-build");
        pipelineService.create(first, "tester");

        Pipeline dup = new Pipeline();
        dup.setName("API-BUILD");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(dup, "tester"));
    }

    @Test
    void createRejectsCommandInjectionAndPathTraversalInputs() {
        Pipeline badRepo = new Pipeline();
        badRepo.setName("bad-repo");
        badRepo.setRepoUrl("https://github.com/org/repo; rm -rf /");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badRepo, "tester"));

        Pipeline badBranch = new Pipeline();
        badBranch.setName("bad-branch");
        badBranch.setBranch("--upload-pack=evil");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badBranch, "tester"));

        Pipeline badPath = new Pipeline();
        badPath.setName("bad-path");
        badPath.setConduitFilePath("../../etc/passwd");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badPath, "tester"));

        Pipeline badImage = new Pipeline();
        badImage.setName("bad-image");
        badImage.setDockerImage("--privileged");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badImage, "tester"));

        Pipeline badRegistry = new Pipeline();
        badRegistry.setName("bad-registry");
        badRegistry.setDockerRegistry("ghcr.io/../../etc");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badRegistry, "tester"));

        Pipeline badPlatform = new Pipeline();
        badPlatform.setName("bad-platform");
        badPlatform.setDockerPlatform("--privileged");
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badPlatform, "tester"));

        Pipeline badStageDocker = new Pipeline();
        badStageDocker.setName("bad-stage-docker");
        Stage s = new Stage("Build", Stage.StageType.BUILD, "cargo build");
        s.setDockerPlatform("linux/../../etc");
        badStageDocker.setStages(java.util.List.of(s));
        assertThrows(PipelineService.PipelineException.class, () -> pipelineService.create(badStageDocker, "tester"));
    }

    // Verify Docker target platform, per-stage overrides, and remote agent routing fields persist and normalize cleanly.
    // Ensures pipeline defaults remain backwards-compatible while supporting multi-arch containers and agent labels.
    @Test
    void createPersistsMultiArchPlatformStageOverridesAndAgentRouting() {
        Pipeline input = new Pipeline();
        input.setName("multi-arch-agent");
        input.setDockerImage("rust:1.83-slim");
        input.setDockerPlatform("linux/arm64");
        input.setExecutionMode(Pipeline.ExecutionMode.AGENT);
        input.setAgentLabels(java.util.List.of("Rust", "arm64", "rust"));

        Stage buildStage = new Stage("Build", Stage.StageType.BUILD, "cargo build");
        buildStage.setDockerImage("golang:1.23-alpine");
        buildStage.setDockerPlatform("linux/amd64");
        input.setStages(java.util.List.of(buildStage));

        Pipeline created = pipelineService.create(input, "tester");
        assertEquals("linux/arm64", created.getDockerPlatform());
        assertEquals(Pipeline.ExecutionMode.AGENT, created.getExecutionMode());
        assertEquals(java.util.List.of("rust", "arm64"), created.getAgentLabels());
        assertEquals("golang:1.23-alpine", created.getStages().get(0).getDockerImage());
        assertEquals("linux/amd64", created.getStages().get(0).getDockerPlatform());
    }

    @Test
    void createUpdateAndClearGitAndDockerFields() {
        Pipeline input = new Pipeline();
        input.setName("docker-git-pipeline");
        input.setRepoUrl("https://github.com/org/private-repo.git");
        input.setBranch("main");
        input.setGitCredentialId("git-cred-1");
        input.setDockerImage("node:22-alpine");
        input.setDockerRegistry("ghcr.io");
        input.setDockerCredentialId("docker-cred-1");

        Pipeline created = pipelineService.create(input, "tester");
        assertEquals("git-cred-1", created.getGitCredentialId());
        assertEquals("node:22-alpine", created.getDockerImage());
        assertEquals("ghcr.io", created.getDockerRegistry());
        assertEquals("docker-cred-1", created.getDockerCredentialId());

        // Partial update should preserve Git/Docker fields when omitted
        Pipeline partial = new Pipeline();
        partial.setStatus(PipelineStatus.PAUSED);
        Pipeline afterPartial = pipelineService.update(created.getId(), partial);
        assertEquals("node:22-alpine", afterPartial.getDockerImage());
        assertEquals("git-cred-1", afterPartial.getGitCredentialId());

        // Explicit blank strings should clear Git/Docker fields
        Pipeline clear = new Pipeline();
        clear.setGitCredentialId("");
        clear.setDockerImage("");
        clear.setDockerRegistry("");
        clear.setDockerCredentialId("");
        Pipeline cleared = pipelineService.update(created.getId(), clear);
        assertNull(cleared.getGitCredentialId());
        assertNull(cleared.getDockerImage());
        assertNull(cleared.getDockerRegistry());
        assertNull(cleared.getDockerCredentialId());
    }
}
