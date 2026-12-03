package com.conduit.run;

import com.conduit.common.EncryptionService;
import com.conduit.config.ConduitProperties;
import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
import com.conduit.credential.CredentialType;
import com.conduit.pipeline.*;
import com.conduit.storage.SqliteStorageService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("local")
class RunServiceAndExecutorTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void configureTempDataDir(DynamicPropertyRegistry registry) {
        registry.add("conduit.data-dir", () -> tempDir.toAbsolutePath().toString());
    }

    @Autowired
    private RunService runService;

    @Autowired
    private PipelineService pipelineService;

    @Autowired
    private CredentialService credentialService;

    @Autowired
    private SqliteStorageService storageService;

    @Autowired
    private RunExecutor runExecutor;

    @BeforeEach
    void resetRunsAndPipelines() {
        storageService.delete("runs");
        storageService.delete("pipelines");
        storageService.delete("credentials");
    }

    @AfterEach
    void cleanupTmp() throws Exception {
        Path tmp = tempDir.resolve("tmp");
        if (Files.exists(tmp)) {
            try (var stream = Files.list(tmp)) {
                assertEquals(0, stream.count(), "Temporary step scripts should be deleted after execution");
            }
        }
    }

    @Test
    void triggerIsAsynchronousAndMasksBoundSecretsInLogs() throws Exception {
        Credential credInput = new Credential("deploy-token", "test", CredentialType.TOKEN, "admin");
        credInput.setToken("superSecretValue987");
        Map<String, Object> createdCred = credentialService.create(credInput, "admin");
        String credId = (String) createdCred.get("id");

        Pipeline input = new Pipeline();
        input.setName("mask-test");
        input.setDefinitionType(DefinitionType.FREESTYLE);
        input.setCredentialIds(List.of(credId));
        input.setBuildSteps(List.of(
                new BuildStep("Print secret", "echo \"token=$DEPLOY_TOKEN\"")
        ));
        Pipeline pipeline = pipelineService.create(input, "admin");

        long startMs = System.currentTimeMillis();
        Run triggered = runService.trigger(pipeline.getId(), "admin");
        long triggerDuration = System.currentTimeMillis() - startMs;

        assertEquals(RunStatus.QUEUED, triggered.getStatus());
        assertTrue(triggerDuration < 1500, "trigger() must return asynchronously");

        Run completed = waitForTerminalRun(triggered.getId(), 10_000);
        assertEquals(RunStatus.PASSED, completed.getStatus());
        String joinedLogs = String.join("\n", completed.getStageResults().get(0).getLogs());
        assertFalse(joinedLogs.contains("superSecretValue987"), "Secret value must never appear in logs: " + joinedLogs);
        assertTrue(joinedLogs.contains("[MASKED]"), "Secret value should be replaced with [MASKED], actual logs:\n" + joinedLogs);
    }

    @Test
    void triggerReturnsImmediatelyAndCancelKillsRunningProcess() throws Exception {
        Pipeline input = new Pipeline();
        input.setName("cancel-test");
        input.setDefinitionType(DefinitionType.FREESTYLE);
        input.setBuildSteps(List.of(
                new BuildStep("Sleep", "sleep 20")
        ));
        Pipeline pipeline = pipelineService.create(input, "admin");

        long start = System.currentTimeMillis();
        Run triggered = runService.trigger(pipeline.getId(), "admin");
        assertTrue(System.currentTimeMillis() - start < 1000);

        // Wait briefly for process to spawn
        Thread.sleep(300);
        Run cancelled = runService.cancel(triggered.getId());
        assertEquals(RunStatus.CANCELLED, cancelled.getStatus());

        Run settled = waitForTerminalRun(triggered.getId(), 5000);
        assertEquals(RunStatus.CANCELLED, settled.getStatus());
    }

    @Test
    void buildStageResultsPrependsGitCheckoutAndPropagatesDockerImageOnFreestyle() {
        Pipeline pipeline = new Pipeline();
        pipeline.setName("freestyle-docker-git");
        pipeline.setDefinitionType(DefinitionType.FREESTYLE);
        pipeline.setRepoUrl("https://github.com/org/app.git");
        pipeline.setBranch("develop");
        pipeline.setGitCredentialId("git-cred-42");
        pipeline.setDockerImage("node:22-alpine");
        pipeline.setBuildSteps(List.of(
                new BuildStep("Test", "pnpm test")
        ));

        List<StageResult> stages = runService.buildStageResults(pipeline);
        assertEquals(2, stages.size());
        assertEquals(StageResult.StepAction.GIT_CHECKOUT, stages.get(0).getAction());
        assertEquals("git-cred-42", stages.get(0).getGitCredentialId());
        assertNull(stages.get(0).getDockerImage());

        assertEquals(StageResult.StepAction.SHELL, stages.get(1).getAction());
        assertEquals("node:22-alpine", stages.get(1).getDockerImage());
    }

    @Test
    void gitAndDockerCommandHelpersKeepSecretsOutOfProcessArguments() throws Exception {
        Path tmp = tempDir.resolve("helper-tmp");
        Files.createDirectories(tmp);

        Path askPass = RunExecutor.createGitAskPassScript(tmp, false);
        assertTrue(Files.exists(askPass));
        String scriptBody = Files.readString(askPass);
        assertTrue(scriptBody.contains("CONDUIT_GIT_USERNAME"));
        assertTrue(scriptBody.contains("CONDUIT_GIT_PASSWORD"));
        Files.deleteIfExists(askPass);

        Path keyFile = tmp.resolve("id_ed25519");
        Path hostsFile = tmp.resolve("known_hosts");
        String sshCmd = RunExecutor.buildGitSshCommand(keyFile, hostsFile, true);
        assertTrue(sshCmd.contains("IdentitiesOnly=yes"));
        assertTrue(sshCmd.contains("BatchMode=yes"));
        assertTrue(sshCmd.contains("UserKnownHostsFile="));

        Credential cred = new Credential("registry-secret", "docker", CredentialType.USERNAME_PASSWORD, "admin");
        cred.setUsername("ci-bot");
        cred.setPassword("ultraSecretPass999");

        List<String> envNames = RunExecutor.collectForwardedEnvNames(List.of(cred));
        assertEquals(List.of("REGISTRY_SECRET_USR", "REGISTRY_SECRET_PSW"), envNames);

        List<String> dockerRunCmd = RunExecutor.buildDockerRunCommand("conduit-test", tempDir, "node:22-alpine", envNames);
        String joined = String.join(" ", dockerRunCmd);
        assertFalse(joined.contains("ultraSecretPass999"));
        assertTrue(dockerRunCmd.contains("-e"));
        assertTrue(dockerRunCmd.contains("REGISTRY_SECRET_PSW"));
        assertTrue(dockerRunCmd.contains("node:22-alpine"));

        List<String> armCmd = RunExecutor.buildDockerRunCommand(
                "conduit-arm", tempDir, "rust:1.83-slim", "linux/arm64", envNames);
        assertTrue(armCmd.contains("--platform"));
        assertTrue(armCmd.contains("linux/arm64"));

        List<String> loginCmd = RunExecutor.buildDockerLoginCommand("ci-bot", "ghcr.io");
        assertTrue(loginCmd.contains("--password-stdin"));
        assertFalse(String.join(" ", loginCmd).contains("ultraSecretPass999"));
    }

    // Verify per-stage Docker image/platform overrides and Groovy agent { docker { ... } } precedence rules.
    // Confirms host-only pipelines do not receive orphaned --platform flags while polyglot stages keep their own targets.
    @Test
    void buildStageResultsAppliesStageAndGroovyDockerAgentPrecedence() {
        Pipeline stagePipeline = new Pipeline();
        stagePipeline.setName("polyglot-stages");
        stagePipeline.setDockerImage("node:22-alpine");
        stagePipeline.setDockerPlatform("linux/amd64");
        Stage s1 = new Stage("Rust Build", Stage.StageType.BUILD, "cargo build");
        s1.setDockerImage("rust:1.83-slim");
        s1.setDockerPlatform("linux/arm64");
        Stage s2 = new Stage("Web Build", Stage.StageType.BUILD, "pnpm build");
        stagePipeline.setStages(List.of(s1, s2));

        List<StageResult> resolved = runService.buildStageResults(stagePipeline);
        assertEquals("rust:1.83-slim", resolved.get(0).getDockerImage());
        assertEquals("linux/arm64", resolved.get(0).getDockerPlatform());
        assertEquals("node:22-alpine", resolved.get(1).getDockerImage());
        assertEquals("linux/amd64", resolved.get(1).getDockerPlatform());

        Pipeline scriptPipeline = new Pipeline();
        scriptPipeline.setName("groovy-docker-agent");
        scriptPipeline.setDefinitionType(DefinitionType.SCRIPT);
        scriptPipeline.setScript("""
                pipeline {
                  agent {
                    docker {
                      image 'golang:1.23-alpine'
                      platform 'linux/arm64'
                    }
                  }
                  stages {
                    stage('Go Test') {
                      steps {
                        sh 'go test ./...'
                      }
                    }
                    stage('Cpp Check') {
                      agent {
                        docker {
                          image 'gcc:14'
                          platform 'linux/amd64'
                        }
                      }
                      steps {
                        sh 'g++ --version'
                      }
                    }
                  }
                }
                """);

        List<StageResult> scriptStages = runService.buildStageResults(scriptPipeline);
        assertEquals("golang:1.23-alpine", scriptStages.get(0).getDockerImage());
        assertEquals("linux/arm64", scriptStages.get(0).getDockerPlatform());
        assertEquals("gcc:14", scriptStages.get(1).getDockerImage());
        assertEquals("linux/amd64", scriptStages.get(1).getDockerPlatform());
    }

    // Verify Condition gates execute matching branches, skip false branches cleanly, and run status == 'failure' handlers.
    // Confirms false conditions never falsely fail a healthy pipeline while real stage failures still mark the run FAILED.
    @Test
    void conditionBranchesSkipFalsePathsAndAllowFailureHandlers() throws Exception {
        // 1. Branching workflow: true condition runs downstream, false condition skips downstream, run passes
        Stage build = new Stage("Build", Stage.StageType.BUILD, "echo build-ok");
        Stage condMain = new Stage("If Main", Stage.StageType.CONDITION, "");
        condMain.setCondition("branch == 'main'");
        condMain.setDependsOn(List.of(build.getId()));

        Stage deployMain = new Stage("Deploy Main", Stage.StageType.DEPLOY, "echo deploy-main");
        deployMain.setDependsOn(List.of(condMain.getId()));

        Stage condDev = new Stage("If Develop", Stage.StageType.CONDITION, "");
        condDev.setCondition("branch == 'develop'");
        condDev.setDependsOn(List.of(build.getId()));

        Stage deployDev = new Stage("Deploy Dev", Stage.StageType.DEPLOY, "echo deploy-dev");
        deployDev.setDependsOn(List.of(condDev.getId()));

        Stage condShellTrue = new Stage("Shell True", Stage.StageType.CONDITION, "");
        condShellTrue.setCondition("shell: test 1 -eq 1");
        Stage condShellFalse = new Stage("Shell False", Stage.StageType.CONDITION, "");
        condShellFalse.setCondition("shell: test 1 -eq 2");

        Pipeline branchPipeline = new Pipeline();
        branchPipeline.setName("cond-branch-test");
        branchPipeline.setBranch("main");
        branchPipeline.setDefinitionType(DefinitionType.FREESTYLE);
        branchPipeline.setStages(List.of(build, condMain, deployMain, condDev, deployDev, condShellTrue, condShellFalse));
        Pipeline savedBranch = pipelineService.create(branchPipeline, "admin");

        Run branchRun = runService.trigger(savedBranch.getId(), "admin");
        Run settledBranch = waitForTerminalRun(branchRun.getId(), 10_000);
        assertEquals(RunStatus.PASSED, settledBranch.getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledBranch, "Build").getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledBranch, "If Main").getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledBranch, "Deploy Main").getStatus());
        assertEquals(RunStatus.CANCELLED, findStageByName(settledBranch, "If Develop").getStatus());
        assertEquals(RunStatus.CANCELLED, findStageByName(settledBranch, "Deploy Dev").getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledBranch, "Shell True").getStatus());
        assertEquals(RunStatus.CANCELLED, findStageByName(settledBranch, "Shell False").getStatus());

        // 2. Failure handling: failing Test skips normal Deploy but runs status == 'failure' handler
        Stage testFail = new Stage("Failing Test", Stage.StageType.TEST, "exit 1");
        Stage normalGate = new Stage("On Success", Stage.StageType.CONDITION, "");
        normalGate.setCondition("status == 'success'");
        normalGate.setDependsOn(List.of(testFail.getId()));
        Stage skippedDeploy = new Stage("Skipped Deploy", Stage.StageType.DEPLOY, "echo nope");
        skippedDeploy.setDependsOn(List.of(normalGate.getId()));

        Stage failureGate = new Stage("On Failure", Stage.StageType.CONDITION, "");
        failureGate.setCondition("status == 'failure'");
        failureGate.setDependsOn(List.of(testFail.getId()));
        Stage notifyFailure = new Stage("Notify", Stage.StageType.CUSTOM, "echo notify-failed");
        notifyFailure.setDependsOn(List.of(failureGate.getId()));

        Pipeline failPipeline = new Pipeline();
        failPipeline.setName("cond-failure-handler-test");
        failPipeline.setDefinitionType(DefinitionType.FREESTYLE);
        failPipeline.setStages(List.of(testFail, normalGate, skippedDeploy, failureGate, notifyFailure));
        Pipeline savedFail = pipelineService.create(failPipeline, "admin");

        Run failRun = runService.trigger(savedFail.getId(), "admin");
        Run settledFail = waitForTerminalRun(failRun.getId(), 10_000);
        assertEquals(RunStatus.FAILED, settledFail.getStatus());
        assertEquals(RunStatus.FAILED, findStageByName(settledFail, "Failing Test").getStatus());
        assertEquals(RunStatus.CANCELLED, findStageByName(settledFail, "On Success").getStatus());
        assertEquals(RunStatus.CANCELLED, findStageByName(settledFail, "Skipped Deploy").getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledFail, "On Failure").getStatus());
        assertEquals(RunStatus.PASSED, findStageByName(settledFail, "Notify").getStatus());
    }

    private static StageResult findStageByName(Run run, String name) {
        return run.getStageResults().stream()
                .filter(s -> s.getStageName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Missing stage: " + name));
    }

    private Run waitForTerminalRun(String runId, long timeoutMs) throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            Run current = runService.findById(runId).orElseThrow();
            boolean terminal = current.getStatus() == RunStatus.PASSED
                    || current.getStatus() == RunStatus.FAILED
                    || current.getStatus() == RunStatus.CANCELLED;
            if (terminal && !runExecutor.isRunActive(runId)) {
                return current;
            }
            Thread.sleep(50);
        }
        return runService.findById(runId).orElseThrow();
    }
}
