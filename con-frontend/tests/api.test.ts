import test from "node:test";
import assert from "node:assert/strict";
import {
  apiFetch,
  setAccessToken,
  getAccessToken,
  clearAccessToken,
} from "../src/lib/api.ts";

test("apiFetch keeps access token on transient network failure", async () => {
  const originalFetch = globalThis.fetch;
  setAccessToken("active-token-123");

  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };

  try {
    await assert.rejects(
      () => apiFetch("/api/pipelines"),
      /Backend not connected/
    );
    assert.equal(getAccessToken(), "active-token-123");
  } finally {
    globalThis.fetch = originalFetch;
    clearAccessToken();
  }
});

test("apiFetch deduplicates concurrent 401 refresh calls", async () => {
  const originalFetch = globalThis.fetch;
  setAccessToken("expired-token");

  let refreshCalls = 0;
  let pipelineCalls = 0;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === "/api/auth/refresh") {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({ accessToken: "fresh-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    pipelineCalls++;
    const status = pipelineCalls <= 2 ? 401 : 200;
    return new Response(JSON.stringify({ ok: status === 200 }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const [r1, r2] = await Promise.all([
      apiFetch<{ ok: boolean }>("/api/pipelines"),
      apiFetch<{ ok: boolean }>("/api/runs"),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(refreshCalls, 1);
    assert.equal(getAccessToken(), "fresh-token");
  } finally {
    globalThis.fetch = originalFetch;
    clearAccessToken();
  }
});

test("apiFetch serializes falsy bodies and handles 204 responses", async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody: unknown;

  globalThis.fetch = async (_input, init) => {
    capturedBody = init?.body;
    return new Response(null, { status: 204 });
  };

  try {
    const result = await apiFetch<void>("/api/test", { method: "POST", body: false });
    assert.equal(capturedBody, "false");
    assert.equal(result, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
