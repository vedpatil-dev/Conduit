import type { RunStatus } from "./runs.ts";

export type SseConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "completed";

export type SseTransitionEvent =
  | "start"
  | "open"
  | "error"
  | "complete"
  | "close";

const BASE_DELAY_MS = 1500;
const MAX_DELAY_MS = 10000;

/**
 * Determine whether a run status still requires an active SSE stream for live log and stage updates.
 * Stops reconnecting automatically once a run reaches PASSED, FAILED, or CANCELLED.
 */
export function shouldStreamRun(status?: RunStatus): boolean {
  return !status || status === "QUEUED" || status === "RUNNING";
}

/**
 * Compute bounded exponential backoff delay in milliseconds between SSE reconnection attempts.
 * Prevents hammering /stream-ticket when the backend is restarting or temporarily unreachable.
 */
export function getReconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(BASE_DELAY_MS * Math.pow(2, safeAttempt), MAX_DELAY_MS);
}

/**
 * Transition the SSE connection state machine deterministically across lifecycle events.
 * Extracted into a pure helper so connection badge behavior is easy to unit-test without EventSource mocks.
 */
export function nextSseState(
  current: SseConnectionState,
  event: SseTransitionEvent
): SseConnectionState {
  switch (event) {
    case "start":
      return current === "reconnecting" ? "reconnecting" : "connecting";
    case "open":
      return "connected";
    case "error":
      return current === "completed" ? "completed" : "reconnecting";
    case "complete":
      return "completed";
    case "close":
      return current === "completed" ? "completed" : "disconnected";
    default:
      return current;
  }
}
