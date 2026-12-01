package com.conduit.run;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Result of a single stage execution within a run.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public class StageResult {

    public enum StepAction {
        SHELL,
        GIT_CHECKOUT,
        READ_FILE
    }

    private String stageId;
    private String stageName;
    private String command;
    // Carry explicit structured action metadata for built-in git/file steps so execution never relies on shell interpolation.
    // Existing shell stages default to StepAction.SHELL when action is absent or null.
    private StepAction action = StepAction.SHELL;
    private String repoUrl;
    private String branch;
    private String filePath;

    private RunStatus status;
    private Instant startedAt;
    private Instant finishedAt;
    private List<String> logs = new ArrayList<>();

    public StageResult() {
    }

    public StageResult(String stageId, String stageName, String command) {
        this.stageId = stageId;
        this.stageName = stageName;
        this.command = command;
        this.action = StepAction.SHELL;
        this.status = RunStatus.QUEUED;
    }

    public static StageResult gitCheckout(String stageId, String repoUrl, String branch) {
        StageResult sr = new StageResult(stageId, "Checkout", "git checkout " + branch + " (" + repoUrl + ")");
        sr.setAction(StepAction.GIT_CHECKOUT);
        sr.setRepoUrl(repoUrl);
        sr.setBranch(branch);
        return sr;
    }

    public static StageResult readFile(String stageId, String filePath) {
        StageResult sr = new StageResult(stageId, "Parse " + filePath, "read " + filePath);
        sr.setAction(StepAction.READ_FILE);
        sr.setFilePath(filePath);
        return sr;
    }

    // --- Getters & Setters ---

    public String getStageId() { return stageId; }
    public void setStageId(String stageId) { this.stageId = stageId; }

    public String getStageName() { return stageName; }
    public void setStageName(String stageName) { this.stageName = stageName; }

    public String getCommand() { return command; }
    public void setCommand(String command) { this.command = command; }

    public StepAction getAction() { return action != null ? action : StepAction.SHELL; }
    public void setAction(StepAction action) { this.action = action; }

    public String getRepoUrl() { return repoUrl; }
    public void setRepoUrl(String repoUrl) { this.repoUrl = repoUrl; }

    public String getBranch() { return branch; }
    public void setBranch(String branch) { this.branch = branch; }

    public String getFilePath() { return filePath; }
    public void setFilePath(String filePath) { this.filePath = filePath; }

    public RunStatus getStatus() { return status; }
    public void setStatus(RunStatus status) { this.status = status; }

    public Instant getStartedAt() { return startedAt; }
    public void setStartedAt(Instant startedAt) { this.startedAt = startedAt; }

    public Instant getFinishedAt() { return finishedAt; }
    public void setFinishedAt(Instant finishedAt) { this.finishedAt = finishedAt; }

    public List<String> getLogs() { return logs; }
    public void setLogs(List<String> logs) { this.logs = logs; }
}
