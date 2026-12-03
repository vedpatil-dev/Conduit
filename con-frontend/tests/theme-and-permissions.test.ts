import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCENT_METADATA,
  ACCENT_THEMES,
  isValidAccent,
  isValidThemeMode,
} from "../src/lib/theme.ts";
import {
  canManageAgents,
  canManageCredentials,
  canManagePipelines,
  canManageTeam,
  canTriggerOrCancelRuns,
  canViewTeam,
  getVisibleNavItems,
} from "../src/lib/permissions.ts";

test("theme helpers validate all 6 accent themes and supported theme modes", () => {
  assert.equal(ACCENT_THEMES.length, 6);
  for (const accent of ACCENT_THEMES) {
    assert.equal(isValidAccent(accent), true);
    assert.ok(ACCENT_METADATA[accent].lightSwatch.startsWith("#"));
    assert.ok(ACCENT_METADATA[accent].darkSwatch.startsWith("#"));
  }
  assert.equal(isValidAccent("neon-pink"), false);
  assert.equal(isValidThemeMode("light"), true);
  assert.equal(isValidThemeMode("dark"), true);
  assert.equal(isValidThemeMode("system"), true);
  assert.equal(isValidThemeMode("sepia"), false);
});

test("role permission guards mirror backend RBAC policies across all five roles", () => {
  assert.equal(canManagePipelines("ADMIN"), true);
  assert.equal(canManagePipelines("MANAGER"), true);
  assert.equal(canManagePipelines("DEVELOPER"), false);
  assert.equal(canManagePipelines("VIEWER"), false);
  assert.equal(canManagePipelines("SERVICE_ACCOUNT"), false);

  assert.equal(canTriggerOrCancelRuns("ADMIN"), true);
  assert.equal(canTriggerOrCancelRuns("MANAGER"), true);
  assert.equal(canTriggerOrCancelRuns("DEVELOPER"), true);
  assert.equal(canTriggerOrCancelRuns("VIEWER"), false);
  assert.equal(canTriggerOrCancelRuns("SERVICE_ACCOUNT"), false);

  assert.equal(canManageCredentials("ADMIN"), true);
  assert.equal(canManageCredentials("MANAGER"), true);
  assert.equal(canManageCredentials("DEVELOPER"), false);

  assert.equal(canManageAgents("ADMIN"), true);
  assert.equal(canManageAgents("MANAGER"), true);
  assert.equal(canManageAgents("DEVELOPER"), false);
  assert.equal(canManageAgents("VIEWER"), false);

  assert.equal(canViewTeam("ADMIN"), true);
  assert.equal(canViewTeam("MANAGER"), true);
  assert.equal(canViewTeam("DEVELOPER"), false);

  assert.equal(canManageTeam("ADMIN"), true);
  assert.equal(canManageTeam("MANAGER"), false);
});

test("navigation visibility hides Team for non-admin/non-manager roles", () => {
  const adminNav = getVisibleNavItems("ADMIN").map((i) => i.id);
  const managerNav = getVisibleNavItems("MANAGER").map((i) => i.id);
  const devNav = getVisibleNavItems("DEVELOPER").map((i) => i.id);
  const viewerNav = getVisibleNavItems("VIEWER").map((i) => i.id);

  assert.equal(adminNav.includes("team"), true);
  assert.equal(managerNav.includes("team"), true);
  assert.equal(devNav.includes("team"), false);
  assert.equal(viewerNav.includes("team"), false);
  assert.equal(devNav.includes("executions"), true);
  assert.equal(devNav.includes("agents"), true);
  assert.equal(viewerNav.includes("settings"), true);
});
