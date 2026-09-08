package com.conduit.storage;

import com.conduit.config.ConduitProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.*;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

/**
 * SQLite-backed implementation of persistence.
 * Stores all pipeline collections in a single SQLite database file 'conduit.db'
 * using a generic key-value store schema.
 */
@Service
@Primary
public class SqliteStorageService implements StorageService {

    private static final Logger log = LoggerFactory.getLogger(SqliteStorageService.class);

    private final ConduitProperties properties;
    private final ObjectMapper objectMapper;
    private Connection conn;

    public SqliteStorageService(ConduitProperties properties) {
        this.properties = properties;
        this.objectMapper = new ObjectMapper()
                .enable(SerializationFeature.INDENT_OUTPUT)
                .findAndRegisterModules();
    }

    @PostConstruct
    public synchronized void init() {
        try {
            Path dbDir = Paths.get(properties.getDataDir()).toAbsolutePath().normalize();
            Files.createDirectories(dbDir);
            Path dbFile = dbDir.resolve("conduit.db");

            log.info("Initializing SQLite database at: {}", dbFile.toAbsolutePath());
            String url = "jdbc:sqlite:" + dbFile.toString();
            
            // Load driver explicitly just in case
            Class.forName("org.sqlite.JDBC");
            this.conn = DriverManager.getConnection(url);

            // Create generic storage table
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE TABLE IF NOT EXISTS conduit_storage (" +
                             "key_path TEXT PRIMARY KEY, " +
                             "value_json TEXT" +
                             ");");
            }
            log.info("SQLite database storage table initialized successfully.");
        } catch (Exception e) {
            log.error("Failed to initialize SQLite database", e);
            throw new RuntimeException("Failed to initialize SQLite database", e);
        }
    }

    @Override
    public synchronized <T> Optional<T> read(String path, Class<T> type) {
        String sql = "SELECT value_json FROM conduit_storage WHERE key_path = ?";
        try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
            pstmt.setString(1, path);
            try (ResultSet rs = pstmt.executeQuery()) {
                if (rs.next()) {
                    String json = rs.getString("value_json");
                    T result = objectMapper.readValue(json, type);
                    return Optional.of(result);
                }
            }
        } catch (Exception e) {
            log.error("Failed to read key '{}' from SQLite: {}", path, e.getMessage());
        }
        return Optional.empty();
    }

    @Override
    public synchronized <T> List<T> readList(String path, Class<T> type) {
        String sql = "SELECT value_json FROM conduit_storage WHERE key_path = ?";
        try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
            pstmt.setString(1, path);
            try (ResultSet rs = pstmt.executeQuery()) {
                if (rs.next()) {
                    String json = rs.getString("value_json");
                    return objectMapper.readValue(json,
                            objectMapper.getTypeFactory().constructCollectionType(List.class, type));
                }
            }
        } catch (Exception e) {
            log.error("Failed to read list for key '{}' from SQLite: {}", path, e.getMessage());
        }
        return Collections.emptyList();
    }

    @Override
    public synchronized <T> void write(String path, T data) {
        String sql = "INSERT OR REPLACE INTO conduit_storage (key_path, value_json) VALUES (?, ?)";
        try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
            String json = objectMapper.writeValueAsString(data);
            pstmt.setString(1, path);
            pstmt.setString(2, json);
            pstmt.executeUpdate();
            log.debug("Successfully wrote key '{}' to SQLite.", path);
        } catch (Exception e) {
            log.error("Failed to write key '{}' to SQLite", path, e);
            throw new RuntimeException("Failed to write to SQLite database", e);
        }
    }

    @Override
    public synchronized void delete(String path) {
        String sql = "DELETE FROM conduit_storage WHERE key_path = ?";
        try (PreparedStatement pstmt = conn.prepareStatement(sql)) {
            pstmt.setString(1, path);
            int rows = pstmt.executeUpdate();
            if (rows > 0) {
                log.debug("Successfully deleted key '{}' from SQLite.", path);
            }
        } catch (Exception e) {
            log.error("Failed to delete key '{}' from SQLite", path, e);
            throw new RuntimeException("Failed to delete from SQLite database", e);
        }
    }

    @Override
    public List<String> list(String directory) {
        return Collections.emptyList();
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
}
