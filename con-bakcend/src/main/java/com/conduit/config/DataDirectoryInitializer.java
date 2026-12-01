package com.conduit.config;

import com.conduit.auth.AuthService;
import com.conduit.auth.JwtService;
import com.conduit.common.EncryptionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

/**
 * Creates the {@code ~/.conduit/} data directory structure on startup
 * and generates {@code conduit.yml} with secret key + JWT keys if it doesn't exist.
 * Also ensures a default admin user exists.
 */
@Component
public class DataDirectoryInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DataDirectoryInitializer.class);

    private final ConduitProperties properties;
    private final AuthService authService;

    public DataDirectoryInitializer(ConduitProperties properties, AuthService authService) {
        this.properties = properties;
        this.authService = authService;
    }

    @Override
    public void run(ApplicationArguments args) throws Exception {
        Path root = Paths.get(properties.getDataDir());

        // Restrict private runtime directories to the owner where supported so logs, pipelines, and workspaces are not world-readable.
        // Enforcing 0700 permissions prevents local multi-user leakage of build artifacts and temp scripts.
        createDirectory(root, true);
        createDirectory(root.resolve("data"), true);
        createDirectory(root.resolve("data/pipelines"), true);
        createDirectory(root.resolve("data/runs"), true);
        createDirectory(root.resolve("tmp"), true);
        createDirectory(root.resolve("logs"), true);
        createDirectory(root.resolve("extensions"), true);

        // Generate conduit.yml if missing
        Path configFile = root.resolve("conduit.yml");
        if (!Files.exists(configFile)) {
            generateDefaultConfig(configFile);
        } else {
            log.info("Config file already exists: {}", configFile);
            loadKeysFromConfig(configFile);
        }

        // Ensure default admin user exists
        authService.ensureDefaultAdmin();

        log.info("Conduit data directory ready: {}", root);
        log.info("Running in {} mode", properties.getMode());
    }

    private void createDirectory(Path path, boolean ownerOnly) throws IOException {
        if (!Files.exists(path)) {
            Files.createDirectories(path);
            if (ownerOnly) {
                applyOwnerOnlyDirPermissions(path);
            }
            log.info("Created directory: {}", path);
        }
    }

    /**
     * Create a new file atomically with owner-only read/write permissions (0600 on POSIX).
     */
    public static void createOwnerOnlyFile(Path file) throws IOException {
        // Apply 0600 permissions at file-creation time instead of chmodding after writing secrets so no TOCTOU window exposes key material.
        // Non-POSIX filesystems fall back to explicit owner-only Java File flags after creation.
        try {
            Set<PosixFilePermission> perms = EnumSet.of(
                    PosixFilePermission.OWNER_READ,
                    PosixFilePermission.OWNER_WRITE
            );
            Files.createFile(file, PosixFilePermissions.asFileAttribute(perms));
        } catch (UnsupportedOperationException e) {
            Files.createFile(file);
            file.toFile().setReadable(false, false);
            file.toFile().setWritable(false, false);
            file.toFile().setReadable(true, true);
            file.toFile().setWritable(true, true);
        }
    }

    /**
     * Restrict a directory to owner-only access (0700 on POSIX).
     */
    public static void applyOwnerOnlyDirPermissions(Path dir) throws IOException {
        // Restrict sensitive directories to owner rwx so temporary scripts and database files stay isolated from other local users.
        // Falls back cleanly on Windows where POSIX permission attributes are unsupported.
        try {
            Set<PosixFilePermission> perms = EnumSet.of(
                    PosixFilePermission.OWNER_READ,
                    PosixFilePermission.OWNER_WRITE,
                    PosixFilePermission.OWNER_EXECUTE
            );
            Files.setPosixFilePermissions(dir, perms);
        } catch (UnsupportedOperationException e) {
            dir.toFile().setReadable(false, false);
            dir.toFile().setWritable(false, false);
            dir.toFile().setReadable(true, true);
            dir.toFile().setWritable(true, true);
        }
    }

    private void generateDefaultConfig(Path configFile) throws IOException {
        String secretKey = EncryptionService.generateSecretKey();
        Map<String, String> jwtKeys = JwtService.generateKeyPair();

        String yaml = """
                # Conduit Configuration
                # Generated automatically on first startup.
                # Do NOT share this file — it contains your encryption secret key and JWT keys.
                
                conduit:
                  secret-key: %s
                  jwt-private-key: %s
                  jwt-public-key: %s
                  mode: %s
                  port: %d
                """.formatted(
                secretKey,
                jwtKeys.get("privateKey"),
                jwtKeys.get("publicKey"),
                properties.getMode(),
                properties.getPort()
        );

        // Create the file with 0600 permissions before writing secret material into it so keys are never readable by other users.
        // TRUNCATE_EXISTING writes into the pre-secured file descriptor without recreating it with default umask.
        createOwnerOnlyFile(configFile);
        Files.writeString(configFile, yaml, StandardCharsets.UTF_8, StandardOpenOption.TRUNCATE_EXISTING);

        // Set on properties so they're available immediately
        properties.setSecretKey(secretKey);
        properties.setJwtPrivateKey(jwtKeys.get("privateKey"));
        properties.setJwtPublicKey(jwtKeys.get("publicKey"));

        log.info("Generated config file with new secret key and JWT keys: {}", configFile);
    }

    @SuppressWarnings("unchecked")
    private void loadKeysFromConfig(Path configFile) {
        // Parse conduit.yml using SnakeYAML instead of fragile line splitting so standard YAML formatting and indentation are respected.
        // Loaded keys populate ConduitProperties when not already supplied by environment variables.
        try {
            String content = Files.readString(configFile, StandardCharsets.UTF_8);
            Object parsed = new Yaml().load(content);
            if (!(parsed instanceof Map<?, ?> rootMap)) {
                return;
            }
            Object conduitObj = rootMap.get("conduit");
            if (!(conduitObj instanceof Map<?, ?> conduitMap)) {
                return;
            }
            Object secretKey = conduitMap.get("secret-key");
            Object jwtPriv = conduitMap.get("jwt-private-key");
            Object jwtPub = conduitMap.get("jwt-public-key");

            if (isBlank(properties.getSecretKey()) && secretKey != null) {
                properties.setSecretKey(secretKey.toString().trim());
            }
            if (isBlank(properties.getJwtPrivateKey()) && jwtPriv != null) {
                properties.setJwtPrivateKey(jwtPriv.toString().trim());
            }
            if (isBlank(properties.getJwtPublicKey()) && jwtPub != null) {
                properties.setJwtPublicKey(jwtPub.toString().trim());
            }
            log.info("Loaded keys from {}", configFile);
        } catch (Exception e) {
            log.warn("Failed to read config file: {}", e.getMessage());
        }
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
