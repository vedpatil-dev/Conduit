package com.conduit.agent;

import com.conduit.credential.Credential;
import com.conduit.credential.CredentialService;
import com.conduit.pipeline.Pipeline;
import com.conduit.pipeline.PipelineService;
import com.conduit.pipeline.PipelineStatus;
import com.conduit.run.Run;
import com.conduit.run.RunExecutor;
import com.conduit.run.RunStatus;
import com.conduit.run.SseEmitterService;
import com.conduit.run.StageResult;
import com.conduit.storage.SqliteStorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Remote build agent registry, constant-time token verification, job matching, and runtime status tracking.
 */
@Service
public class AgentService {

    private static final Logger log = LoggerFactory.getLogger(AgentService.class);
    private static final String AGENTS_PATH = "agents";
    private static final String RUNS_PATH = "runs";
    private static final String TOKEN_PREFIX = "cnd_agt_";
    private static final Duration ONLINE_THRESHOLD = Duration.ofSeconds(35);
    private static final Duration STALE_RUN_TIMEOUT = Duration.ofSeconds(90);

    private final SqliteStorageService storageService;
    private final PipelineService pipelineService;
    private final CredentialService credentialService;
    private final SseEmitterService sseEmitterService;
    private final SecureRandom secureRandom = new SecureRandom();

    public AgentService(
            SqliteStorageService storageService,
            PipelineService pipelineService,
            CredentialService credentialService,
            SseEmitterService sseEmitterService
    ) {
        this.storageService = storageService;
        this.pipelineService = pipelineService;
        this.credentialService = credentialService;
        this.sseEmitterService = sseEmitterService;
    }

    /**
     * List all registered agents mapped to safe public summaries without token hashes.
     */
    public List<AgentSummary> list() {
        List<Agent> agents = storageService.readList(AGENTS_PATH, Agent.class);
        List<Run> runs = storageService.readList(RUNS_PATH, Run.class);
        Map<String, Run> runsById = new HashMap<>();
        for (Run run : runs) {
            runsById.put(run.getId(), run);
        }

        Instant now = Instant.now();
        return agents.stream()
                .map(agent -> toSummary(agent, runsById, now))
                .sorted(Comparator.comparing(AgentSummary::createdAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
    }

    /**
     * Register a new remote build agent and return its one-time plaintext token alongside the safe summary.
     */
    public RegisterAgentResult register(String name, List<String> labels, String createdBy) {
        // Validate unique agent name and normalize labels while storing only a SHA-256 digest of the generated token.
        // Shows the plaintext credential once at creation time without persisting raw secrets in SQLite.
        if (name == null || name.isBlank()) {
            throw new AgentException("Agent name is required");
        }
        String trimmedName = name.trim();
        List<String> normalizedLabels;
        try {
            normalizedLabels = PipelineService.normalizeAgentLabels(labels);
        } catch (PipelineService.PipelineException e) {
            throw new AgentException(e.getMessage());
        }

        String rawToken = generateRawToken();
        String tokenHash = sha256Hex(rawToken);
        final Agent[] created = new Agent[1];
        final AgentException[] error = new AgentException[1];

        storageService.updateList(AGENTS_PATH, Agent.class, agents -> {
            boolean duplicate = agents.stream()
                    .anyMatch(a -> a.getName() != null && a.getName().equalsIgnoreCase(trimmedName));
            if (duplicate) {
                error[0] = new AgentException("Agent '" + trimmedName + "' already exists");
                return agents;
            }
            Agent agent = new Agent(trimmedName, tokenHash, normalizedLabels, createdBy);
            agents.add(agent);
            created[0] = agent;
            return agents;
        });

        if (error[0] != null) {
            throw error[0];
        }
        log.info("Registered remote build agent '{}' (id: {})", trimmedName, created[0].getId());
        return new RegisterAgentResult(toSummary(created[0], Collections.emptyMap(), Instant.now()), rawToken);
    }

    /**
     * Delete a registered agent by ID.
     */
    public void delete(String id) {
        final AgentException[] error = new AgentException[1];
        storageService.updateList(AGENTS_PATH, Agent.class, agents -> {
            boolean removed = agents.removeIf(a -> a.getId().equals(id));
            if (!removed) {
                error[0] = new AgentException("Agent not found");
            }
            return agents;
        });
        if (error[0] != null) {
            throw error[0];
        }
        log.info("Deleted remote build agent (id: {})", id);
    }

    /**
     * Authenticate an incoming runtime request via SHA-256 digest and constant-time equality.
     */
    public Optional<Agent> authenticateByToken(String rawToken) {
        // Compute SHA-256 of the presented X-Conduit-Agent-Token header and verify with MessageDigest.isEqual.
        // Prevents timing side-channels across agent lookups while checking all entries consistently.
        if (rawToken == null || rawToken.isBlank()) {
            return Optional.empty();
        }
        byte[] presentedHash = sha256Bytes(rawToken.trim());
        List<Agent> agents = storageService.readList(AGENTS_PATH, Agent.class);
        Agent matched = null;
        for (Agent candidate : agents) {
            if (candidate.getTokenHash() == null) {
                continue;
            }
            byte[] storedHash = candidate.getTokenHash().getBytes(StandardCharsets.UTF_8);
            byte[] hexPresented = toHex(presentedHash).getBytes(StandardCharsets.UTF_8);
            if (MessageDigest.isEqual(storedHash, hexPresented)) {
                matched = candidate;
            }
        }
        return Optional.ofNullable(matched);
    }

    /**
     * Record an agent heartbeat with its OS, CPU architecture, Docker capability, and self-reported labels.
     */
    public AgentSummary heartbeat(String agentId, HeartbeatRequest request) {
        // Refresh lastSeenAt and host capability metadata atomically so UI status and label routing stay accurate.
        // Preserves administrator-configured labels while normalizing optional agent-reported runtime metadata.
        final Agent[] updated = new Agent[1];
        Instant now = Instant.now();

        storageService.updateList(AGENTS_PATH, Agent.class, agents -> {
            agents.stream()
                    .filter(a -> a.getId().equals(agentId))
                    .findFirst()
                    .ifPresent(agent -> {
                        agent.setLastSeenAt(now);
                        if (request != null) {
                            if (request.os() != null && !request.os().isBlank()) {
                                agent.setOs(request.os().trim().toLowerCase(Locale.ROOT));
                            }
                            if (request.arch() != null && !request.arch().isBlank()) {
                                agent.setArch(request.arch().trim().toLowerCase(Locale.ROOT));
                            }
                            if (request.hostname() != null && !request.hostname().isBlank()) {
                                agent.setHostname(request.hostname().trim());
                            }
                            if (request.version() != null && !request.version().isBlank()) {
                                agent.setVersion(request.version().trim());
                            }
                            agent.setDockerAvailable(request.dockerAvailable());
                            if (request.labels() != null && !request.labels().isEmpty() && (agent.getLabels() == null || agent.getLabels().isEmpty())) {
                                try {
                                    agent.setLabels(PipelineService.normalizeAgentLabels(request.labels()));
                                } catch (PipelineService.PipelineException ignored) {
                                }
                            }
                        }
                        updated[0] = agent;
                    });
            return agents;
        });

        if (updated[0] == null) {
            throw new AgentException("Agent not found");
        }
        return toSummary(updated[0], Collections.emptyMap(), now);
    }

    /**
     * Atomically claim the oldest queued AGENT run matching this agent's ID and capability labels.
     */
    public synchronized Optional<AgentJobPayload> pollAndClaimJob(Agent callerAgent) {
        // Refresh the latest agent record and ensure no non-terminal run is currently active before claiming a new job.
        // Clears stale currentRunId pointers if the previous run has already transitioned to a terminal or cancelled state.
        heartbeat(callerAgent.getId(), null);

        List<Agent> currentAgents = storageService.readList(AGENTS_PATH, Agent.class);
        Agent freshAgent = currentAgents.stream()
                .filter(a -> a.getId().equals(callerAgent.getId()))
                .findFirst()
                .orElse(null);
        if (freshAgent == null) {
            return Optional.empty();
        }

        if (freshAgent.getCurrentRunId() != null && !freshAgent.getCurrentRunId().isBlank()) {
            boolean stillRunning = storageService.readList(RUNS_PATH, Run.class).stream()
                    .anyMatch(r -> r.getId().equals(freshAgent.getCurrentRunId()) && r.getStatus() == RunStatus.RUNNING);
            if (stillRunning) {
                return Optional.empty();
            }
            clearAgentRun(freshAgent.getId(), freshAgent.getCurrentRunId());
            freshAgent.setCurrentRunId(null);
        }

        final Run[] claimedRun = new Run[1];
        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            runs.stream()
                    .filter(r -> r.getStatus() == RunStatus.QUEUED && "AGENT".equals(r.getExecutionMode()))
                    .filter(r -> matchesAgent(r, freshAgent))
                    .min(Comparator.comparing(Run::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                    .ifPresent(run -> {
                        run.setStatus(RunStatus.RUNNING);
                        run.setAgentId(freshAgent.getId());
                        run.setAgentName(freshAgent.getName());
                        run.setAgentOs(freshAgent.getOs());
                        run.setAgentArch(freshAgent.getArch());
                        claimedRun[0] = run;
                    });
            return runs;
        });

        if (claimedRun[0] == null) {
            return Optional.empty();
        }

        storageService.updateList(AGENTS_PATH, Agent.class, agents -> {
            agents.stream()
                    .filter(a -> a.getId().equals(freshAgent.getId()))
                    .findFirst()
                    .ifPresent(a -> a.setCurrentRunId(claimedRun[0].getId()));
            return agents;
        });

        sseEmitterService.broadcast(claimedRun[0].getId(), claimedRun[0]);

        Pipeline pipeline = pipelineService.findById(claimedRun[0].getPipelineId()).orElse(null);
        List<Credential> boundCredentials = loadBoundCredentials(pipeline);
        Credential gitCredential = loadOptionalCredential(resolveGitCredentialId(pipeline, claimedRun[0]));
        Credential dockerCredential = loadOptionalCredential(pipeline != null ? pipeline.getDockerCredentialId() : null);

        // Bundle only credentials bound to this claimed pipeline and precompute secret substrings for log masking.
        // Prevents agents from querying unrelated workspace credentials while authenticating Git and registries cleanly.
        List<Credential> allMaskCreds = new ArrayList<>(boundCredentials);
        if (gitCredential != null) allMaskCreds.add(gitCredential);
        if (dockerCredential != null) allMaskCreds.add(dockerCredential);
        List<String> secretsToMask = RunExecutor.extractSecrets(allMaskCreds);

        log.info("Agent '{}' claimed run '{}' for pipeline '{}'",
                freshAgent.getName(), claimedRun[0].getId(), claimedRun[0].getPipelineName());

        return Optional.of(new AgentJobPayload(
                claimedRun[0].getId(),
                claimedRun[0].getPipelineId(),
                claimedRun[0].getPipelineName(),
                claimedRun[0].getBranch(),
                claimedRun[0].getTrigger(),
                pipeline != null ? pipeline.getDockerRegistry() : null,
                claimedRun[0].getStageResults(),
                gitCredential,
                dockerCredential,
                boundCredentials,
                secretsToMask
        ));
    }

    /**
     * Merge incremental stage status and masked log lines reported by an assigned agent.
     */
    public StageUpdateResponse reportStageUpdate(Agent agent, String runId, StageUpdateRequest request) {
        if (request == null || request.stageId() == null || request.stageId().isBlank()) {
            throw new AgentException("stageId is required");
        }

        final Run[] updated = new Run[1];
        final AgentException[] error = new AgentException[1];
        List<String> secretsToMask = collectSecretsForRun(runId);

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            Run run = runs.stream().filter(r -> r.getId().equals(runId)).findFirst().orElse(null);
            if (run == null) {
                error[0] = new AgentException("Run not found");
                return runs;
            }
            if (!agent.getId().equals(run.getAgentId())) {
                error[0] = new AgentException("Run is not assigned to this agent");
                return runs;
            }

            if (run.getStatus() == RunStatus.RUNNING) {
                run.getStageResults().stream()
                        .filter(sr -> sr.getStageId().equals(request.stageId()))
                        .findFirst()
                        .ifPresent(sr -> {
                            if (request.status() != null && sr.getStatus() != RunStatus.CANCELLED) {
                                sr.setStatus(request.status());
                            }
                            if (request.startedAt() != null && sr.getStartedAt() == null) {
                                sr.setStartedAt(request.startedAt());
                            }
                            if (request.finishedAt() != null) {
                                sr.setFinishedAt(request.finishedAt());
                            }
                            if (request.logs() != null && !request.logs().isEmpty()) {
                                // Scrub every reported log line defensively server-side using RunExecutor's longest-first masker.
                                // Ensures no secret leaks into SQLite or SSE even if an external agent misses a substring.
                                List<String> maskedLogs = request.logs().stream()
                                        .map(line -> RunExecutor.maskSecrets(line, secretsToMask))
                                        .toList();
                                sr.setLogs(new ArrayList<>(maskedLogs));
                            }
                        });
            }
            updated[0] = run;
            return runs;
        });

        if (error[0] != null) {
            throw error[0];
        }

        sseEmitterService.broadcast(runId, updated[0]);
        return new StageUpdateResponse(updated[0].getStatus() == RunStatus.CANCELLED);
    }

    /**
     * Mark a claimed run finished on behalf of its assigned agent and release the agent for new work.
     */
    public Run completeJob(Agent agent, String runId, JobCompleteRequest request) {
        // Finalize run status, mark skipped queued stages on failure, clear agent busy state, and restore pipeline ACTIVE.
        // Preserves existing CANCELLED state if an operator aborted the run while the agent was finishing.
        final Run[] completed = new Run[1];
        final AgentException[] error = new AgentException[1];
        RunStatus targetStatus = request != null && request.status() != null ? request.status() : RunStatus.PASSED;
        if (targetStatus != RunStatus.PASSED && targetStatus != RunStatus.FAILED && targetStatus != RunStatus.CANCELLED) {
            targetStatus = RunStatus.FAILED;
        }
        final RunStatus finalStatus = targetStatus;

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            Run run = runs.stream().filter(r -> r.getId().equals(runId)).findFirst().orElse(null);
            if (run == null) {
                error[0] = new AgentException("Run not found");
                return runs;
            }
            if (!agent.getId().equals(run.getAgentId())) {
                error[0] = new AgentException("Run is not assigned to this agent");
                return runs;
            }

            if (run.getStatus() != RunStatus.CANCELLED) {
                run.setStatus(finalStatus);
            }
            if (run.getFinishedAt() == null) {
                run.setFinishedAt(Instant.now());
            }
            if (run.getStartedAt() != null && run.getFinishedAt() != null) {
                run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
            }

            if (finalStatus != RunStatus.PASSED) {
                for (StageResult sr : run.getStageResults()) {
                    if (sr.getStatus() == RunStatus.QUEUED) {
                        sr.setStatus(RunStatus.CANCELLED);
                        sr.getLogs().add("[SKIPPED] Previous stage did not pass");
                    } else if (sr.getStatus() == RunStatus.RUNNING) {
                        sr.setStatus(finalStatus);
                        sr.setFinishedAt(Instant.now());
                    }
                }
            }
            completed[0] = run;
            return runs;
        });

        if (error[0] != null) {
            throw error[0];
        }

        clearAgentRun(agent.getId(), runId);
        try {
            pipelineService.updateStatus(completed[0].getPipelineId(), PipelineStatus.ACTIVE);
        } catch (Exception e) {
            log.warn("Failed to restore pipeline '{}' status after agent completion: {}",
                    completed[0].getPipelineId(), e.getMessage());
        }
        sseEmitterService.broadcast(runId, completed[0]);
        log.info("Agent '{}' completed run '{}' with status {}", agent.getName(), runId, completed[0].getStatus());
        return completed[0];
    }

    /**
     * Fail active remote-agent runs whose assigned agent has stopped sending heartbeats or was deleted.
     */
    @Scheduled(fixedDelay = 15_000)
    public void reapStaleAgentRuns() {
        // Detect disconnected agents exceeding STALE_RUN_TIMEOUT and fail their active runs cleanly.
        // Restores pipeline status to ACTIVE and notifies live SSE log viewers of the timeout.
        List<Agent> agents = storageService.readList(AGENTS_PATH, Agent.class);
        Map<String, Agent> agentsById = new HashMap<>();
        for (Agent a : agents) {
            agentsById.put(a.getId(), a);
        }

        Instant cutoff = Instant.now().minus(STALE_RUN_TIMEOUT);
        List<Run> reaped = new ArrayList<>();

        storageService.updateList(RUNS_PATH, Run.class, runs -> {
            for (Run run : runs) {
                if (run.getStatus() != RunStatus.RUNNING || !"AGENT".equals(run.getExecutionMode())) {
                    continue;
                }
                Agent assigned = run.getAgentId() != null ? agentsById.get(run.getAgentId()) : null;
                boolean timedOut = assigned == null
                        || assigned.getLastSeenAt() == null
                        || assigned.getLastSeenAt().isBefore(cutoff);
                if (!timedOut) {
                    continue;
                }

                run.setStatus(RunStatus.FAILED);
                run.setFinishedAt(Instant.now());
                if (run.getStartedAt() != null) {
                    run.setDurationMs(run.getFinishedAt().toEpochMilli() - run.getStartedAt().toEpochMilli());
                }
                for (StageResult sr : run.getStageResults()) {
                    if (sr.getStatus() == RunStatus.RUNNING) {
                        sr.setStatus(RunStatus.FAILED);
                        sr.setFinishedAt(Instant.now());
                        sr.getLogs().add("[ERROR] Agent disconnected during execution");
                    } else if (sr.getStatus() == RunStatus.QUEUED) {
                        sr.setStatus(RunStatus.CANCELLED);
                        sr.getLogs().add("[SKIPPED] Assigned agent disconnected");
                    }
                }
                reaped.add(run);
            }
            return runs;
        });

        for (Run run : reaped) {
            if (run.getAgentId() != null) {
                clearAgentRun(run.getAgentId(), run.getId());
            }
            try {
                pipelineService.updateStatus(run.getPipelineId(), PipelineStatus.ACTIVE);
            } catch (Exception e) {
                log.warn("Failed to restore pipeline '{}' after stale agent reap: {}",
                        run.getPipelineId(), e.getMessage());
            }
            sseEmitterService.broadcast(run.getId(), run);
            log.warn("Marked run '{}' FAILED because assigned agent '{}' timed out",
                    run.getId(), run.getAgentName());
        }
    }

    static boolean matchesAgent(Run run, Agent agent) {
        if (run.getTargetAgentId() != null && !run.getTargetAgentId().isBlank()) {
            return run.getTargetAgentId().trim().equals(agent.getId());
        }
        List<String> required = run.getTargetAgentLabels();
        if (required == null || required.isEmpty()) {
            return true;
        }

        // Match required labels against explicit agent labels plus normalized OS, arch, and docker capability tags.
        // Lets pipelines target constraints like ["linux", "arm64"] or ["docker"] even without extra custom tags.
        Set<String> effective = new HashSet<>();
        if (agent.getLabels() != null) {
            for (String label : agent.getLabels()) {
                if (label != null && !label.isBlank()) {
                    effective.add(label.trim().toLowerCase(Locale.ROOT));
                }
            }
        }
        if (agent.getOs() != null && !agent.getOs().isBlank()) {
            effective.add(agent.getOs().trim().toLowerCase(Locale.ROOT));
        }
        if (agent.getArch() != null && !agent.getArch().isBlank()) {
            effective.add(agent.getArch().trim().toLowerCase(Locale.ROOT));
        }
        if (agent.isDockerAvailable()) {
            effective.add("docker");
        }

        for (String req : required) {
            if (req != null && !req.isBlank() && !effective.contains(req.trim().toLowerCase(Locale.ROOT))) {
                return false;
            }
        }
        return true;
    }

    private void clearAgentRun(String agentId, String runId) {
        storageService.updateList(AGENTS_PATH, Agent.class, agents -> {
            agents.stream()
                    .filter(a -> a.getId().equals(agentId) && Objects.equals(runId, a.getCurrentRunId()))
                    .findFirst()
                    .ifPresent(a -> a.setCurrentRunId(null));
            return agents;
        });
    }

    private AgentSummary toSummary(Agent agent, Map<String, Run> runsById, Instant now) {
        boolean isOnline = agent.getLastSeenAt() != null
                && !agent.getLastSeenAt().isBefore(now.minus(ONLINE_THRESHOLD));
        Run activeRun = agent.getCurrentRunId() != null ? runsById.get(agent.getCurrentRunId()) : null;
        boolean busy = isOnline && activeRun != null && activeRun.getStatus() == RunStatus.RUNNING;
        String status = busy ? "BUSY" : (isOnline ? "ONLINE" : "OFFLINE");

        return new AgentSummary(
                agent.getId(),
                agent.getName(),
                agent.getLabels() != null ? agent.getLabels() : Collections.emptyList(),
                agent.getOs(),
                agent.getArch(),
                agent.getHostname(),
                agent.isDockerAvailable(),
                agent.getVersion(),
                status,
                agent.getLastSeenAt(),
                busy ? agent.getCurrentRunId() : null,
                agent.getCreatedBy(),
                agent.getCreatedAt()
        );
    }

    private List<String> collectSecretsForRun(String runId) {
        Run run = storageService.readList(RUNS_PATH, Run.class).stream()
                .filter(r -> r.getId().equals(runId))
                .findFirst()
                .orElse(null);
        if (run == null) {
            return Collections.emptyList();
        }
        Pipeline pipeline = pipelineService.findById(run.getPipelineId()).orElse(null);
        List<Credential> creds = new ArrayList<>(loadBoundCredentials(pipeline));
        Credential gitCred = loadOptionalCredential(resolveGitCredentialId(pipeline, run));
        Credential dockerCred = loadOptionalCredential(pipeline != null ? pipeline.getDockerCredentialId() : null);
        if (gitCred != null) creds.add(gitCred);
        if (dockerCred != null) creds.add(dockerCred);
        return RunExecutor.extractSecrets(creds);
    }

    private String resolveGitCredentialId(Pipeline pipeline, Run run) {
        if (pipeline != null && pipeline.getGitCredentialId() != null && !pipeline.getGitCredentialId().isBlank()) {
            return pipeline.getGitCredentialId();
        }
        if (run != null && run.getStageResults() != null) {
            for (StageResult sr : run.getStageResults()) {
                if (sr.getAction() == StageResult.StepAction.GIT_CHECKOUT && sr.getGitCredentialId() != null) {
                    return sr.getGitCredentialId();
                }
            }
        }
        return null;
    }

    private List<Credential> loadBoundCredentials(Pipeline pipeline) {
        if (pipeline == null || pipeline.getCredentialIds() == null) {
            return Collections.emptyList();
        }
        List<Credential> creds = new ArrayList<>();
        for (String credId : pipeline.getCredentialIds()) {
            credentialService.findById(credId).ifPresent(creds::add);
        }
        return creds;
    }

    private Credential loadOptionalCredential(String credentialId) {
        if (credentialId == null || credentialId.isBlank()) {
            return null;
        }
        return credentialService.findById(credentialId).orElse(null);
    }

    private String generateRawToken() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        return TOKEN_PREFIX + toHex(bytes);
    }

    private static String sha256Hex(String input) {
        return toHex(sha256Bytes(input));
    }

    private static byte[] sha256Bytes(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return md.digest(input.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >> 4) & 0xf, 16));
            sb.append(Character.forDigit(b & 0xf, 16));
        }
        return sb.toString();
    }

    // --- DTOs ---

    public record AgentSummary(
            String id,
            String name,
            List<String> labels,
            String os,
            String arch,
            String hostname,
            boolean dockerAvailable,
            String version,
            String status,
            Instant lastSeenAt,
            String currentRunId,
            String createdBy,
            Instant createdAt
    ) {}

    public record RegisterAgentResult(AgentSummary agent, String token) {}

    public record HeartbeatRequest(
            String os,
            String arch,
            String hostname,
            boolean dockerAvailable,
            String version,
            List<String> labels
    ) {}

    public record AgentJobPayload(
            String runId,
            String pipelineId,
            String pipelineName,
            String branch,
            String trigger,
            String dockerRegistry,
            List<StageResult> stages,
            Credential gitCredential,
            Credential dockerCredential,
            List<Credential> boundCredentials,
            List<String> secretsToMask
    ) {}

    public record StageUpdateRequest(
            String stageId,
            RunStatus status,
            Instant startedAt,
            Instant finishedAt,
            List<String> logs
    ) {}

    public record StageUpdateResponse(boolean cancelled) {}

    public record JobCompleteRequest(RunStatus status, String message) {}

    public static class AgentException extends RuntimeException {
        public AgentException(String message) {
            super(message);
        }
    }
}
