import test from "node:test";
import assert from "node:assert/strict";
import {
  getReconnectDelayMs,
  nextSseState,
  shouldStreamRun,
} from "../src/lib/sse-reconnect.ts";

test("shouldStreamRun streams only queued, running, or pending-load states", () => {
  assert.equal(shouldStreamRun(undefined), true);
  assert.equal(shouldStreamRun("QUEUED"), true);
  assert.equal(shouldStreamRun("RUNNING"), true);
  assert.equal(shouldStreamRun("PASSED"), false);
  assert.equal(shouldStreamRun("FAILED"), false);
  assert.equal(shouldStreamRun("CANCELLED"), false);
});

test("getReconnectDelayMs applies bounded exponential backoff", () => {
  assert.equal(getReconnectDelayMs(0), 1500);
  assert.equal(getReconnectDelayMs(1), 3000);
  assert.equal(getReconnectDelayMs(2), 6000);
  assert.equal(getReconnectDelayMs(3), 10000);
  assert.equal(getReconnectDelayMs(10), 10000);
});

test("nextSseState transitions cleanly across connect, error, reconnect, and complete", () => {
  let state = nextSseState("idle", "start");
  assert.equal(state, "connecting");

  state = nextSseState(state, "open");
  assert.equal(state, "connected");

  state = nextSseState(state, "error");
  assert.equal(state, "reconnecting");

  state = nextSseState(state, "start");
  assert.equal(state, "reconnecting");

  state = nextSseState(state, "open");
  assert.equal(state, "connected");

  state = nextSseState(state, "complete");
  assert.equal(state, "completed");

  assert.equal(nextSseState(state, "close"), "completed");
});
