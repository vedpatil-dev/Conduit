import test from "node:test";
import assert from "node:assert/strict";
import { checkPasswordRules, validatePassword } from "../src/lib/password-policy.ts";
import { computeDashboardMetrics } from "../src/lib/dashboard-stats.ts";
import type { Pipeline } from "../src/lib/pipelines.ts";
import type { Run } from "../src/lib/runs.ts";

test("password policy enforces length, uppercase, digit, and special character", () => {
  assert.throws(() => validatePassword("short"), /at least 8 characters/);
  assert.throws(() => validatePassword("lowercase1!"), /uppercase/);
  assert.throws(() => validatePassword("NoDigits!!"), /number/);
  assert.throws(() => validatePassword("NoSpecial123"), /special character/);

  assert.doesNotThrow(() => validatePassword("Strong@123"));
  assert.equal(checkPasswordRules("Strong@123").every((r) => r.met), true);
});

test("dashboard metrics compute 7-day comparison, zero-run pipeline rates, and calendar-day diff", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");
  const pipelines: Pipeline[] = [
    {
      id: "p1",
      name: "api",
      description: "",
      repoUrl: "",
      branch: "main",
      definitionType: "FREESTYLE",
      conduitFilePath: "ConduitFile",
      script: "",
      buildSteps: [],
      stages: [],
      trigger: "MANUAL",
      status: "ACTIVE",
      credentialIds: [],
      createdBy: "admin",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
    {
      id: "p2",
      name: "unrun",
      description: "",
      repoUrl: "",
      branch: "main",
      definitionType: "FREESTYLE",
      conduitFilePath: "ConduitFile",
      script: "",
      buildSteps: [],
      stages: [],
      trigger: "MANUAL",
      status: "ACTIVE",
      credentialIds: [],
      createdBy: "admin",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
  ];

  const runs: Run[] = [
    // Today: 1 passed
    {
      id: "r1",
      pipelineId: "p1",
      pipelineName: "api",
      branch: "main",
      trigger: "MANUAL",
      status: "PASSED",
      stageResults: [],
      startedAt: "2026-12-15T10:00:00.000Z",
      finishedAt: "2026-12-15T10:00:10.000Z",
      durationMs: 10000,
      triggeredBy: "admin",
    },
    // Yesterday: 1 failed
    {
      id: "r2",
      pipelineId: "p1",
      pipelineName: "api",
      branch: "main",
      trigger: "MANUAL",
      status: "FAILED",
      stageResults: [],
      startedAt: "2026-12-14T10:00:00.000Z",
      finishedAt: "2026-12-14T10:00:20.000Z",
      durationMs: 20000,
      triggeredBy: "admin",
    },
    // Prior 7-day window (10 days ago): 2 passed (100%)
    {
      id: "r3",
      pipelineId: "p1",
      pipelineName: "api",
      branch: "main",
      trigger: "MANUAL",
      status: "PASSED",
      stageResults: [],
      startedAt: "2026-12-05T10:00:00.000Z",
      finishedAt: "2026-12-05T10:00:30.000Z",
      durationMs: 30000,
      triggeredBy: "admin",
    },
  ];

  const metrics = computeDashboardMetrics(pipelines, runs, now);

  assert.equal(metrics.runsTodayCount, 1);
  assert.equal(metrics.runsDiff, 0);
  assert.equal(metrics.successRate, 67);
  // Last 7 days: 1 passed / 2 completed = 50%; prior 7 days: 1 passed / 1 completed = 100% => -50%
  assert.equal(metrics.successRateDiff, -50);
  assert.equal(metrics.avgDuration, 20000);
  assert.equal(metrics.pipelineStats[0].rate, 67);
  assert.equal(metrics.pipelineStats[1].rate, null);
});
