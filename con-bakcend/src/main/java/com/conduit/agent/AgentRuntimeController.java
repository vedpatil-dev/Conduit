package com.conduit.agent;

import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;

/**
 * Token-authenticated runtime API consumed exclusively by outbound Conduit build agents.
 */
@RestController
@RequestMapping("/api/agent-runtime")
public class AgentRuntimeController {

    private static final String AGENT_TOKEN_HEADER = "X-Conduit-Agent-Token";

    private final AgentService agentService;

    public AgentRuntimeController(AgentService agentService) {
        this.agentService = agentService;
    }

    @GetMapping("/agent.mjs")
    public ResponseEntity<Resource> downloadAgentScript() {
        return serveClasspathAsset("agent/agent.mjs", MediaType.parseMediaType("text/javascript; charset=utf-8"));
    }

    @GetMapping("/install.sh")
    public ResponseEntity<Resource> downloadInstallSh() {
        return serveClasspathAsset("agent/install.sh", new MediaType("text", "x-shellscript", StandardCharsets.UTF_8));
    }

    @GetMapping("/install.ps1")
    public ResponseEntity<Resource> downloadInstallPs1() {
        return serveClasspathAsset("agent/install.ps1", new MediaType("text", "plain", StandardCharsets.UTF_8));
    }

    // Serve bundled agent runtime and OS installer scripts directly from app.jar without extra file-server setup.
    // Returns 404 cleanly if any expected classpath asset is absent.
    private static ResponseEntity<Resource> serveClasspathAsset(String resourcePath, MediaType mediaType) {
        Resource resource = new ClassPathResource(resourcePath);
        if (!resource.exists()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok()
                .contentType(mediaType)
                .body(resource);
    }

    @PostMapping("/heartbeat")
    public ResponseEntity<?> heartbeat(
            @RequestHeader(value = AGENT_TOKEN_HEADER, required = false) String token,
            @RequestBody(required = false) AgentService.HeartbeatRequest body
    ) {
        Optional<Agent> agentOpt = agentService.authenticateByToken(token);
        if (agentOpt.isEmpty()) {
            return unauthorized();
        }
        return ResponseEntity.ok(agentService.heartbeat(agentOpt.get().getId(), body));
    }

    @PostMapping("/poll")
    public ResponseEntity<?> poll(
            @RequestHeader(value = AGENT_TOKEN_HEADER, required = false) String token
    ) {
        Optional<Agent> agentOpt = agentService.authenticateByToken(token);
        if (agentOpt.isEmpty()) {
            return unauthorized();
        }
        return agentService.pollAndClaimJob(agentOpt.get())
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @PostMapping("/jobs/{runId}/stage")
    public ResponseEntity<?> reportStage(
            @RequestHeader(value = AGENT_TOKEN_HEADER, required = false) String token,
            @PathVariable String runId,
            @RequestBody AgentService.StageUpdateRequest body
    ) {
        Optional<Agent> agentOpt = agentService.authenticateByToken(token);
        if (agentOpt.isEmpty()) {
            return unauthorized();
        }
        try {
            return ResponseEntity.ok(agentService.reportStageUpdate(agentOpt.get(), runId, body));
        } catch (AgentService.AgentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/jobs/{runId}/complete")
    public ResponseEntity<?> completeJob(
            @RequestHeader(value = AGENT_TOKEN_HEADER, required = false) String token,
            @PathVariable String runId,
            @RequestBody(required = false) AgentService.JobCompleteRequest body
    ) {
        Optional<Agent> agentOpt = agentService.authenticateByToken(token);
        if (agentOpt.isEmpty()) {
            return unauthorized();
        }
        try {
            return ResponseEntity.ok(agentService.completeJob(agentOpt.get(), runId, body));
        } catch (AgentService.AgentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    // Reject missing or unknown X-Conduit-Agent-Token headers uniformly with HTTP 401 JSON.
    // Keeps agent runtime endpoints fail-closed while bypassing user JWT cookie/bearer filters.
    private static ResponseEntity<Map<String, String>> unauthorized() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of("error", "Valid X-Conduit-Agent-Token is required"));
    }
}
