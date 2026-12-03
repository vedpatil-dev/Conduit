package com.conduit.run;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * A single execution of a pipeline.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public class Run {

    private String id;
    private String pipelineId;
    private String pipelineName;
    private String branch;
    private String trigger;
    private RunStatus status;
    private List<StageResult> stageResults = new ArrayList<>();
    private Instant startedAt;
    private Instant finishedAt;
    private long durationMs;
    private String triggeredBy;
    // Record target and claimed remote agent metadata directly on Run for dispatch matching and execution auditability.
    // Preserves which OS, CPU architecture, and worker agent executed each historical build.
    private String executionMode;
    private String targetAgentId;
    private List<String> targetAgentLabels = new ArrayList<>();
    private String agentId;
    private String agentName;
    private String agentOs;
    private String agentArch;

    public Run() {
    }

    public Run(String pipelineId, String pipelineName, String branch, String trigger, String triggeredBy) {
        this.id = UUID.randomUUID().toString();
        this.pipelineId = pipelineId;
        this.pipelineName = pipelineName;
        this.branch = branch;
        this.trigger = trigger;
        this.status = RunStatus.QUEUED;
        this.triggeredBy = triggeredBy;
        this.startedAt = Instant.now();
    }

    // --- Getters & Setters ---

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getPipelineId() { return pipelineId; }
    public void setPipelineId(String pipelineId) { this.pipelineId = pipelineId; }

    public String getPipelineName() { return pipelineName; }
    public void setPipelineName(String pipelineName) { this.pipelineName = pipelineName; }

    public String getBranch() { return branch; }
    public void setBranch(String branch) { this.branch = branch; }

    public String getTrigger() { return trigger; }
    public void setTrigger(String trigger) { this.trigger = trigger; }

    public RunStatus getStatus() { return status; }
    public void setStatus(RunStatus status) { this.status = status; }

    public List<StageResult> getStageResults() { return stageResults; }
    public void setStageResults(List<StageResult> stageResults) { this.stageResults = stageResults; }

    public Instant getStartedAt() { return startedAt; }
    public void setStartedAt(Instant startedAt) { this.startedAt = startedAt; }

    public Instant getFinishedAt() { return finishedAt; }
    public void setFinishedAt(Instant finishedAt) { this.finishedAt = finishedAt; }

    public long getDurationMs() { return durationMs; }
    public void setDurationMs(long durationMs) { this.durationMs = durationMs; }

    public String getTriggeredBy() { return triggeredBy; }
    public void setTriggeredBy(String triggeredBy) { this.triggeredBy = triggeredBy; }

    public String getExecutionMode() { return executionMode != null ? executionMode : "LOCAL"; }
    public void setExecutionMode(String executionMode) { this.executionMode = executionMode; }

    public String getTargetAgentId() { return targetAgentId; }
    public void setTargetAgentId(String targetAgentId) { this.targetAgentId = targetAgentId; }

    public List<String> getTargetAgentLabels() { return targetAgentLabels; }
    public void setTargetAgentLabels(List<String> targetAgentLabels) {
        this.targetAgentLabels = targetAgentLabels != null ? targetAgentLabels : new ArrayList<>();
    }

    public String getAgentId() { return agentId; }
    public void setAgentId(String agentId) { this.agentId = agentId; }

    public String getAgentName() { return agentName; }
    public void setAgentName(String agentName) { this.agentName = agentName; }

    public String getAgentOs() { return agentOs; }
    public void setAgentOs(String agentOs) { this.agentOs = agentOs; }

    public String getAgentArch() { return agentArch; }
    public void setAgentArch(String agentArch) { this.agentArch = agentArch; }
}
