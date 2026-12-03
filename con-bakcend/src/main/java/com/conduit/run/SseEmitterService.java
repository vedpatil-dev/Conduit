package com.conduit.run;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Service to manage active client SSE connections, short-lived stream tickets, and push real-time updates.
 */
@Service
public class SseEmitterService {

    private static final Logger log = LoggerFactory.getLogger(SseEmitterService.class);
    private static final long TICKET_TTL_SECONDS = 30;

    // Maps runId -> List of active SseEmitters
    private final Map<String, List<SseEmitter>> emitters = new ConcurrentHashMap<>();
    private final Map<String, StreamTicket> tickets = new ConcurrentHashMap<>();

    public record StreamTicket(String runId, String userId, String username, String role, Instant expiresAt) {}

    /**
     * Issue a short-lived, single-use SSE ticket bound to a specific run and user.
     */
    public String issueTicket(String runId, String userId, String username, String role) {
        // Replace raw JWT query parameters on EventSource URLs with 30-second single-use tickets scoped to one runId.
        // Even if a stream URL appears in browser history or logs, the ticket is already consumed and cannot access other endpoints.
        pruneExpiredTickets();
        String token = UUID.randomUUID().toString();
        tickets.put(token, new StreamTicket(runId, userId, username, role, Instant.now().plusSeconds(TICKET_TTL_SECONDS)));
        return token;
    }

    /**
     * Consume and validate a single-use SSE ticket for the target runId.
     */
    public Optional<StreamTicket> consumeTicket(String token, String runId) {
        // Remove the ticket atomically on first lookup so concurrent or replayed EventSource connections cannot reuse it.
        // Only unexpired tickets matching the exact requested runId authenticate the SSE stream.
        if (token == null || token.isBlank() || runId == null || runId.isBlank()) {
            return Optional.empty();
        }
        StreamTicket ticket = tickets.remove(token);
        if (ticket == null || Instant.now().isAfter(ticket.expiresAt()) || !ticket.runId().equals(runId)) {
            return Optional.empty();
        }
        return Optional.of(ticket);
    }

    private void pruneExpiredTickets() {
        Instant now = Instant.now();
        tickets.entrySet().removeIf(entry -> now.isAfter(entry.getValue().expiresAt()));
    }

    /**
     * Registers a new client emitter for a specific run execution.
     */
    public SseEmitter register(String runId) {
        // High timeout value (3 hours) to prevent frequent dropouts during long builds
        SseEmitter emitter = new SseEmitter(10800000L);

        // Register atomically inside ConcurrentHashMap.compute so concurrent removals cannot delete a list holding a newly added emitter.
        // Eliminates lost SSE subscriptions when runs complete or clients disconnect right as another client connects.
        List<SseEmitter> runEmitters = emitters.compute(runId, (k, existing) -> {
            List<SseEmitter> list = existing != null ? existing : new CopyOnWriteArrayList<>();
            list.add(emitter);
            return list;
        });

        emitter.onCompletion(() -> remove(runId, emitter));
        emitter.onTimeout(() -> remove(runId, emitter));
        emitter.onError((e) -> remove(runId, emitter));

        // Send initial connection event
        try {
            emitter.send(SseEmitter.event()
                    .name("ping")
                    .data("connected"));
        } catch (IOException e) {
            remove(runId, emitter);
        }

        log.debug("Registered new SSE client for runId: {}, active count: {}", runId, runEmitters.size());
        return emitter;
    }

    /**
     * Broadcasts updated run details to all registered SSE connections for the run.
     */
    public void broadcast(String runId, Object data) {
        List<SseEmitter> runEmitters = emitters.get(runId);
        if (runEmitters == null || runEmitters.isEmpty()) {
            return;
        }

        log.debug("Broadcasting update for runId: {} to {} active SSE clients", runId, runEmitters.size());

        boolean terminal = data instanceof Run run && (
                run.getStatus() == RunStatus.PASSED
                        || run.getStatus() == RunStatus.FAILED
                        || run.getStatus() == RunStatus.CANCELLED
        );

        // Use a plain local ArrayList for failed emitters and complete connections once a run reaches a terminal state.
        // Completing terminal emitters releases server threads/sockets immediately instead of keeping them open until the 3-hour timeout.
        List<SseEmitter> failedEmitters = new ArrayList<>();
        for (SseEmitter emitter : runEmitters) {
            try {
                emitter.send(SseEmitter.event()
                        .name("message")
                        .data(data));
                if (terminal) {
                    emitter.complete();
                }
            } catch (Exception e) {
                failedEmitters.add(emitter);
            }
        }

        if (terminal) {
            emitters.remove(runId);
        } else if (!failedEmitters.isEmpty()) {
            emitters.computeIfPresent(runId, (k, list) -> {
                list.removeAll(failedEmitters);
                return list.isEmpty() ? null : list;
            });
        }
    }

    private void remove(String runId, SseEmitter emitter) {
        // Remove emitter and prune empty lists inside one computeIfPresent call to stay consistent with concurrent register() calls.
        // Prevents memory leaks from stale map entries while avoiding race conditions.
        emitters.computeIfPresent(runId, (k, runEmitters) -> {
            runEmitters.remove(emitter);
            log.debug("Removed SSE client for runId: {}, active count remaining: {}", runId, runEmitters.size());
            return runEmitters.isEmpty() ? null : runEmitters;
        });
    }
}
