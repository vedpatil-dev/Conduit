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
    }
}
