#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const AGENT_VERSION = "1.0.0";
const CONDUIT_URL = (process.env.CONDUIT_URL || "").replace(/\/+$/, "");
const AGENT_TOKEN = (process.env.CONDUIT_AGENT_TOKEN || "").trim();
const POLL_MS = Math.max(1000, Number.parseInt(process.env.CONDUIT_POLL_MS || "2500", 10) || 2500);
const WORK_DIR = path.resolve(
  process.env.CONDUIT_WORK_DIR || path.join(os.homedir(), ".conduit-agent", "workspaces")
);
const LABELS = (process.env.CONDUIT_AGENT_LABELS || "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

if (!CONDUIT_URL || !AGENT_TOKEN) {
  console.error("CONDUIT_URL and CONDUIT_AGENT_TOKEN environment variables are required.");
  process.exit(1);
}

// Map Node's platform and arch identifiers to normalized Go/Docker conventions used across Conduit labels.
// Keeps label matching consistent between Linux/macOS/Windows hosts and multi-arch Docker containers.
function normalizeOs(rawOs) {
  if (rawOs === "win32") return "windows";
  return rawOs.toLowerCase();
}

function normalizeArch(rawArch) {
  switch (rawArch) {
    case "x64":
      return "amd64";
    case "ia32":
      return "386";
    default:
      return rawArch.toLowerCase();
  }
}

function probeDocker() {
  try {
    const res = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 4000 });
    return res.status === 0;
  } catch {
    return false;
  }
}

const HOST_OS = normalizeOs(process.platform);
const HOST_ARCH = normalizeArch(process.arch);
const HOSTNAME = os.hostname();
const IS_WINDOWS = HOST_OS === "windows";

async function apiRequest(apiPath, method = "POST", body = undefined) {
  const headers = {
    "X-Conduit-Agent-Token": AGENT_TOKEN,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${CONDUIT_URL}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 204) {
    return { status: 204, data: null };
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return { status: response.status, data };
}

function maskSecrets(line, secrets) {
  if (!line || !secrets || secrets.length === 0) return line;
  let masked = line;
  for (const secret of secrets) {
    if (secret && masked.includes(secret)) {
      masked = masked.split(secret).join("[MASKED]");
    }
  }
  return masked;
}

function buildCredentialEnv(credentials) {
  const env = {};
  for (const cred of credentials || []) {
    if (!cred?.name) continue;
    const prefix = cred.name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    switch (cred.type) {
      case "USERNAME_PASSWORD":
        if (cred.username != null) env[`${prefix}_USR`] = cred.username;
        if (cred.password != null) env[`${prefix}_PSW`] = cred.password;
        break;
      case "SECRET_TEXT":
        if (cred.secretText != null) env[prefix] = cred.secretText;
        break;
      case "TOKEN":
        if (cred.token != null) env[prefix] = cred.token;
        break;
      case "SSH_KEY":
        if (cred.sshKey != null) env[prefix] = cred.sshKey;
        if (cred.sshPassphrase != null) env[`${prefix}_PASSPHRASE`] = cred.sshPassphrase;
        break;
      default:
        break;
    }
  }
  return env;
}

function runCommand({
  command,
  args,
  cwd,
  env = {},
  stdinInput = null,
  secrets = [],
  onLine,
  shouldCancel,
  containerName = null,
}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    if (stdinInput !== null && child.stdin) {
      child.stdin.write(stdinInput);
    }
    if (child.stdin) {
      child.stdin.end();
    }

    let cancelled = false;
    let settled = false;
    let stdoutBuf = "";
    let stderrBuf = "";

    const cancelCheck = setInterval(() => {
      if (!cancelled && shouldCancel && shouldCancel()) {
        cancelled = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore kill failures on exited children
        }
        if (containerName) {
          spawn("docker", ["rm", "-f", containerName], { stdio: "ignore" });
        }
      }
    }, 400);

    const flushBuffer = (chunk, isErr) => {
      const text = (isErr ? stderrBuf : stdoutBuf) + chunk.toString("utf8");
      const lines = text.split(/\r?\n/);
      const remainder = lines.pop() ?? "";
      if (isErr) stderrBuf = remainder;
      else stdoutBuf = remainder;

      for (const line of lines) {
        onLine(maskSecrets(line, secrets));
      }
    };

    child.stdout?.on("data", (chunk) => flushBuffer(chunk, false));
    child.stderr?.on("data", (chunk) => flushBuffer(chunk, true));

    child.on("error", (err) => {
      clearInterval(cancelCheck);
      if (settled) return;
      settled = true;
      onLine(maskSecrets(`[ERROR] Failed to launch ${command}: ${err.message}`, secrets));
      resolve({ exitCode: 1, cancelled });
    });

    child.on("close", (code) => {
      clearInterval(cancelCheck);
      if (stdoutBuf) onLine(maskSecrets(stdoutBuf, secrets));
      if (stderrBuf) onLine(maskSecrets(stderrBuf, secrets));
      if (settled) return;
      settled = true;
      resolve({ exitCode: code ?? 1, cancelled });
    });
  });
}

// Configure ephemeral GIT_ASKPASS or 0600 SSH key helpers scoped strictly to a single run's checkout stage.
// Removes all temporary authentication files deterministically inside finally once git finishes.
async function executeGitCheckout({ stage, workspace, secrets, onLine, shouldCancel }) {
  const repoUrl = (stage.repoUrl || "").trim();
  const branch = (stage.branch || "main").trim() || "main";
  const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "conduit-agt-git-"));

  try {
    const cred = stage._resolvedGitCred;
    if (cred) {
      const isHttps = repoUrl.startsWith("https://") || repoUrl.startsWith("http://");
      const isSsh = repoUrl.startsWith("git@") || repoUrl.startsWith("ssh://");

      if (isSsh && cred.type === "SSH_KEY") {
        const keyFile = path.join(tmpDir, "id_key.pem");
        const knownHostsFile = path.join(tmpDir, "known_hosts");
        const keyBody = cred.sshKey?.endsWith("\n") ? cred.sshKey : `${cred.sshKey || ""}\n`;
        fs.writeFileSync(keyFile, keyBody, { mode: 0o600 });
        fs.writeFileSync(knownHostsFile, "", { mode: 0o600 });
        const batchFlag = cred.sshPassphrase ? "" : " -o BatchMode=yes";
        gitEnv.GIT_SSH_COMMAND = `ssh -i '${keyFile.replace(/'/g, "'\\''")}' -o IdentitiesOnly=yes${batchFlag} -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile='${knownHostsFile.replace(/'/g, "'\\''")}'`;
        if (cred.sshPassphrase) {
          const askPass = path.join(tmpDir, IS_WINDOWS ? "ssh-askpass.bat" : "ssh-askpass.sh");
          const body = IS_WINDOWS
            ? "@echo off\r\necho %CONDUIT_SSH_PASSPHRASE%\r\n"
            : "#!/bin/sh\nprintf '%s\\n' \"$CONDUIT_SSH_PASSPHRASE\"\n";
          fs.writeFileSync(askPass, body, { mode: 0o700 });
          gitEnv.SSH_ASKPASS = askPass;
          gitEnv.SSH_ASKPASS_REQUIRE = "force";
          gitEnv.DISPLAY = "conduit:0";
          gitEnv.CONDUIT_SSH_PASSPHRASE = cred.sshPassphrase;
        }
        onLine(`[INFO] Using SSH key credential '${cred.name}' for Git authentication`);
      } else if (isHttps && cred.type !== "SSH_KEY") {
        const askPass = path.join(tmpDir, IS_WINDOWS ? "git-askpass.bat" : "git-askpass.sh");
        const body = IS_WINDOWS
          ? "@echo off\r\necho %~1 | findstr /I \"Username\" >nul\r\nif %ERRORLEVEL%==0 (\r\n  echo %CONDUIT_GIT_USERNAME%\r\n) else (\r\n  echo %CONDUIT_GIT_PASSWORD%\r\n)\r\n"
          : "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$CONDUIT_GIT_USERNAME\" ;;\n  *) printf '%s\\n' \"$CONDUIT_GIT_PASSWORD\" ;;\nesac\n";
        fs.writeFileSync(askPass, body, { mode: 0o700 });
        gitEnv.GIT_ASKPASS = askPass;
        gitEnv.CONDUIT_GIT_USERNAME =
          cred.type === "USERNAME_PASSWORD" && cred.username ? cred.username : "x-access-token";
        gitEnv.CONDUIT_GIT_PASSWORD =
          cred.type === "USERNAME_PASSWORD"
            ? cred.password || ""
            : cred.type === "TOKEN"
              ? cred.token || ""
              : cred.secretText || "";
        onLine(`[INFO] Using credential '${cred.name}' for Git HTTPS authentication`);
      }
    }

    if (fs.existsSync(path.join(workspace, ".git"))) {
      for (const args of [
        ["remote", "set-url", "origin", "--", repoUrl],
        ["fetch", "origin"],
        ["reset", "--hard", `origin/${branch}`],
      ]) {
        const stepRes = await runCommand({
          command: "git",
          args,
          cwd: workspace,
          env: gitEnv,
          secrets,
          onLine,
          shouldCancel,
        });
        if (stepRes.exitCode !== 0 || stepRes.cancelled) return stepRes;
      }
      return { exitCode: 0, cancelled: false };
    }

    return await runCommand({
      command: "git",
      args: ["clone", "--branch", branch, "--", repoUrl, "."],
      cwd: workspace,
      env: gitEnv,
      secrets,
      onLine,
      shouldCancel,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function executeReadFile({ stage, workspace, secrets, onLine }) {
  const relPath = (stage.filePath || "ConduitFile").trim() || "ConduitFile";
  const resolved = path.resolve(workspace, relPath);
  if (!resolved.startsWith(workspace + path.sep) && resolved !== workspace) {
    onLine("[ERROR] Invalid ConduitFile path outside workspace");
    return { exitCode: 1, cancelled: false };
  }
  if (!fs.existsSync(resolved)) {
    onLine(`[ERROR] ConduitFile not found: ${relPath}`);
    return { exitCode: 1, cancelled: false };
  }
  const content = fs.readFileSync(resolved, "utf8");
  for (const line of content.split(/\r?\n/)) {
    onLine(maskSecrets(line, secrets));
  }
  return { exitCode: 0, cancelled: false };
}

async function authenticateDockerRegistry({ dockerConfigDir, registry, cred, workspace, secrets, onLine }) {
  if (!cred) return true;
  let username = "token";
  let secret = "";
  if (cred.type === "USERNAME_PASSWORD") {
    username = cred.username || "";
    secret = cred.password || "";
  } else if (cred.type === "TOKEN") {
    secret = cred.token || "";
  } else if (cred.type === "SECRET_TEXT") {
    secret = cred.secretText || "";
  } else {
    onLine("[ERROR] SSH_KEY credential cannot be used for Docker registry login.");
    return false;
  }

  if (!username || !secret) {
    onLine("[ERROR] Docker credential is missing username or secret.");
    return false;
  }

  const args = ["login", "--username", username, "--password-stdin"];
  if (registry && registry.trim()) args.push(registry.trim());
  onLine(`[INFO] Authenticating Docker CLI using credential '${cred.name}'`);
  const res = await runCommand({
    command: "docker",
    args,
    cwd: workspace,
    env: { DOCKER_CONFIG: dockerConfigDir },
    stdinInput: `${secret}\n`,
    secrets,
    onLine,
  });
  return res.exitCode === 0;
}

async function executeShellStage({
  runId,
  stage,
  workspace,
  dockerConfigDir,
  credEnv,
  secrets,
  onLine,
  shouldCancel,
}) {
  const cmd = stage.command || "echo 'No command'";
  const baseEnv = { ...credEnv };
  if (dockerConfigDir) {
    baseEnv.DOCKER_CONFIG = dockerConfigDir;
  }

  // Run SHELL stage inside a Docker container (with optional --platform) when dockerImage is set.
  // Otherwise fall back to native OS shell execution directly inside the workspace folder.
  if (stage.dockerImage && stage.dockerImage.trim()) {
    const trimmedImage = stage.dockerImage.trim();
    const trimmedPlatform = stage.dockerPlatform ? stage.dockerPlatform.trim() : "";
    const containerName = `conduit-agt-${runId.slice(0, 8)}-${stage.stageId.slice(0, 8)}`;
    const args = ["run", "--rm", "-i"];
    if (trimmedPlatform) {
      args.push("--platform", trimmedPlatform);
    }
    args.push("--name", containerName, "-v", `${workspace}:/workspace`, "-w", "/workspace");
    for (const envName of Object.keys(credEnv)) {
      args.push("-e", envName);
    }
    args.push(trimmedImage, "sh");
    onLine(
      `[INFO] Executing stage on agent container ${trimmedImage}${trimmedPlatform ? ` (platform: ${trimmedPlatform})` : ""}`
    );
    return await runCommand({
      command: "docker",
      args,
      cwd: workspace,
      env: baseEnv,
      stdinInput: `${cmd}\n`,
      secrets,
      onLine,
      shouldCancel,
      containerName,
    });
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "conduit-agt-step-"));
  try {
    const scriptPath = path.join(tmpDir, IS_WINDOWS ? "step.bat" : "step.sh");
    fs.writeFileSync(scriptPath, cmd, { mode: 0o700 });
    return await runCommand({
      command: IS_WINDOWS ? "cmd.exe" : "sh",
      args: IS_WINDOWS ? ["/c", scriptPath] : [scriptPath],
      cwd: workspace,
      env: baseEnv,
      secrets,
      onLine,
      shouldCancel,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Mirror backend ConditionEvaluator semantics cleanly in agent.mjs without arbitrary code evaluation.
// Supports branch/trigger/status expressions, &&/|| operators, and shell: predicate checks on remote runners.
function extractShellCondition(expr) {
  if (!expr) return null;
  const match = /^shell\s*:\s*(.+)$/is.exec(String(expr).trim());
  return match && match[1].trim() ? match[1].trim() : null;
}

function handlesUpstreamFailure(expr) {
  if (!expr) return false;
  const lower = String(expr).toLowerCase();
  return (
    /\balways\b/.test(lower) ||
    /\bstatus\s*==\s*['"]?(failure|failed)['"]?/.test(lower) ||
    /\bstatus\s*!=\s*['"]?(success|passed)['"]?/.test(lower)
  );
}

function splitTopLevelExpr(input, delimiter) {
  const parts = [];
  let quote = null;
  let escaped = false;
  let depth = 0;
  let lastStart = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote) {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (depth === 0 && input.startsWith(delimiter, i)) {
      parts.push(input.slice(lastStart, i));
      i += delimiter.length - 1;
      lastStart = i + 1;
    }
  }
  parts.push(input.slice(lastStart));
  return parts;
}

function evaluateConditionAtom(atom, ctx) {
  let clean = atom.trim();
  while (clean.startsWith("(") && clean.endsWith(")") && clean.length >= 2) {
    clean = clean.slice(1, -1).trim();
  }
  const lower = clean.toLowerCase();
  if (lower === "always" || lower === "true") return { matched: true, detail: "always" };
  if (lower === "never" || lower === "false") return { matched: false, detail: "never" };

  const m = /^(branch|trigger|status)\s*(==|!=|=~)\s*(.+)$/i.exec(clean);
  if (!m) return { matched: false, detail: `unrecognized condition: ${clean}` };
  const field = m[1].toLowerCase();
  const op = m[2];
  let expected = m[3].trim();
  if (
    expected.length >= 2 &&
    ((expected.startsWith("'") && expected.endsWith("'")) ||
      (expected.startsWith('"') && expected.endsWith('"')))
  ) {
    expected = expected.slice(1, -1);
  }

  let actual = "";
  let ignoreCase = false;
  if (field === "branch") actual = ctx.branch || "";
  else if (field === "trigger") {
    actual = ctx.trigger || "";
    ignoreCase = true;
  } else {
    actual = ctx.upstreamFailed ? "failure" : "success";
    ignoreCase = true;
    const norm = expected.trim().toLowerCase();
    if (norm === "passed") expected = "success";
    else if (norm === "failed") expected = "failure";
  }

  if (op === "=~") {
    try {
      return { matched: new RegExp(expected).test(actual), detail: `${field}=${actual}` };
    } catch {
      return { matched: false, detail: "invalid regex" };
    }
  }
  const eq = ignoreCase ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
  return { matched: op === "==" ? eq : !eq, detail: `${field}=${actual}` };
}

function evaluateCondition(expr, ctx) {
  const trimmed = String(expr || "").trim();
  if (!trimmed) return { matched: false, detail: "empty condition" };
  for (const term of splitTopLevelExpr(trimmed, "||")) {
    const atoms = splitTopLevelExpr(term, "&&");
    let ok = atoms.length > 0;
    let detail = "";
    for (const atom of atoms) {
      const res = evaluateConditionAtom(atom, ctx);
      detail = res.detail;
      if (!res.matched) {
        ok = false;
        break;
      }
    }
    if (ok) return { matched: true, detail };
  }
  return {
    matched: false,
    detail: `branch=${ctx.branch || ""}, trigger=${ctx.trigger || ""}, upstreamFailed=${Boolean(ctx.upstreamFailed)}`,
  };
}

async function executeJob(job) {
  const {
    runId,
    pipelineId,
    branch = "main",
    trigger = "MANUAL",
    stages = [],
    gitCredential,
    dockerCredential,
    boundCredentials = [],
    secretsToMask = [],
  } = job;
  const workspace = path.join(WORK_DIR, pipelineId);
  fs.mkdirSync(workspace, { recursive: true });

  const credEnv = buildCredentialEnv(boundCredentials);
  const dockerConfigDir = dockerCredential
    ? fs.mkdtempSync(path.join(os.tmpdir(), "conduit-agt-docker-"))
    : null;

  let cancelled = false;
  let anyStageFailed = false;
  let checkoutFailed = false;
  const outcomes = new Map();
  const hasExplicitGraph = stages.some(
    (s) => (Array.isArray(s.dependsOn) && s.dependsOn.length > 0) || s.action === "CONDITION"
  );

  try {
    if (dockerConfigDir) {
      const loginOk = await authenticateDockerRegistry({
        dockerConfigDir,
        registry: job.dockerRegistry,
        cred: dockerCredential,
        workspace,
        secrets: secretsToMask,
        onLine: (line) => console.log(`[${runId.slice(0, 8)}] ${line}`),
      });
      if (!loginOk) {
        await apiRequest(`/api/agent-runtime/jobs/${runId}/complete`, "POST", {
          status: "FAILED",
          message: "Docker registry authentication failed",
        });
        return;
      }
    }

    for (const stage of stages) {
      if (cancelled) break;

      const deps = Array.isArray(stage.dependsOn) ? stage.dependsOn : [];
      let depFailed = false;
      let depSkipped = false;
      for (const depId of deps) {
        const out = outcomes.get(depId);
        if (out === "FAILED") depFailed = true;
        else if (out === "SKIPPED") depSkipped = true;
      }

      const stageLogs = [`[INFO] Agent host: ${HOSTNAME} (${HOST_OS}/${HOST_ARCH})`, `> ${stage.command || stage.stageName}`];
      const startedAt = new Date().toISOString();
      let dirtyLogs = true;

      const pushStage = async (status, finishedAt = null) => {
        try {
          const resp = await apiRequest(`/api/agent-runtime/jobs/${runId}/stage`, "POST", {
            stageId: stage.stageId,
            status,
            startedAt,
            finishedAt,
            logs: [...stageLogs],
          });
          if (resp.data?.cancelled) {
            cancelled = true;
          }
          dirtyLogs = false;
        } catch (err) {
          console.error(`Failed to report stage ${stage.stageId}:`, err.message);
        }
      };

      const skipStage = async (reason) => {
        stageLogs.push(reason);
        outcomes.set(stage.stageId, "SKIPPED");
        await pushStage("CANCELLED", new Date().toISOString());
      };

      if (checkoutFailed) {
        await skipStage("[SKIPPED] Git checkout failed");
        continue;
      }

      // Evaluate Condition stages on the agent host while allowing status == 'failure' and always gates after failures.
      // Preserves independent sibling branches by skipping only false branches rather than aborting the whole run.
      if (stage.action === "CONDITION") {
        const expr = stage.condition || "";
        if (depSkipped || (depFailed && !handlesUpstreamFailure(expr))) {
          await skipStage(depFailed ? "[SKIPPED] Upstream stage failed" : "[SKIPPED] Upstream branch was skipped");
          continue;
        }

        await pushStage("RUNNING");
        let matched = false;
        let detail = "";
        const shellCmd = extractShellCondition(expr);
        if (shellCmd) {
          const res = await executeShellStage({
            runId,
            stage: { ...stage, command: shellCmd, dockerImage: null, dockerPlatform: null },
            workspace,
            dockerConfigDir,
            credEnv,
            secrets: secretsToMask,
            onLine: (line) => {
              stageLogs.push(line);
              dirtyLogs = true;
            },
            shouldCancel: () => cancelled,
          });
          if (cancelled || res.cancelled) {
            cancelled = true;
            stageLogs.push("[CANCELLED] Condition check aborted.");
            await pushStage("CANCELLED", new Date().toISOString());
            break;
          }
          matched = res.exitCode === 0;
          detail = `exit code ${res.exitCode}`;
        } else {
          const upstreamFailed = deps.length === 0 ? anyStageFailed : depFailed;
          const evalRes = evaluateCondition(expr, { branch, trigger, upstreamFailed });
          matched = evalRes.matched;
          detail = evalRes.detail;
        }

        if (matched) {
          stageLogs.push(`[CONDITION] ${expr} -> TRUE (${detail})`);
          outcomes.set(stage.stageId, "PASSED");
          await pushStage("PASSED", new Date().toISOString());
        } else {
          stageLogs.push(`[CONDITION] ${expr} -> FALSE (${detail}). Downstream branch skipped.`);
          outcomes.set(stage.stageId, "SKIPPED");
          await pushStage("CANCELLED", new Date().toISOString());
        }
        continue;
      }

      if (hasExplicitGraph && (depFailed || depSkipped)) {
        await skipStage(depFailed ? "[SKIPPED] Upstream stage failed" : "[SKIPPED] Upstream condition was not met");
        continue;
      }

      await pushStage("RUNNING");
      const flushTimer = setInterval(() => {
        if (dirtyLogs) {
          void pushStage("RUNNING");
        }
      }, 650);

      let result;
      try {
        const onLine = (line) => {
          stageLogs.push(line);
          dirtyLogs = true;
        };
        if (stage.action === "GIT_CHECKOUT") {
          result = await executeGitCheckout({
            stage: { ...stage, _resolvedGitCred: gitCredential },
            workspace,
            secrets: secretsToMask,
            onLine,
            shouldCancel: () => cancelled,
          });
        } else if (stage.action === "READ_FILE") {
          result = await executeReadFile({
            stage,
            workspace,
            secrets: secretsToMask,
            onLine,
          });
        } else {
          result = await executeShellStage({
            runId,
            stage,
            workspace,
            dockerConfigDir,
            credEnv,
            secrets: secretsToMask,
            onLine,
            shouldCancel: () => cancelled,
          });
        }
      } finally {
        clearInterval(flushTimer);
      }

      const stageCancelled = cancelled || result.cancelled;
      const passed = !stageCancelled && result.exitCode === 0;
      if (stageCancelled) {
        stageLogs.push("[CANCELLED] Execution aborted by server cancellation.");
        cancelled = true;
      } else if (passed) {
        stageLogs.push("[SUCCESS] Exit code 0");
        outcomes.set(stage.stageId, "PASSED");
      } else {
        stageLogs.push(`[ERROR] Failed with exit code ${result.exitCode}`);
        outcomes.set(stage.stageId, "FAILED");
        anyStageFailed = true;
        if (stage.action === "GIT_CHECKOUT") checkoutFailed = true;
      }

      await pushStage(stageCancelled ? "CANCELLED" : passed ? "PASSED" : "FAILED", new Date().toISOString());
      if (!passed && !hasExplicitGraph) {
        break;
      }
    }

    await apiRequest(`/api/agent-runtime/jobs/${runId}/complete`, "POST", {
      status: cancelled ? "CANCELLED" : anyStageFailed ? "FAILED" : "PASSED",
    });
  } finally {
    if (dockerConfigDir) {
      fs.rmSync(dockerConfigDir, { recursive: true, force: true });
    }
  }
}

async function sendHeartbeat() {
  try {
    await apiRequest("/api/agent-runtime/heartbeat", "POST", {
      os: HOST_OS,
      arch: HOST_ARCH,
      hostname: HOSTNAME,
      dockerAvailable: probeDocker(),
      version: AGENT_VERSION,
      labels: LABELS,
    });
  } catch (err) {
    console.error("Heartbeat failed:", err.message);
  }
}

async function main() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  console.log(`Conduit Agent v${AGENT_VERSION} starting on ${HOSTNAME} (${HOST_OS}/${HOST_ARCH})`);
  console.log(`Connecting to ${CONDUIT_URL} (docker=${probeDocker()}, workDir=${WORK_DIR})`);

  await sendHeartbeat();
  const heartbeatTimer = setInterval(() => {
    void sendHeartbeat();
  }, 10_000);

  let shuttingDown = false;
  const shutdown = () => {
    shuttingDown = true;
    clearInterval(heartbeatTimer);
    console.log("Shutting down Conduit Agent...");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  while (!shuttingDown) {
    try {
      const { status, data } = await apiRequest("/api/agent-runtime/poll", "POST");
      if (status === 200 && data?.runId) {
        console.log(`Claimed run ${data.runId} (${data.pipelineName})`);
        await executeJob(data);
        console.log(`Finished run ${data.runId}`);
      }
    } catch (err) {
      console.error("Poll loop error:", err.message);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

void main();
