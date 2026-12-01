package com.conduit.agent;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Remote build agent entity persisted under the {@code agents} key in SQLite.
 */
// Store SHA-256 token digests and reported runtime capabilities on Agent for dispatch matching and authentication.
// Ignores unknown JSON properties so older persisted agent records remain readable across upgrades.
@JsonIgnoreProperties(ignoreUnknown = true)
public class Agent {

    private String id;
    private String name;
    private String tokenHash;
    private List<String> labels = new ArrayList<>();
    private String os;
    private String arch;
    private String hostname;
    private boolean dockerAvailable;
    private String version;
    private Instant lastSeenAt;
    private String currentRunId;
    private String createdBy;
    private Instant createdAt;

    public Agent() {
    }

    public Agent(String name, String tokenHash, List<String> labels, String createdBy) {
        this.id = UUID.randomUUID().toString();
        this.name = name;
        this.tokenHash = tokenHash;
        this.labels = labels != null ? new ArrayList<>(labels) : new ArrayList<>();
        this.createdBy = createdBy;
        this.createdAt = Instant.now();
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getTokenHash() { return tokenHash; }
    public void setTokenHash(String tokenHash) { this.tokenHash = tokenHash; }

    public List<String> getLabels() { return labels; }
    public void setLabels(List<String> labels) { this.labels = labels != null ? labels : new ArrayList<>(); }

    public String getOs() { return os; }
    public void setOs(String os) { this.os = os; }

    public String getArch() { return arch; }
    public void setArch(String arch) { this.arch = arch; }

    public String getHostname() { return hostname; }
    public void setHostname(String hostname) { this.hostname = hostname; }

    public boolean isDockerAvailable() { return dockerAvailable; }
    public void setDockerAvailable(boolean dockerAvailable) { this.dockerAvailable = dockerAvailable; }

    public String getVersion() { return version; }
    public void setVersion(String version) { this.version = version; }

    public Instant getLastSeenAt() { return lastSeenAt; }
    public void setLastSeenAt(Instant lastSeenAt) { this.lastSeenAt = lastSeenAt; }

    public String getCurrentRunId() { return currentRunId; }
    public void setCurrentRunId(String currentRunId) { this.currentRunId = currentRunId; }

    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
