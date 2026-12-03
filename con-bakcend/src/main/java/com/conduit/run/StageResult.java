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
        READ_FILE,
        CONDITION
    }

    private String stageId;
    private String stageName;
    private String command;
    // Carry explicit structured action metadata, condition predicates, and dependency edges for DAG execution.
    // Existing shell stages default to StepAction.SHELL with empty dependency lists.
    private StepAction action = StepAction.SHELL;
    private String repoUrl;
    private String branch;
    private String filePath;
    private String condition;
    private List<String> dependsOn = new ArrayList<>();
    // Carry explicit Git credential, Docker image, and target platform metadata on each stage so execution stays deterministic.
    // Ensures historical run records retain exact runtime context across subsequent pipeline edits.
    private String gitCredentialId;
    private String dockerImage;
    private String dockerPlatform;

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
        return gitCheckout(stageId, repoUrl, branch, null);
    }

    public static StageResult gitCheckout(String stageId, String repoUrl, String branch, String gitCredentialId) {
        StageResult sr = new StageResult(stageId, "Checkout", "git checkout " + branch + " (" + repoUrl + ")");
        sr.setAction(StepAction.GIT_CHECKOUT);
        sr.setRepoUrl(repoUrl);
        sr.setBranch(branch);
        sr.setGitCredentialId(gitCredentialId);
        return sr;
    }

    public static StageResult readFile(String stageId, String filePath) {
        StageResult sr = new StageResult(stageId, "Parse " + filePath, "read " + filePath);
        sr.setAction(StepAction.READ_FILE);
        sr.setFilePath(filePath);
        return sr;
    }

    public static StageResult condition(String stageId, String stageName, String condition) {
        String expr = condition != null ? condition.trim() : "";
        StageResult sr = new StageResult(stageId, stageName, "if: " + expr);
        sr.setAction(StepAction.CONDITION);
        sr.setCondition(expr);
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

    public String getCondition() { return condition; }
    public void setCondition(String condition) { this.condition = condition; }

    public List<String> getDependsOn() { return dependsOn; }
    public void setDependsOn(List<String> dependsOn) {
        this.dependsOn = dependsOn != null ? dependsOn : new ArrayList<>();
    }

    public String getGitCredentialId() { return gitCredentialId; }
    public void setGitCredentialId(String gitCredentialId) { this.gitCredentialId = gitCredentialId; }

    public String getDockerImage() { return dockerImage; }
    public void setDockerImage(String dockerImage) { this.dockerImage = dockerImage; }

    public String getDockerPlatform() { return dockerPlatform; }
    public void setDockerPlatform(String dockerPlatform) { this.dockerPlatform = dockerPlatform; }

    public RunStatus getStatus() { return status; }
    public void setStatus(RunStatus status) { this.status = status; }

    public Instant getStartedAt() { return startedAt; }
    public void setStartedAt(Instant startedAt) { this.startedAt = startedAt; }

    public Instant getFinishedAt() { return finishedAt; }
    public void setFinishedAt(Instant finishedAt) { this.finishedAt = finishedAt; }

    public List<String> getLogs() { return logs; }
    public void setLogs(List<String> logs) { this.logs = logs; }
}
