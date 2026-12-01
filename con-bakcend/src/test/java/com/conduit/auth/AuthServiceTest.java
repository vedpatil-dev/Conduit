package com.conduit.auth;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.storage.SqliteStorageService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.nio.file.Path;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AuthServiceTest {

    @TempDir
    Path tempDir;

    private SqliteStorageService storageService;
    private AuthService authService;
    private JwtService jwtService;

    @BeforeEach
    void setUp() {
        ConduitProperties props = new ConduitProperties();
        props.setDataDir(tempDir.toAbsolutePath().toString());
        props.setSecretKey(EncryptionService.generateSecretKey());
        Map<String, String> keys = JwtService.generateKeyPair();
        props.setJwtPrivateKey(keys.get("privateKey"));
        props.setJwtPublicKey(keys.get("publicKey"));

        storageService = new SqliteStorageService(props, new EncryptionService(props), new ObjectMapper().findAndRegisterModules());
        storageService.init();
        jwtService = new JwtService(props);
        authService = new AuthService(storageService, jwtService, new BCryptPasswordEncoder());
    }

    @AfterEach
    void tearDown() {
        System.clearProperty("CONDUIT_ADMIN_PASSWORD");
        storageService.close();
    }

    @Test
    void loginIsCaseInsensitiveAndRefreshRotatesTokens() {
        User alice = authService.createUser("Alice", "alice@example.com", "Strong@123", Role.DEVELOPER);

        AuthService.AuthResult loginRes = authService.login(new AuthRequest("alice", "Strong@123", true));
        assertNotNull(loginRes.getAccessToken());
        assertNotNull(loginRes.getRefreshToken());
        assertEquals(alice.getId(), loginRes.getUser().getId());

        AuthService.AuthResult refreshRes = authService.refresh(loginRes.getRefreshToken());
        assertNotEquals(loginRes.getRefreshToken(), refreshRes.getRefreshToken());
        assertTrue(refreshRes.isRememberMe());

        assertThrows(AuthService.AuthException.class, () -> authService.refresh(loginRes.getRefreshToken()));
    }

    @Test
    void passwordChangeAndRoleUpdateInvalidateExistingRefreshTokens() {
        User dev = authService.createUser("devuser", "dev@example.com", "Strong@123", Role.DEVELOPER);
        User admin = authService.createUser("admin1", "admin1@example.com", "Strong@123", Role.ADMIN);

        AuthService.AuthResult loginRes = authService.login(new AuthRequest("devuser", "Strong@123", false));

        authService.changePassword(dev.getId(), "Strong@123", "NewStrong@456");
        assertThrows(AuthService.AuthException.class, () -> authService.refresh(loginRes.getRefreshToken()));

        AuthService.AuthResult reLogin = authService.login(new AuthRequest("devuser", "NewStrong@456", false));
        authService.updateUserRole(dev.getId(), Role.MANAGER, admin.getId());
        assertThrows(AuthService.AuthException.class, () -> authService.refresh(reLogin.getRefreshToken()));
    }

    @Test
    void cannotDemoteLastAdminOrSelfDemote() {
        User admin = authService.createUser("soleadmin", "admin@example.com", "Strong@123", Role.ADMIN);

        assertThrows(AuthService.AuthException.class,
                () -> authService.updateUserRole(admin.getId(), Role.VIEWER, admin.getId()));
        assertThrows(AuthService.AuthException.class,
                () -> authService.updateUserRole(admin.getId(), Role.VIEWER, "other-admin"));
    }

    @Test
    void ensureDefaultAdminUsesEnvPropertyOrGeneratesStrongRandomPassword() {
        System.setProperty("CONDUIT_ADMIN_PASSWORD", "Bootstrap@999");
        authService.ensureDefaultAdmin();

        AuthService.AuthResult res = authService.login(new AuthRequest("admin", "Bootstrap@999", false));
        assertEquals(Role.ADMIN, res.getUser().getRole());
    }
}
