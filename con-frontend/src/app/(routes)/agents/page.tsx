"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Container,
  Copy,
  Cpu,
  Plus,
  Server,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  deleteAgent,
  listAgents,
  registerAgent,
  type AgentSummary,
  type RegisterAgentResponse,
} from "@/lib/agents";
import { canManageAgents } from "@/lib/permissions";
import { formatRelativeTime } from "@/lib/format";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<AgentSummary["status"], string> = {
  ONLINE:
    "border-status-success/30 bg-status-success/10 text-status-success",
  BUSY:
    "border-status-running/30 bg-status-running/10 text-status-running",
  OFFLINE:
    "border-border bg-surface-elevated text-foreground-muted",
};

// Render the remote build agents directory with live status polling, one-time token registration, and copyable setup snippets.
// Mirrors Conduit's credential and team tables without ever exposing stored agent token digests.
export default function AgentsPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);
  const canManage = canManageAgents(user?.role);

  const [search, setSearch] = useState("");
  const [registerOpen, setRegisterOpen] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [labelsInput, setLabelsInput] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<RegisterAgentResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AgentSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: agents = [],
    isLoading,
    error: queryError,
  } = useQuery({
    queryKey: ["agents"],
    queryFn: listAgents,
    refetchInterval: 5000,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        (a.os || "").toLowerCase().includes(q) ||
        (a.arch || "").toLowerCase().includes(q) ||
        a.labels.some((l) => l.toLowerCase().includes(q))
    );
  }, [agents, search]);

  const counts = useMemo(() => {
    const online = agents.filter((a) => a.status === "ONLINE").length;
    const busy = agents.filter((a) => a.status === "BUSY").length;
    return { total: agents.length, online, busy };
  }, [agents]);

  const copyValue = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      toast({
        title: "Copy failed",
        description: "Clipboard access was blocked by the browser.",
        variant: "error",
      });
    }
  };

  const resetRegisterModal = () => {
    setAgentName("");
    setLabelsInput("");
    setRegisterError(null);
    setRegistered(null);
    setCopiedKey(null);
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) resetRegisterModal();
    setRegisterOpen(open);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError(null);
    if (!agentName.trim()) {
      setRegisterError("Agent name is required.");
      return;
    }

    const labels = labelsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    setIsRegistering(true);
    try {
      const result = await registerAgent(agentName.trim(), labels);
      setRegistered(result);
      toast({
        title: "Agent registered",
        description: `Copy the one-time token for ${result.agent.name}`,
        variant: "success",
      });
      await queryClient.invalidateQueries({ queryKey: ["agents"] });
    } catch (err) {
      setRegisterError(err instanceof Error ? err.message : "Failed to register agent");
    } finally {
      setIsRegistering(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteAgent(deleteTarget.id);
      toast({
        title: "Agent removed",
        description: deleteTarget.name,
        variant: "success",
      });
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ["agents"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove agent");
    } finally {
      setIsDeleting(false);
    }
  };

  const controllerUrl =
    typeof window !== "undefined"
      ? `${window.location.protocol}//${window.location.hostname}:8080`
      : "http://localhost:8080";

  // Translate localhost into host.docker.internal inside Docker so containers reach the host backend without custom networks.
  // Uses the public node:22-alpine image to bootstrap the agent runtime directly from Conduit without needing a pre-published image.
  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const dockerControllerUrl =
    isLocalHost && typeof window !== "undefined"
      ? `${window.location.protocol}//host.docker.internal:8080`
      : controllerUrl;

  const labelsCsv = registered?.agent.labels?.join(",") || "";
  const safeContainerName = registered
    ? registered.agent.name.toLowerCase().replace(/[^a-z0-9_-]/g, "-")
    : "worker";
  const linuxCmd = registered
    ? `curl -fsSL ${controllerUrl}/api/agent-runtime/install.sh | sh -s -- --url ${controllerUrl} --token ${registered.token}${labelsCsv ? ` --labels ${labelsCsv}` : ""}`
    : "";
  const windowsCmd = registered
    ? `powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm '${controllerUrl}/api/agent-runtime/install.ps1'))) -Url '${controllerUrl}' -Token '${registered.token}'${labelsCsv ? ` -Labels '${labelsCsv}'` : ""}"`
    : "";
  const dockerCmd = registered
    ? `docker run -d --name conduit-agent-${safeContainerName} --add-host=host.docker.internal:host-gateway -e CONDUIT_URL=${dockerControllerUrl} -e CONDUIT_AGENT_TOKEN=${registered.token}${labelsCsv ? ` -e CONDUIT_AGENT_LABELS=${labelsCsv}` : ""} -v /var/run/docker.sock:/var/run/docker.sock node:22-alpine sh -c 'apk add --no-cache git openssh-client docker-cli && wget -qO /tmp/agent.mjs "$CONDUIT_URL/api/agent-runtime/agent.mjs" && exec node /tmp/agent.mjs'`
    : "";

  const displayError =
    error || (queryError instanceof Error ? queryError.message : null);

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title="Build Agents"
        description="Connect external Linux, macOS, Windows, or ARM64 runners to execute pipelines outside the controller."
      >
        {canManage && (
          <Button onClick={() => setRegisterOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            Register Agent
          </Button>
        )}
      </PageHeader>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      {/* Fleet Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-border bg-surface p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
              Registered Agents
            </p>
            <p className="text-2xl font-semibold font-mono text-foreground mt-1">
              {counts.total}
            </p>
          </div>
          <Server className="h-5 w-5 text-foreground-muted" />
        </div>
        <div className="rounded-xl border border-border bg-surface p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
              Online & Ready
            </p>
            <p className="text-2xl font-semibold font-mono text-status-success mt-1">
              {counts.online}
            </p>
          </div>
          <Cpu className="h-5 w-5 text-status-success" />
        </div>
        <div className="rounded-xl border border-border bg-surface p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
              Busy Executing
            </p>
            <p className="text-2xl font-semibold font-mono text-status-running mt-1">
              {counts.busy}
            </p>
          </div>
          <Terminal className="h-5 w-5 text-status-running" />
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search agents by name, OS, architecture, or label..."
          className="sm:w-80"
        />
        <span className="text-xs font-mono text-foreground-muted">
          Auto-refreshes every 5s
        </span>
      </div>

      {/* Agents Table */}
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-24 w-full rounded-lg" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Server}
          title={agents.length === 0 ? "No remote build agents registered" : "No matching agents"}
          description={
            agents.length === 0
              ? "Register an external Linux, macOS, Windows, or ARM64 runner to target custom hardware and architectures."
              : "Adjust your search filter to inspect other registered agents."
          }
          actionLabel={agents.length === 0 && canManage ? "Register Agent" : undefined}
          onAction={agents.length === 0 && canManage ? () => setRegisterOpen(true) : undefined}
        />
      ) : (
        <div className="rounded-xl border border-border bg-surface overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Architecture & Runtime</TableHead>
                <TableHead>Labels</TableHead>
                <TableHead>Last Seen</TableHead>
                {canManage && <TableHead className="text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((agent) => (
                <TableRow key={agent.id}>
                  <TableCell>
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {agent.name}
                      </p>
                      <p className="text-[11px] font-mono text-foreground-muted">
                        {agent.hostname || agent.id.slice(0, 8)}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-mono font-medium",
                        STATUS_STYLES[agent.status]
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          agent.status === "ONLINE"
                            ? "bg-status-success"
                            : agent.status === "BUSY"
                              ? "bg-status-running animate-pulse"
                              : "bg-foreground-muted"
                        )}
                      />
                      {agent.status}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[11px] font-mono text-foreground">
                        {agent.os && agent.arch
                          ? `${agent.os}/${agent.arch}`
                          : "Awaiting heartbeat"}
                      </span>
                      {agent.dockerAvailable && (
                        <span className="inline-flex items-center gap-1 rounded border border-primary/30 bg-accent-soft px-1.5 py-0.5 text-[11px] font-mono text-primary">
                          <Container className="h-3 w-3" />
                          Docker
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {agent.labels.length === 0 ? (
                      <span className="text-xs text-foreground-muted">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {agent.labels.map((label) => (
                          <span
                            key={label}
                            className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-mono text-foreground-secondary"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs font-mono text-foreground-secondary">
                    {agent.lastSeenAt ? formatRelativeTime(agent.lastSeenAt) : "Never"}
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete agent ${agent.name}`}
                        onClick={() => setDeleteTarget(agent)}
                        className="text-foreground-muted hover:text-status-error hover:bg-status-error/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Register Agent Modal */}
      <Dialog open={registerOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-lg bg-surface border border-border">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-foreground">
              {registered ? "Agent Connection Credentials" : "Register Remote Build Agent"}
            </DialogTitle>
            <DialogDescription className="text-xs text-foreground-secondary">
              {registered
                ? "Copy your authentication token now — for security, it will not be shown again."
                : "Create an agent identity and launch it on any Linux, macOS, Windows, or ARM64 machine."}
            </DialogDescription>
          </DialogHeader>

          {!registered ? (
            <form onSubmit={handleRegister} className="space-y-4">
              <FeedbackAlert
                message={registerError}
                type="error"
                onClose={() => setRegisterError(null)}
              />
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Agent Name *
                </label>
                <Input
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="e.g. arm64-mac-runner"
                  className="text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Capability Labels (comma-separated)
                </label>
                <Input
                  value={labelsInput}
                  onChange={(e) => setLabelsInput(e.target.value)}
                  placeholder="e.g. rust, cpp, arm64, gpu"
                  className="font-mono text-xs"
                />
                <p className="text-[11px] text-foreground-muted">
                  Host OS, CPU architecture, and Docker availability are also attached automatically on first heartbeat.
                </p>
              </div>
              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleOpenChange(false)}
                  disabled={isRegistering}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isRegistering}>
                  {isRegistering ? "Registering..." : "Create Agent Token"}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    One-Time Agent Token
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="gap-1"
                    onClick={() => void copyValue("token", registered.token)}
                  >
                    {copiedKey === "token" ? (
                      <Check className="h-3 w-3 text-status-success" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedKey === "token" ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre className="rounded-lg border border-border bg-background p-2.5 text-[11px] font-mono text-foreground overflow-x-auto">
                  {registered.token}
                </pre>
              </div>

              <Tabs defaultValue="linux" className="gap-3">
                <TabsList className="w-full grid grid-cols-3">
                  <TabsTrigger value="linux">Linux / macOS</TabsTrigger>
                  <TabsTrigger value="windows">Windows</TabsTrigger>
                  <TabsTrigger value="docker">Docker</TabsTrigger>
                </TabsList>

                <TabsContent value="linux" className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">
                      One-line Shell Installer (No Docker or Node required)
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="gap-1"
                      onClick={() => void copyValue("linux", linuxCmd)}
                    >
                      {copiedKey === "linux" ? (
                        <Check className="h-3 w-3 text-status-success" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === "linux" ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre className="rounded-lg border border-border bg-background p-2.5 text-[11px] font-mono text-foreground-secondary whitespace-pre-wrap break-all">
                    {linuxCmd}
                  </pre>
                  <p className="text-[11px] text-foreground-muted">
                    Installs to <code className="font-mono">~/.conduit-agent</code>, auto-fetches Node 22 if absent, and starts via systemd/launchd/background daemon.
                  </p>
                </TabsContent>

                <TabsContent value="windows" className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">
                      PowerShell Installer (No Docker or Node required)
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="gap-1"
                      onClick={() => void copyValue("windows", windowsCmd)}
                    >
                      {copiedKey === "windows" ? (
                        <Check className="h-3 w-3 text-status-success" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === "windows" ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre className="rounded-lg border border-border bg-background p-2.5 text-[11px] font-mono text-foreground-secondary whitespace-pre-wrap break-all">
                    {windowsCmd}
                  </pre>
                  <p className="text-[11px] text-foreground-muted">
                    Installs to <code className="font-mono">%LOCALAPPDATA%\ConduitAgent</code>, auto-fetches portable Node 22 if absent, and registers a user Scheduled Task.
                  </p>
                </TabsContent>

                <TabsContent value="docker" className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">
                      Docker Container Agent
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="gap-1"
                      onClick={() => void copyValue("docker", dockerCmd)}
                    >
                      {copiedKey === "docker" ? (
                        <Check className="h-3 w-3 text-status-success" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === "docker" ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre className="rounded-lg border border-border bg-background p-2.5 text-[11px] font-mono text-foreground-secondary whitespace-pre-wrap break-all">
                    {dockerCmd}
                  </pre>
                  {/* Document the optional pre-built local image workflow alongside the zero-setup node:22-alpine one-liner. */}
                  {/* Lets teams running repeated container agents avoid APK bootstrap overhead per container start. */}
                  <p className="text-[11px] text-foreground-muted">
                    Runs directly on <code className="font-mono">node:22-alpine</code> without a pre-built image. Or pre-build locally with <code className="font-mono">docker build -t conduit-agent ./conduit-agent</code>.
                  </p>
                </TabsContent>
              </Tabs>

              <DialogFooter>
                <Button type="button" onClick={() => handleOpenChange(false)}>
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove remote agent"
        description={`Remove "${deleteTarget?.name || ""}"? Any future polling attempts using its token will immediately fail authentication.`}
        confirmLabel="Remove Agent"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
