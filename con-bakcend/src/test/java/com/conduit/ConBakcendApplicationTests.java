package com.conduit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;

@SpringBootTest
@ActiveProfiles("local")
class ConBakcendApplicationTests {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void configureTempDataDir(DynamicPropertyRegistry registry) {
        // Point conduit.data-dir at an isolated JUnit @TempDir so context tests never touch the user's ~/.conduit folder.
        // Guarantees repeatable startup tests without mutating local runtime state.
        registry.add("conduit.data-dir", () -> tempDir.toAbsolutePath().toString());
    }

    @Test
    void contextLoads() {
    }
}
