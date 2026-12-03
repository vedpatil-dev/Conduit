package com.conduit.auth;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.*;

/**
 * User model stored in SQLite {@code conduit_storage}.
 */
// Ignore unknown legacy fields such as removed apiTokens so existing databases deserialize cleanly after model cleanup.
// Preserving backward-compatible deserialization prevents startup lockouts on existing user records.
@JsonIgnoreProperties(ignoreUnknown = true)
public class User {

    private String id;
    private String username;
    private String email;
    private String passwordHash;

    private Role role;

    // Track per-user token version and JTI-to-expiration map so password/role changes invalidate all active tokens and old JTIs can be pruned.
    // Replacing the unbounded JTI set keeps user records bounded while allowing instant session revocation.
    private int tokenVersion = 0;
    private Map<String, Instant> revokedRefreshTokens = new HashMap<>();

    /** Number of consecutive failed login attempts. */
    private int failedAttempts;

    /** Account locked until this instant (null = not locked). */
    private Instant lockedUntil;

    private Instant createdAt;
    private Instant updatedAt;

    public User() {
    }

    public User(String username, String email, String passwordHash, Role role) {
        this.id = UUID.randomUUID().toString();
        this.username = username;
        this.email = email;
        this.passwordHash = passwordHash;
        this.role = role;
        this.createdAt = Instant.now();
        this.updatedAt = Instant.now();
    }

    // --- Getters & Setters ---

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getUsername() { return username; }
    public void setUsername(String username) { this.username = username; }

    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }

    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }

    public Role getRole() { return role; }
    public void setRole(Role role) { this.role = role; }

    public int getTokenVersion() { return tokenVersion; }
    public void setTokenVersion(int tokenVersion) { this.tokenVersion = tokenVersion; }

    public Map<String, Instant> getRevokedRefreshTokens() { return revokedRefreshTokens; }

    public void setRevokedRefreshTokens(Map<String, Instant> revokedRefreshTokens) {
        this.revokedRefreshTokens = revokedRefreshTokens != null ? revokedRefreshTokens : new HashMap<>();
    }

    @JsonSetter("revokedRefreshTokens")
    public void setRevokedRefreshTokensFromJson(JsonNode node) {
        // Accept both the legacy array format of JTI strings and the newer JTI-to-expiry object map when reading stored users.
        // Legacy records upgrade transparently to the map representation on the next write without breaking login or refresh.
        Map<String, Instant> parsed = new HashMap<>();
        if (node == null || node.isNull()) {
            this.revokedRefreshTokens = parsed;
            return;
        }
        if (node.isArray()) {
            Instant fallbackExpiry = Instant.now().plusSeconds(30L * 24 * 3600);
            for (JsonNode entry : node) {
                if (entry.isTextual()) {
                    parsed.put(entry.asText(), fallbackExpiry);
                }
            }
        } else if (node.isObject()) {
            node.fields().forEachRemaining(entry -> {
                JsonNode val = entry.getValue();
                if (val.isTextual()) {
                    parsed.put(entry.getKey(), Instant.parse(val.asText()));
                } else if (val.isNumber()) {
                    parsed.put(entry.getKey(), Instant.ofEpochSecond(val.asLong()));
                }
            });
        }
        this.revokedRefreshTokens = parsed;
    }

    public int getFailedAttempts() { return failedAttempts; }
    public void setFailedAttempts(int failedAttempts) { this.failedAttempts = failedAttempts; }

    public Instant getLockedUntil() { return lockedUntil; }
    public void setLockedUntil(Instant lockedUntil) { this.lockedUntil = lockedUntil; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }

    /** Check if the account is currently locked. */
    @JsonIgnore
    public boolean isLocked() {
        return lockedUntil != null && Instant.now().isBefore(lockedUntil);
    }
}
