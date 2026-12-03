package com.conduit.storage;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.config.DataDirectoryInitializer;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.*;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;

/**
 * SQLite-backed implementation of persistence.
 * Stores all pipeline collections in a single SQLite database file 'conduit.db'
 * using a generic key-value store schema with AES-256-GCM encryption for sensitive keys.
 */
@Service
public class SqliteStorageService {

    private static final Logger log = LoggerFactory.getLogger(SqliteStorageService.class);
    private static final String ENCRYPTED_PREFIX = "enc:v1:";
    private static final Set<String> SENSITIVE_KEYS = Set.of("credentials", "users");

    private final ConduitProperties properties;
    private final EncryptionService encryptionService;
    private final ObjectMapper objectMapper;
    private Connection conn;
    private Path dbFile;

    public SqliteStorageService(
            ConduitProperties properties,
            EncryptionService encryptionService,
            ObjectMapper objectMapper
    ) {
        this.properties = properties;
        this.encryptionService = encryptionService;
        // Inject Spring's ObjectMapper instead of creating a pretty-printing mapper to shrink stored DB payloads and avoid redundant configuration.
        // Removing INDENT_OUTPUT reduces SQLite storage size and serialization overhead across frequent run log updates.
        this.objectMapper = objectMapper;
    }

    @PostConstruct
    public synchronized void init() {
        try {
            Path dbDir = Paths.get(properties.getDataDir()).toAbsolutePath().normalize();
            Files.createDirectories(dbDir);
            DataDirectoryInitializer.applyOwnerOnlyDirPermissions(dbDir);
            this.dbFile = dbDir.resolve("conduit.db");

            // Pre-create conduit.db with owner-only 0600 permissions before SQLite opens it so sensitive rows are never world-readable.
            // Existing databases keep their content while ensuring the database file itself is not left under permissive umask defaults.
            if (!Files.exists(dbFile)) {
                DataDirectoryInitializer.createOwnerOnlyFile(dbFile);
            }

            openConnection();
            log.info("SQLite database storage table initialized successfully at: {}", dbFile.toAbsolutePath());
        } catch (Exception e) {
            log.error("Failed to initialize SQLite database", e);
            throw new StorageException("Failed to initialize SQLite database", e);
        }
    }

    private void openConnection() throws SQLException, ClassNotFoundException {
        String url = "jdbc:sqlite:" + dbFile.toString();
        Class.forName("org.sqlite.JDBC");
        this.conn = DriverManager.getConnection(url);

        // Enable WAL mode and a 5s busy timeout so concurrent reads/writes do not fail immediately with SQLITE_BUSY.
        // Initializing the schema here keeps connection recovery and first-time startup identical.
        try (Statement stmt = conn.createStatement()) {
            stmt.execute("PRAGMA journal_mode=WAL;");
            stmt.execute("PRAGMA busy_timeout=5000;");
            stmt.execute("CREATE TABLE IF NOT EXISTS conduit_storage (" +
                    "key_path TEXT PRIMARY KEY, " +
                    "value_json TEXT" +
                    ");");
        }
    }

    private void ensureConnection() throws SQLException, ClassNotFoundException {
        // Reopen the JDBC connection if SQLite closed it unexpectedly so transient connection drops recover automatically.
        // Callers inside synchronized methods always operate on an open connection.
        if (conn == null || conn.isClosed()) {
            openConnection();
        }
    }

    public synchronized <T> Optional<T> read(String path, Class<T> type) {
        String sql = "SELECT value_json FROM conduit_storage WHERE key_path = ?";
        try {
            ensureConnection();
            try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
                pstmt.setString(1, path);
                try (ResultSet rs = pstmt.executeQuery()) {
                    if (rs.next()) {
                        String json = decodeStoredValue(rs.getString("value_json"));
                        T result = objectMapper.readValue(json, type);
                        return Optional.of(result);
                    }
                    return Optional.empty();
                }
            }
        } catch (Exception e) {
            // Propagate storage or decryption failures instead of returning empty so a corrupt read cannot trigger an empty overwrite.
            // Callers distinguish cleanly between missing keys (Optional.empty) and failed reads (StorageException).
            throw new StorageException("Failed to read key '" + path + "' from SQLite", e);
        }
    }

    public synchronized <T> List<T> readList(String path, Class<T> type) {
        String sql = "SELECT value_json FROM conduit_storage WHERE key_path = ?";
        try {
            ensureConnection();
            try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
                pstmt.setString(1, path);
                try (ResultSet rs = pstmt.executeQuery()) {
                    if (rs.next()) {
                        String json = decodeStoredValue(rs.getString("value_json"));
                        return objectMapper.readValue(
                                json,
                                objectMapper.getTypeFactory().constructCollectionType(List.class, type)
                        );
                    }
                    return Collections.emptyList();
                }
            }
        } catch (Exception e) {
            // Throw StorageException on corrupt JSON or decryption errors rather than silently returning an empty list.
            // Preventing silent empty fallbacks stops subsequent mutations from wiping stored users, credentials, or pipelines.
            throw new StorageException("Failed to read list for key '" + path + "' from SQLite", e);
        }
    }

    public synchronized <T> void write(String path, T data) {
        String sql = "INSERT OR REPLACE INTO conduit_storage (key_path, value_json) VALUES (?, ?)";
        try {
            ensureConnection();
            String json = objectMapper.writeValueAsString(data);
            String stored = encodeStoredValue(path, json);
            try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
                pstmt.setString(1, path);
                pstmt.setString(2, stored);
                pstmt.executeUpdate();
                log.debug("Successfully wrote key '{}' to SQLite.", path);
            }
        } catch (Exception e) {
            log.error("Failed to write key '{}' to SQLite", path, e);
            throw new StorageException("Failed to write to SQLite database", e);
        }
    }

    /**
     * Atomically read, mutate, and persist a typed collection under the storage lock.
     */
    public synchronized <T> List<T> updateList(String path, Class<T> type, UnaryOperator<List<T>> mutator) {
        // Perform read-modify-write inside a single synchronized critical section so concurrent requests cannot overwrite each other's changes.
        // Returns the persisted list copy so services see the exact state committed to SQLite.
        List<T> current = new ArrayList<>(readList(path, type));
        List<T> updated = mutator.apply(current);
        write(path, updated);
        return updated;
    }

    public synchronized void delete(String path) {
        String sql = "DELETE FROM conduit_storage WHERE key_path = ?";
        try {
            ensureConnection();
            try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
                pstmt.setString(1, path);
                int rows = pstmt.executeUpdate();
                if (rows > 0) {
                    log.debug("Successfully deleted key '{}' from SQLite.", path);
                }
            }
        } catch (Exception e) {
            log.error("Failed to delete key '{}' from SQLite", path, e);
            throw new StorageException("Failed to delete from SQLite database", e);
        }
    }

    private String encodeStoredValue(String path, String json) {
        // Encrypt sensitive collections with AES-256-GCM before persisting to SQLite so credentials and user records are protected at rest.
        // Non-sensitive collections stay plain JSON while sensitive rows carry the enc:v1: version marker.
        if (SENSITIVE_KEYS.contains(path)) {
            return ENCRYPTED_PREFIX + encryptionService.encrypt(json);
        }
        return json;
    }

    private String decodeStoredValue(String raw) {
        // Decrypt enc:v1:-prefixed payloads while still accepting legacy unencrypted JSON rows so existing local databases migrate smoothly.
        // Any subsequent write for a sensitive key re-encrypts the row automatically with AES-256-GCM.
        if (raw != null && raw.startsWith(ENCRYPTED_PREFIX)) {
            return encryptionService.decrypt(raw.substring(ENCRYPTED_PREFIX.length()));
        }
        return raw;
    }

    @PreDestroy
    public synchronized void close() {
        try {
            if (conn != null && !conn.isClosed()) {
                log.info("Closing SQLite database connection.");
                conn.close();
            }
        } catch (SQLException e) {
            log.warn("Error closing SQLite database connection", e);
        }
    }

    public static class StorageException extends RuntimeException {
        public StorageException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
