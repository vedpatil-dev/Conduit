package com.conduit.agent;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * Authenticated management endpoints for registering, inspecting, and deleting remote build agents.
 */
@RestController
@RequestMapping("/api/agents")
public class AgentController {

    private final AgentService agentService;

    public AgentController(AgentService agentService) {
        this.agentService = agentService;
    }

    /**
     * GET /api/agents — list registered remote build agents and live online/busy/offline status.
     */
    @GetMapping
    public ResponseEntity<List<AgentService.AgentSummary>> list() {
        return ResponseEntity.ok(agentService.list());
    }

    /**
     * POST /api/agents — register a new agent and issue its one-time authentication token.
     */
    // Restrict agent registration and removal to ADMIN and MANAGER roles matching pipeline and credential policies.
    // Keeps token hashes private by returning only AgentSummary plus the one-time plaintext registration token.
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER')")
    @PostMapping
    public ResponseEntity<?> register(@RequestBody RegisterAgentRequest body, Authentication auth) {
        String createdBy = (String) auth.getPrincipal();
        try {
            AgentService.RegisterAgentResult result = agentService.register(
                    body != null ? body.name() : null,
                    body != null ? body.labels() : null,
                    createdBy
            );
            return ResponseEntity.ok(result);
        } catch (AgentService.AgentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * DELETE /api/agents/{id} — remove a registered agent.
     */
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER')")
    @DeleteMapping("/{id}")
    public ResponseEntity<?> delete(@PathVariable String id) {
        try {
            agentService.delete(id);
            return ResponseEntity.ok(Map.of("message", "Agent deleted"));
        } catch (AgentService.AgentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    public record RegisterAgentRequest(String name, List<String> labels) {}
}
