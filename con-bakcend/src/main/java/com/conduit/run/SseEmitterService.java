package com.conduit.run;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Service to manage active client SSE connections and push real-time updates.
 */
@Service
public class SseEmitterService {

    private static final Logger log = LoggerFactory.getLogger(SseEmitterService.class);

    // Maps runId -> List of active SseEmitters
    private final Map<String, List<SseEmitter>> emitters = new ConcurrentHashMap<>();

    /**
     * Registers a new client emitter for a specific run execution.
     */
    public SseEmitter register(String runId) {
        // High timeout value (3 hours) to prevent frequent dropouts during long builds
        SseEmitter emitter = new SseEmitter(10800000L);

        List<SseEmitter> runEmitters = emitters.computeIfAbsent(runId, k -> new CopyOnWriteArrayList<>());
        runEmitters.add(emitter);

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
        
        List<SseEmitter> failedEmitters = new CopyOnWriteArrayList<>();
        for (SseEmitter emitter : runEmitters) {
            try {
                emitter.send(SseEmitter.event()
                        .name("message")
                        .data(data));
            } catch (Exception e) {
                failedEmitters.add(emitter);
            }
        }

        if (!failedEmitters.isEmpty()) {
            runEmitters.removeAll(failedEmitters);
            if (runEmitters.isEmpty()) {
                emitters.remove(runId);
            }
        }
    }

    private void remove(String runId, SseEmitter emitter) {
        List<SseEmitter> runEmitters = emitters.get(runId);
        if (runEmitters != null) {
            runEmitters.remove(emitter);
            if (runEmitters.isEmpty()) {
                emitters.remove(runId);
            }
            log.debug("Removed SSE client for runId: {}, active count remaining: {}", runId, runEmitters.size());
        }
    }
}
