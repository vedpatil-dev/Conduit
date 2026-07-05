"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { listPipelines, type Pipeline } from "@/lib/pipelines";
import { listRuns, type Run, RUN_STATUS_COLORS, RUN_STATUS_LABELS } from "@/lib/runs";
import { getAccessToken } from "@/lib/api";
import {
  Clock,
  Play,
  Layers,
  Activity,
  CheckCircle2,
  XCircle,
  HelpCircle,
  TrendingUp,
  RotateCw,
  GitBranch,
  ArrowRight,
  ChevronRight,
  GitMerge,
} from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

// --- Helpers ---

const formatDuration = (ms: number) => {
  if (!ms || ms <= 0) return "—";
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  return `${seconds}s`;
};

const formatRelativeTime = (dateStr: string) => {
  try {
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHrs = Math.floor(diffMin / 60);
    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHrs < 24) return `${diffHrs}h ago`;
    return new Date(dateStr).toLocaleDateString();
  } catch {
    return "recent";
  }
};

export default function DashboardPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  // --- React Query ---
  const { data: pipelines = [], isLoading: loadingPipelines, refetch: refetchPipelines } = useQuery<Pipeline[]>({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
    refetchInterval: 10000, // Poll every 10 seconds for real-time dashboard updates
  });

  const { data: runs = [], isLoading: loadingRuns, refetch: refetchRuns } = useQuery<Run[]>({
    queryKey: ["runs"],
    queryFn: () => listRuns(),
    refetchInterval: 10000,
  });

  const isLoading = loadingPipelines || loadingRuns;

  const handleRefresh = async () => {
    await Promise.all([refetchPipelines(), refetchRuns()]);
  };

  // --- Calculations ---

  // 1. Today's runs
  const todayStr = new Date().toDateString();
  const runsToday = runs.filter((run) => {
    try {
      return new Date(run.startedAt).toDateString() === todayStr;
    } catch {
      return false;
    }
  });

  // Calculate runs from yesterday to show dynamic difference
  const yesterdayStr = new Date(Date.now() - 86400000).toDateString();
  const runsYesterday = runs.filter((run) => {
    try {
      return new Date(run.startedAt).toDateString() === yesterdayStr;
    } catch {
      return false;
    }
  });

  const runsTodayCount = runsToday.length;
  const runsDiff = runsTodayCount - runsYesterday.length;

  // 2. Success rate (completed runs)
  const completedRuns = runs.filter((r) => r.status === "PASSED" || r.status === "FAILED");
  const passedRunsCount = completedRuns.filter((r) => r.status === "PASSED").length;
  const successRate = completedRuns.length > 0 ? Math.round((passedRunsCount / completedRuns.length) * 100) : 0;

  // Calculate success rate of last week's runs for comparisons
  const lastWeekMs = Date.now() - 7 * 86400000;
  const oldCompletedRuns = completedRuns.filter((r) => new Date(r.startedAt).getTime() < lastWeekMs);
  const oldPassedCount = oldCompletedRuns.filter((r) => r.status === "PASSED").length;
  const oldSuccessRate = oldCompletedRuns.length > 0 ? Math.round((oldPassedCount / oldCompletedRuns.length) * 100) : 0;
  const successRateDiff = successRate - oldSuccessRate;

  // 3. Average duration of passed/completed runs
  const runsWithDuration = completedRuns.filter((r) => r.durationMs > 0);
  const avgDuration =
    runsWithDuration.length > 0
      ? Math.round(runsWithDuration.reduce((acc, r) => acc + r.durationMs, 0) / runsWithDuration.length)
      : 0;

  // 4. Active runs now
  const activeRuns = runs.filter((r) => r.status === "RUNNING" || r.status === "QUEUED");
  const activeCount = activeRuns.length;
  const queuedCount = runs.filter((r) => r.status === "QUEUED").length;

  // 5. Live run: currently active run (or fallback to the most recent run)
  const liveRun = activeRuns[0] || runs[0];

  // Listen to real-time build updates via Server-Sent Events (SSE) for the active/live run
  useEffect(() => {
    if (!liveRun || (liveRun.status !== "QUEUED" && liveRun.status !== "RUNNING")) {
      return;
    }

    const token = getAccessToken();
    const url = `/api/runs/${liveRun.id}/stream` + (token ? `?token=${encodeURIComponent(token)}` : "");
    const eventSource = new EventSource(url);

    eventSource.onmessage = (event) => {
      try {
        const updatedRun = JSON.parse(event.data);
        // Update the cached runs array to reflect the new state immediately in the UI
        queryClient.setQueryData(["runs"], (oldRuns: Run[] | undefined) => {
          if (!oldRuns) return oldRuns;
          return oldRuns.map((r) => (r.id === updatedRun.id ? updatedRun : r));
        });
      } catch (e) {
        console.error("Failed to parse SSE event", e);
      }
    };

    eventSource.onerror = (err) => {
      console.error("SSE Connection error, closing emitter.", err);
      eventSource.close();
    };

    return () => {
      eventSource.close();
    };
  }, [liveRun?.id, liveRun?.status, queryClient]);

  // 6. Pipeline success rate mapping
  const pipelineStats = pipelines.map((pipeline) => {
    const pipeRuns = runs.filter((r) => r.pipelineId === pipeline.id);
    const pipeCompleted = pipeRuns.filter((r) => r.status === "PASSED" || r.status === "FAILED");
    const pipePassed = pipeCompleted.filter((r) => r.status === "PASSED").length;
    const rate = pipeCompleted.length > 0 ? Math.round((pipePassed / pipeCompleted.length) * 100) : 100;
    return {
      id: pipeline.id,
      name: pipeline.name,
      rate,
      totalRuns: pipeRuns.length,
    };
  }).slice(0, 5);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="CI/CD Dashboard" description="Overview of pipeline health and execution status." />
        <div className="flex items-center justify-center h-64 text-muted-foreground">
          <RotateCw className="h-6 w-6 animate-spin mr-2" />
          Loading real-time dashboard data...
        </div>
      </div>
    );
  }

  if (pipelines.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="CI/CD Dashboard" description="Overview of pipeline health and execution status." />
        <EmptyState
          icon={GitMerge}
          title="No pipelines created"
          description="Create your first CI/CD pipeline to start collecting execution metrics and success rates."
          actionLabel="Create Pipeline"
          onAction={() => router.push("/pipelines/new")}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <PageHeader
        title="CI/CD Dashboard"
        description="Real-time status, health statistics, and deployment execution flows."
      >
        <Button variant="outline" className="gap-2" onClick={handleRefresh}>
          <RotateCw className="h-4 w-4" /> Refresh
        </Button>
      </PageHeader>

      {/* Grid Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Runs Today */}
        <div className="bg-card border rounded-xl p-5 shadow-sm space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Runs Today</p>
          <div className="flex items-baseline justify-between">
            <h4 className="text-2xl font-bold text-foreground">{runsTodayCount}</h4>
            <Badge
              variant="outline"
              className={
                runsDiff >= 0
                  ? "bg-green-500/10 text-green-500 border-green-500/20"
                  : "bg-red-500/10 text-red-500 border-red-500/20"
              }
            >
              {runsDiff >= 0 ? `+${runsDiff}` : runsDiff} from yesterday
            </Badge>
          </div>
        </div>

        {/* Success Rate */}
        <div className="bg-card border rounded-xl p-5 shadow-sm space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Success Rate</p>
          <div className="flex items-baseline justify-between">
            <h4 className="text-2xl font-bold text-foreground">{successRate}%</h4>
            <Badge
              variant="outline"
              className={
                successRate >= 80
                  ? "bg-green-500/10 text-green-500 border-green-500/20"
                  : successRate >= 50
                  ? "bg-amber-500/10 text-amber-500 border-amber-500/20"
                  : "bg-red-500/10 text-red-500 border-red-500/20"
              }
            >
              {successRateDiff >= 0 ? `+${successRateDiff}%` : `${successRateDiff}%`} vs last week
            </Badge>
          </div>
        </div>

        {/* Avg Duration */}
        <div className="bg-card border rounded-xl p-5 shadow-sm space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Avg Duration</p>
          <div className="flex items-baseline justify-between">
            <h4 className="text-2xl font-bold text-foreground">
              {avgDuration > 0 ? formatDuration(avgDuration) : "—"}
            </h4>
            <span className="text-[10px] text-muted-foreground font-mono">across all successful runs</span>
          </div>
        </div>

        {/* Active Now */}
        <div className="bg-card border rounded-xl p-5 shadow-sm space-y-2 relative overflow-hidden">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Active Now</p>
          <div className="flex items-baseline justify-between">
            <div className="flex items-center gap-2">
              <h4 className="text-2xl font-bold text-foreground">{activeCount}</h4>
              {activeCount > 0 && (
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-500"></span>
                </span>
              )}
            </div>
            <span className="text-[10px] text-muted-foreground font-mono">
              {queuedCount} queued executions
            </span>
          </div>
        </div>
      </div>

      {/* Live Run Flow Visualization */}
      {liveRun && (
        <div className="bg-card border rounded-xl p-5 md:p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center text-sm gap-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  liveRun.status === "RUNNING" ? "bg-cyan-500 animate-pulse" :
                  liveRun.status === "PASSED" ? "bg-green-500" :
                  liveRun.status === "FAILED" ? "bg-red-500" : "bg-muted-foreground"
                }`} />
                {liveRun.pipelineName}
              </span>
              <span className="text-muted-foreground font-mono text-xs">/ {liveRun.branch}</span>
              <Badge variant="outline" className={RUN_STATUS_COLORS[liveRun.status] || ""}>
                {RUN_STATUS_LABELS[liveRun.status]}
              </Badge>
            </div>
            <span className="text-xs text-muted-foreground">
              triggered {formatRelativeTime(liveRun.startedAt)} by {liveRun.triggeredBy}
            </span>
          </div>

          {/* Execution stage flow */}
          {liveRun.stageResults && liveRun.stageResults.length > 0 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto py-2 -mx-4 px-4 md:mx-0 md:px-0 scrollbar-hide">
              {liveRun.stageResults.map((stage, idx) => {
                const isFirst = idx === 0;
                const isRunning = stage.status === "RUNNING";
                const isPassed = stage.status === "PASSED";
                const isFailed = stage.status === "FAILED";
                const isQueued = stage.status === "QUEUED";

                return (
                  <div key={stage.stageId || idx} className="flex items-center gap-1.5">
                    {!isFirst && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <div
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                          isPassed
                            ? "bg-green-500/10 text-green-500 border-green-500/30"
                            : isFailed
                            ? "bg-red-500/10 text-red-500 border-red-500/30"
                            : isRunning
                            ? "bg-cyan-500/10 text-cyan-500 border-cyan-500/30 animate-pulse font-bold"
                            : "bg-muted text-muted-foreground border-muted-foreground/10"
                        }`}
                      >
                        {stage.stageName}
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {isRunning ? "running…" : stage.finishedAt && stage.startedAt ? formatDuration(new Date(stage.finishedAt).getTime() - new Date(stage.startedAt).getTime()) : isQueued ? "queued" : "pending"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground py-2">
              No build steps or stages defined for this run.
            </div>
          )}
        </div>
      )}

      {/* Main Grid: Recent Runs (Table) & Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Pipeline Runs Table */}
        <div className="lg:col-span-2 bg-card border rounded-xl p-5 shadow-sm space-y-4 overflow-hidden">
          <div className="flex justify-between items-center text-sm font-semibold uppercase tracking-wider text-foreground">
            Recent Executions
            <Button
              variant="link"
              onClick={() => router.push("/pipelines")}
              className="text-xs font-normal text-muted-foreground hover:text-primary p-0 h-auto"
            >
              View Pipelines <ChevronRight className="h-3 w-3 ml-0.5" />
            </Button>
          </div>

          {runs.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground text-xs">
              No execution runs registered yet. Run a pipeline to see metrics.
            </div>
          ) : (
            <div className="overflow-x-auto -mx-5 px-5">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/10 border-b">
                    <TableHead className="px-4 py-2 text-xs">Pipeline</TableHead>
                    <TableHead className="px-4 py-2 text-xs">Branch</TableHead>
                    <TableHead className="px-4 py-2 text-xs">Status</TableHead>
                    <TableHead className="px-4 py-2 text-xs text-right">Duration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.slice(0, 6).map((run) => (
                    <TableRow
                      key={run.id}
                      className="cursor-pointer"
                      onClick={() => router.push(`/pipelines/${run.pipelineId}/runs/${run.id}`)}
                    >
                      <TableCell className="px-4 py-2.5 font-medium text-foreground">
                        {run.pipelineName}
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-xs text-muted-foreground font-mono">
                        {run.branch}
                      </TableCell>
                      <TableCell className="px-4 py-2.5">
                        <Badge variant="outline" className={RUN_STATUS_COLORS[run.status] || ""}>
                          {RUN_STATUS_LABELS[run.status]}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 py-2.5 text-right text-xs text-muted-foreground font-mono">
                        {run.durationMs > 0 ? formatDuration(run.durationMs) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        {/* Activity Feed */}
        <div className="bg-card border rounded-xl p-5 shadow-sm space-y-4">
          <p className="text-sm font-semibold uppercase tracking-wider text-foreground">Activity Feed</p>
          <div className="space-y-4">
            {runs.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground text-xs">
                No events recorded.
              </div>
            ) : (
              runs.slice(0, 5).map((run, idx) => {
                const isPassed = run.status === "PASSED";
                const isFailed = run.status === "FAILED";
                const isCancelled = run.status === "CANCELLED";

                return (
                  <div key={run.id || idx} className="flex gap-3 text-xs border-b border-muted/50 pb-3 last:border-0 last:pb-0">
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 font-bold ${
                        isPassed
                          ? "bg-green-500/10 text-green-500"
                          : isFailed
                          ? "bg-red-500/10 text-red-500"
                          : "bg-cyan-500/10 text-cyan-500"
                      }`}
                    >
                      {isPassed ? "✓" : isFailed ? "✕" : "↑"}
                    </div>
                    <div className="flex-1 text-muted-foreground leading-relaxed">
                      <strong className="text-foreground font-medium">{run.pipelineName}</strong>{" "}
                      {isPassed ? (
                        <span>passed all checks successfully</span>
                      ) : isFailed ? (
                        <span>failed on execution stages</span>
                      ) : isCancelled ? (
                        <span>was cancelled by user</span>
                      ) : (
                        <span>is running on branch</span>
                      )}{" "}
                      on <span className="font-mono text-[10px]">{run.branch}</span>
                    </div>
                    <span className="text-[10px] text-muted-foreground shrink-0 font-mono">
                      {formatRelativeTime(run.startedAt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Pipeline Health (Last 7 Days) Success Rates */}
      <div className="bg-card border rounded-xl p-5 md:p-6 shadow-sm space-y-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-foreground">Pipeline Health & Rates</p>
          <p className="text-xs text-muted-foreground mt-0.5">Execution pass ratios computed across historical logs.</p>
        </div>
        <div className="space-y-4">
          {pipelineStats.map((stat) => (
            <div key={stat.id} className="space-y-1">
              <div className="flex justify-between items-center text-xs">
                <span className="font-semibold text-foreground">{stat.name}</span>
                <span className="text-muted-foreground font-mono">{stat.rate}% ({stat.totalRuns} runs)</span>
              </div>
              <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    stat.rate >= 80 ? "bg-green-500" : stat.rate >= 50 ? "bg-amber-500" : "bg-red-500"
                  }`}
                  style={{ width: `${stat.rate}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
