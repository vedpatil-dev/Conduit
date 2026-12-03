package com.conduit.storage;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.credential.Credential;
import com.conduit.credential.CredentialType;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.jupiter.api.Assertions.*;

class SqliteStorageServiceTest {

    @TempDir
    Path tempDir;

    private SqliteStorageService storageService;
    private Path dbFile;

    @BeforeEach
    void setUp() {
        ConduitProperties props = new ConduitProperties();
        props.setDataDir(tempDir.toAbsolutePath().toString());
        props.setSecretKey(EncryptionService.generateSecretKey());

        EncryptionService encryptionService = new EncryptionService(props);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

        storageService = new SqliteStorageService(props, encryptionService, mapper);
        storageService.init();
        dbFile = tempDir.resolve("conduit.db");
    }

    @AfterEach
    void tearDown() {
        storageService.close();
    }

    @Test
    void sensitiveCredentialsAreEncryptedAtRestAndDbHasOwnerOnlyPermissions() throws Exception {
        Credential cred = new Credential("prod-token", "desc", CredentialType.TOKEN, "admin");
        cred.setToken("ghp_verySensitiveSecret123");

        storageService.write("credentials", List.of(cred));

        try (Connection rawConn = DriverManager.getConnection("jdbc:sqlite:" + dbFile);
             PreparedStatement ps = rawConn.prepareStatement("SELECT value_json FROM conduit_storage WHERE key_path = ?")) {
            ps.setString(1, "credentials");
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                String stored = rs.getString("value_json");
                assertTrue(stored.startsWith("enc:v1:"));
                assertFalse(stored.contains("ghp_verySensitiveSecret123"));
            }
        }

        List<Credential> readBack = storageService.readList("credentials", Credential.class);
        assertEquals(1, readBack.size());
        assertEquals("ghp_verySensitiveSecret123", readBack.get(0).getToken());

        try {
            Set<PosixFilePermission> perms = Files.getPosixFilePermissions(dbFile);
            assertFalse(perms.contains(PosixFilePermission.GROUP_READ));
            assertFalse(perms.contains(PosixFilePermission.OTHERS_READ));
        } catch (UnsupportedOperationException ignored) {
        }
    }

    @Test
    void legacyPlaintextRowsMigrateTransparentlyAndCorruptRowsThrowStorageException() throws Exception {
        try (Connection rawConn = DriverManager.getConnection("jdbc:sqlite:" + dbFile);
             PreparedStatement ps = rawConn.prepareStatement("INSERT OR REPLACE INTO conduit_storage (key_path, value_json) VALUES (?, ?)")) {
            ps.setString(1, "credentials");
            ps.setString(2, "[{\"id\":\"1\",\"name\":\"legacy\",\"type\":\"SECRET_TEXT\",\"secretText\":\"plain-val\"}]");
            ps.executeUpdate();
        }

        List<Credential> loaded = storageService.readList("credentials", Credential.class);
        assertEquals(1, loaded.size());
        assertEquals("plain-val", loaded.get(0).getSecretText());

        try (Connection rawConn = DriverManager.getConnection("jdbc:sqlite:" + dbFile);
             PreparedStatement ps = rawConn.prepareStatement("INSERT OR REPLACE INTO conduit_storage (key_path, value_json) VALUES (?, ?)")) {
            ps.setString(1, "pipelines");
            ps.setString(2, "{corrupt-json");
            ps.executeUpdate();
        }

        assertThrows(SqliteStorageService.StorageException.class,
                () -> storageService.readList("pipelines", Object.class));
    }

    @Test
    void concurrentUpdateListPreservesEveryWrite() throws Exception {
        int threads = 12;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<?>> futures = new ArrayList<>();

        for (int i = 0; i < threads; i++) {
            final int idx = i;
            futures.add(pool.submit(() -> {
                start.await();
                storageService.updateList("items", String.class, list -> {
                    list.add("item-" + idx);
                    return list;
                });
                return null;
            }));
        }

        start.countDown();
        for (Future<?> f : futures) {
            f.get();
        }
        pool.shutdownNow();

        List<String> finalItems = storageService.readList("items", String.class);
        assertEquals(threads, finalItems.size());
    }
}
