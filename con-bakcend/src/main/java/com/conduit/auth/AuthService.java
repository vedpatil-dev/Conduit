package com.conduit.auth;

import com.conduit.storage.SqliteStorageService;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Authentication business logic: login, refresh rotation, logout, brute-force lockout, and user CRUD.
 */
@Service
public class AuthService {

    private static final Logger log = LoggerFactory.getLogger(AuthService.class);

    private static final int MAX_FAILED_ATTEMPTS = 5;
    private static final Duration LOCKOUT_DURATION = Duration.ofMinutes(15);
    private static final String USERS_PATH = "users";
    private static final String SPECIAL_CHARS = "!@#$%^&*()-_=+[]{}|;:,.<>?";
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final SqliteStorageService storageService;
    private final JwtService jwtService;
    private final PasswordEncoder passwordEncoder;

    public AuthService(SqliteStorageService storageService, JwtService jwtService, PasswordEncoder passwordEncoder) {
        this.storageService = storageService;
        this.jwtService = jwtService;
        this.passwordEncoder = passwordEncoder;
    }

    /**
     * Authenticate a user and return tokens.
     *
     * @throws AuthException on invalid credentials or locked account
     */
    public AuthResult login(AuthRequest request) {
        if (request == null || request.getUsername() == null || request.getPassword() == null) {
            throw new AuthException("Invalid username or password");
        }
        String targetUsername = request.getUsername().trim();

        // Perform the login check and failed-attempt/reset persistence inside one atomic updateList call so concurrent logins cannot race.
        // Matching usernames case-insensitively aligns login with createUser's case-insensitive uniqueness check.
        final User[] authenticatedUser = new User[1];
        final RuntimeException[] authError = new RuntimeException[1];

        storageService.updateList(USERS_PATH, User.class, users -> {
            User user = users.stream()
                    .filter(u -> u.getUsername() != null && u.getUsername().equalsIgnoreCase(targetUsername))
                    .findFirst()
                    .orElse(null);

            if (user == null) {
                authError[0] = new AuthException("Invalid username or password");
                return users;
            }

            if (user.isLocked()) {
                long remainingSeconds = Duration.between(Instant.now(), user.getLockedUntil()).toSeconds();
                authError[0] = new AuthException("Account locked. Try again in " + remainingSeconds + " seconds");
                return users;
            }

            if (!passwordEncoder.matches(request.getPassword(), user.getPasswordHash())) {
                handleFailedAttempt(user);
                authError[0] = new AuthException("Invalid username or password");
                return users;
            }

            user.setFailedAttempts(0);
            user.setLockedUntil(null);
            user.setUpdatedAt(Instant.now());
            authenticatedUser[0] = user;
            return users;
        });

        if (authError[0] != null) {
            throw authError[0];
        }

        User user = authenticatedUser[0];
        String accessToken = jwtService.generateAccessToken(user);
        String refreshToken = jwtService.generateRefreshToken(user, request.isRememberMe());

        log.info("User '{}' logged in successfully", user.getUsername());
        return new AuthResult(accessToken, refreshToken, user, request.isRememberMe());
    }

    /**
     * Refresh access token using a valid refresh token and rotate the refresh token.
     */
    public AuthResult refresh(String refreshToken) {
        Claims claims;
        try {
            claims = jwtService.validateToken(refreshToken);
        } catch (JwtException e) {
            throw new AuthException("Invalid or expired refresh token");
        }

        String type = claims.get("type", String.class);
        if (!"refresh".equals(type)) {
            throw new AuthException("Not a refresh token");
        }

        String jti = jwtService.extractJti(claims);
        String userId = jwtService.extractUserId(claims);
        int tokenVersion = jwtService.extractTokenVersion(claims);
        boolean rememberMe = jwtService.extractRememberMe(claims);
        Instant tokenExp = jwtService.extractExpiration(claims);

        // Rotate refresh tokens atomically: verify tokenVersion and JTI, prune expired revocations, revoke old JTI, and issue a new pair.
        // Prevents replay of stolen refresh tokens and immediately rejects sessions after password or role changes.
        final User[] refreshedUser = new User[1];
        final AuthException[] error = new AuthException[1];

        storageService.updateList(USERS_PATH, User.class, users -> {
            User user = users.stream()
                    .filter(u -> u.getId().equals(userId))
                    .findFirst()
                    .orElse(null);

            if (user == null) {
                error[0] = new AuthException("User not found");
                return users;
            }
            if (user.getTokenVersion() != tokenVersion) {
                error[0] = new AuthException("Session has been invalidated");
                return users;
            }
            if (jti == null || user.getRevokedRefreshTokens().containsKey(jti)) {
                error[0] = new AuthException("Refresh token has been revoked");
                return users;
            }

            Instant now = Instant.now();
            user.getRevokedRefreshTokens().entrySet().removeIf(entry -> entry.getValue().isBefore(now));
            user.getRevokedRefreshTokens().put(jti, tokenExp);
            user.setUpdatedAt(now);
            refreshedUser[0] = user;
            return users;
        });

        if (error[0] != null) {
            throw error[0];
        }

        User user = refreshedUser[0];
        String newAccessToken = jwtService.generateAccessToken(user);
        String newRefreshToken = jwtService.generateRefreshToken(user, rememberMe);

        log.info("Token rotated and refreshed for user '{}'", user.getUsername());
        return new AuthResult(newAccessToken, newRefreshToken, user, rememberMe);
    }

    /**
     * Logout — revoke the refresh token.
     */
    public void logout(String refreshToken) {
        try {
            Claims claims = jwtService.validateToken(refreshToken);
            String jti = jwtService.extractJti(claims);
            String userId = jwtService.extractUserId(claims);
            Instant exp = jwtService.extractExpiration(claims);
            if (jti == null || userId == null) {
                return;
            }

            storageService.updateList(USERS_PATH, User.class, users -> {
                users.stream()
                        .filter(u -> u.getId().equals(userId))
                        .findFirst()
                        .ifPresent(user -> {
                            Instant now = Instant.now();
                            user.getRevokedRefreshTokens().entrySet().removeIf(entry -> entry.getValue().isBefore(now));
                            user.getRevokedRefreshTokens().put(jti, exp);
                            user.setUpdatedAt(now);
                            log.info("User '{}' logged out, refresh token revoked", user.getUsername());
                        });
                return users;
            });
        } catch (JwtException e) {
            log.debug("Logout with invalid token — ignoring");
        }
    }

    /**
     * Find a user by ID.
     */
    public Optional<User> findById(String userId) {
        List<User> users = storageService.readList(USERS_PATH, User.class);
        return users.stream()
                .filter(u -> u.getId().equals(userId))
                .findFirst();
    }

    /**
     * Create the default admin user if no users exist.
     */
    public void ensureDefaultAdmin() {
        // Read CONDUIT_ADMIN_PASSWORD from env/property or generate a random strong initial password instead of shipping a hardcoded credential.
        // Eliminates predictable default credentials on fresh installations while still printing the one-time bootstrap password in startup logs.
        storageService.updateList(USERS_PATH, User.class, users -> {
            if (!users.isEmpty()) {
                return users;
            }

            String configuredPassword = System.getProperty("CONDUIT_ADMIN_PASSWORD");
            if (configuredPassword == null || configuredPassword.isBlank()) {
                configuredPassword = System.getenv("CONDUIT_ADMIN_PASSWORD");
            }

            boolean generated = false;
            String initialPassword;
            if (configuredPassword != null && !configuredPassword.isBlank()) {
                validatePassword(configuredPassword);
                initialPassword = configuredPassword;
            } else {
                initialPassword = generateRandomPassword(16);
                generated = true;
            }

            String hashedPassword = passwordEncoder.encode(initialPassword);
            User admin = new User("admin", "admin@localhost", hashedPassword, Role.ADMIN);
            users.add(admin);

            if (generated) {
                log.warn("=================================================================");
                log.warn("Created default admin user 'admin' with generated password: {}", initialPassword);
                log.warn("Change this password immediately after first login.");
                log.warn("=================================================================");
            } else {
                log.info("Created default admin user 'admin' using CONDUIT_ADMIN_PASSWORD");
            }
            return users;
        });
    }

    /**
     * Change password for a user and invalidate existing tokens.
     */
    public void changePassword(String userId, String currentPassword, String newPassword) {
        validatePassword(newPassword);

        final AuthException[] error = new AuthException[1];
        storageService.updateList(USERS_PATH, User.class, users -> {
            User user = users.stream()
                    .filter(u -> u.getId().equals(userId))
                    .findFirst()
                    .orElse(null);

            if (user == null) {
                error[0] = new AuthException("User not found");
                return users;
            }
            if (!passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
                error[0] = new AuthException("Current password is incorrect");
                return users;
            }

            // Increment tokenVersion when changing a password so all active access and refresh tokens are invalidated at once.
            // Compromised sessions cannot survive a password reset.
            user.setPasswordHash(passwordEncoder.encode(newPassword));
            user.setTokenVersion(user.getTokenVersion() + 1);
            user.getRevokedRefreshTokens().clear();
            user.setUpdatedAt(Instant.now());
            log.info("Password changed for user '{}'", user.getUsername());
            return users;
        });

        if (error[0] != null) {
            throw error[0];
        }
    }

    /**
     * Create a new user (admin only).
     */
    public User createUser(String username, String email, String password, Role role) {
        if (username == null || username.isBlank()) {
            throw new AuthException("Username is required");
        }
        String normalizedUsername = username.trim();
        validatePassword(password);

        final User[] created = new User[1];
        final AuthException[] error = new AuthException[1];

        storageService.updateList(USERS_PATH, User.class, users -> {
            boolean exists = users.stream().anyMatch(u -> u.getUsername().equalsIgnoreCase(normalizedUsername));
            if (exists) {
                error[0] = new AuthException("Username '" + normalizedUsername + "' already exists");
                return users;
            }

            String hashedPassword = passwordEncoder.encode(password);
            User newUser = new User(normalizedUsername, email, hashedPassword, role);
            users.add(newUser);
            created[0] = newUser;
            log.info("Created new user '{}' with role {}", normalizedUsername, role);
            return users;
        });

        if (error[0] != null) {
            throw error[0];
        }
        return created[0];
    }

    /**
     * List all users.
     */
    public List<User> listUsers() {
        return storageService.readList(USERS_PATH, User.class);
    }

    /**
     * Update a user's role (admin only) and invalidate their existing tokens.
     */
    public User updateUserRole(String userId, Role newRole, String requestingUserId) {
        final User[] updated = new User[1];
        final AuthException[] error = new AuthException[1];

        storageService.updateList(USERS_PATH, User.class, users -> {
            User user = users.stream()
                    .filter(u -> u.getId().equals(userId))
                    .findFirst()
                    .orElse(null);

            if (user == null) {
                error[0] = new AuthException("User not found");
                return users;
            }

            // Prevent self-demotion from ADMIN or demoting the last remaining ADMIN so the instance cannot lose administrative access.
            // Incrementing tokenVersion forces the affected user to re-authenticate with their updated role permissions.
            if (user.getRole() == Role.ADMIN && newRole != Role.ADMIN) {
                if (userId.equals(requestingUserId)) {
                    error[0] = new AuthException("Cannot demote your own admin account");
                    return users;
                }
                long adminCount = users.stream().filter(u -> u.getRole() == Role.ADMIN).count();
                if (adminCount <= 1) {
                    error[0] = new AuthException("Cannot demote the last remaining admin");
                    return users;
                }
            }

            user.setRole(newRole);
            user.setTokenVersion(user.getTokenVersion() + 1);
            user.setUpdatedAt(Instant.now());
            updated[0] = user;
            log.info("Updated role for user '{}' to {}", user.getUsername(), newRole);
            return users;
        });

        if (error[0] != null) {
            throw error[0];
        }
        return updated[0];
    }

    /**
     * Delete a user (admin only). Cannot delete yourself.
     */
    public void deleteUser(String userId, String requestingUserId) {
        if (userId.equals(requestingUserId)) {
            throw new AuthException("Cannot delete your own account");
        }

        final AuthException[] error = new AuthException[1];
        storageService.updateList(USERS_PATH, User.class, users -> {
            boolean removed = users.removeIf(u -> u.getId().equals(userId));
            if (!removed) {
                error[0] = new AuthException("User not found");
            } else {
                log.info("Deleted user with ID {}", userId);
            }
            return users;
        });

        if (error[0] != null) {
            throw error[0];
        }
    }

    // --- Private ---

    private void handleFailedAttempt(User user) {
        user.setFailedAttempts(user.getFailedAttempts() + 1);

        if (user.getFailedAttempts() >= MAX_FAILED_ATTEMPTS) {
            user.setLockedUntil(Instant.now().plus(LOCKOUT_DURATION));
            log.warn("User '{}' locked out after {} failed attempts", user.getUsername(), MAX_FAILED_ATTEMPTS);
        }

        user.setUpdatedAt(Instant.now());
    }

    private void validatePassword(String password) {
        if (password == null || password.length() < 8) {
            throw new AuthException("Password must be at least 8 characters long");
        }

        boolean hasUppercase = false;
        boolean hasDigit = false;
        boolean hasSpecial = false;

        for (char c : password.toCharArray()) {
            if (Character.isUpperCase(c)) hasUppercase = true;
            else if (Character.isDigit(c)) hasDigit = true;
            else if (SPECIAL_CHARS.indexOf(c) != -1) hasSpecial = true;
        }

        if (!hasUppercase) throw new AuthException("Password must contain at least one uppercase letter");
        if (!hasDigit) throw new AuthException("Password must contain at least one number");
        if (!hasSpecial) throw new AuthException("Password must contain at least one special character (!@#$%^&* etc.)");
    }

    private static String generateRandomPassword(int length) {
        String upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        String lower = "abcdefghijklmnopqrstuvwxyz";
        String digits = "0123456789";
        String special = "!@#$%^&*-_";
        String all = upper + lower + digits + special;

        List<Character> chars = new ArrayList<>(length);
        chars.add(upper.charAt(SECURE_RANDOM.nextInt(upper.length())));
        chars.add(lower.charAt(SECURE_RANDOM.nextInt(lower.length())));
        chars.add(digits.charAt(SECURE_RANDOM.nextInt(digits.length())));
        chars.add(special.charAt(SECURE_RANDOM.nextInt(special.length())));
        for (int i = 4; i < length; i++) {
            chars.add(all.charAt(SECURE_RANDOM.nextInt(all.length())));
        }
        Collections.shuffle(chars, SECURE_RANDOM);

        StringBuilder sb = new StringBuilder(length);
        for (char c : chars) {
            sb.append(c);
        }
        return sb.toString();
    }

    // --- Inner classes ---

    public static class AuthResult {
        private final String accessToken;
        private final String refreshToken;
        private final User user;
        private final boolean rememberMe;

        public AuthResult(String accessToken, String refreshToken, User user, boolean rememberMe) {
            this.accessToken = accessToken;
            this.refreshToken = refreshToken;
            this.user = user;
            this.rememberMe = rememberMe;
        }

        public String getAccessToken() { return accessToken; }
        public String getRefreshToken() { return refreshToken; }
        public User getUser() { return user; }
        public boolean isRememberMe() { return rememberMe; }
    }

    public static class AuthException extends RuntimeException {
        public AuthException(String message) {
            super(message);
        }
    }
}
