package com.conduit.run;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;
import java.util.Map;

/**
 * Run endpoints — trigger, list, detail, cancel, and SSE stream tickets.
 */
@RestController
@RequestMapping("/api")
public class RunController {

    private final RunService runService;
    private final SseEmitterService sseEmitterService;

    public RunController(RunService runService, SseEmitterService sseEmitterService) {
        this.runService = runService;
        this.sseEmitterService = sseEmitterService;
    }

    /**
     * POST /api/runs/{id}/stream-ticket — issue a short-lived, single-use ticket for SSE authentication.
     */
    @PostMapping("/runs/{id}/stream-ticket")
    public ResponseEntity<?> createStreamTicket(@PathVariable String id, Authentication auth) {
        // Issue a short-lived single-use SSE ticket via authenticated POST so EventSource never sends bearer JWTs in query strings.
        // Scopes the resulting stream connection to the specific run ID and authenticated user.
        String userId = (String) auth.getPrincipal();
        String username = auth.getDetails() != null ? auth.getDetails().toString() : userId;
        String role = auth.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .filter(a -> a.startsWith("ROLE_"))
                .map(a -> a.substring("ROLE_".length()))
                .findFirst()
                .orElse("VIEWER");
        String ticket = sseEmitterService.issueTicket(id, userId, username, role);
        return ResponseEntity.ok(Map.of("ticket", ticket));
    }

    /**
     * GET /api/runs/{id}/stream — SSE stream for a run.
     */
    @GetMapping(value = "/runs/{id}/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream(@PathVariable String id) {
        return sseEmitterService.register(id);
    }

    /**
     * POST /api/pipelines/{pipelineId}/trigger — trigger a new run.
     */
    // Restrict pipeline execution and cancellation to ADMIN, MANAGER, and DEVELOPER so VIEWER accounts remain strictly read-only.
    // Prevents unauthorized users from triggering shell commands or aborting active builds.
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'DEVELOPER')")
    @PostMapping("/pipelines/{pipelineId}/trigger")
    public ResponseEntity<?> trigger(@PathVariable String pipelineId, Authentication auth) {
        String userId = (String) auth.getPrincipal();
        try {
            Run run = runService.trigger(pipelineId, userId);
            return ResponseEntity.ok(run);
        } catch (RunService.RunException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * GET /api/runs — list runs, optionally filtered by pipelineId.
     */
    @GetMapping("/runs")
    public ResponseEntity<?> list(@RequestParam(required = false) String pipelineId) {
        List<Run> runs = runService.list(pipelineId);
        return ResponseEntity.ok(runs);
    }

    /**
     * GET /api/runs/{id} — get run detail.
     */
    @GetMapping("/runs/{id}")
    public ResponseEntity<?> getById(@PathVariable String id) {
        return runService.findById(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    /**
     * POST /api/runs/{id}/cancel — cancel a run.
     */
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'DEVELOPER')")
    @PostMapping("/runs/{id}/cancel")
    public ResponseEntity<?> cancel(@PathVariable String id) {
        try {
            Run run = runService.cancel(id);
            return ResponseEntity.ok(run);
        } catch (RunService.RunException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }
}
