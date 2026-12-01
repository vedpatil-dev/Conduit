"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  GitBranch,
  GitMerge,
  Plus,
  RotateCw,
  XCircle,
} from "lucide-react";
import { listPipelines, type Pipeline } from "@/lib/pipelines";
import { createRunStreamTicket, listRuns, type Run } from "@/lib/runs";
import { computeDashboardMetrics } from "@/lib/dashboard-stats";
import { formatDuration, formatRelativeTime } from "@/lib/format";
import { canManagePipelines } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { MetricCard } from "@/components/shared/MetricCard";
import { RunStatusBadge } from "@/components/shared/StatusBadge";
import { ExecutionActivityChart } from "@/components/dashboard/ExecutionActivityChart";
import { StatusDistributionCard } from "@/components/dashboard/StatusDistributionCard";
import { LiveRunCard } from "@/components/dashboard/LiveRunCard";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// Render the operational CI/CD overview using live pipeline/run queries and single-use SSE streaming.
// Preserves the existing stream-ticket EventSource flow without introducing fabricated metrics.
export default function DashboardPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canCreate = canManagePipelines(user?.role);

  const {
    data: pipelines = [],
    isLoading: loadingPipelines,
    error: pipelinesError,
    refetch: refetchPipelines,
  } = useQuery<Pipeline[]>({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
    refetchInterval: 10000,
  });

  const {
    data: runs = [],
    isLoading: loadingRuns,
    error: runsError,
    refetch: refetchRuns,
  } = useQuery<Run[]>({
    queryKey: ["runs"],
    queryFn: () => listRuns(),
    refetchInterval: 10000,
  });

  const isLoading = loadingPipelines || loadingRuns;
  const loadError =
    pipelinesError instanceof Error
      ? pipelinesError.message
      : runsError instanceof Error
        ? runsError.message
        : null;

  const metrics = computeDashboardMetrics(pipelines, runs);
  const liveRunId = metrics.liveRun?.id;
  const liveRunStatus = metrics.liveRun?.status;

  useEffect(() => {
    if (!liveRunId || (liveRunStatus !== "QUEUED" && liveRunStatus !== "RUNNING")) {
      return;
    }

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    // Fetch a fresh single-use SSE ticket on connect and reconnect so bearer JWTs never appear in EventSource URLs.
    // Updates cached run rows in real time until the active run reaches a terminal state.
    const connect = async () => {
      try {
        const { ticket } = await createRunStreamTicket(liveRunId);
        if (cancelled) return;

        eventSource = new EventSource(
          `/api/runs/${encodeURIComponent(liveRunId)}/stream?ticket=${encodeURIComponent(ticket)}`
        );

        eventSource.onmessage = (event) => {
          try {
            const updatedRun: Run = JSON.parse(event.data);
            queryClient.setQueryData(["runs"], (oldRuns: Run[] | undefined) => {
              if (!oldRuns) return oldRuns;
              return oldRuns.map((r) => (r.id === updatedRun.id ? updatedRun : r));
            });
          } catch (e) {
            console.error("Failed to parse SSE event", e);
          }
        };

        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          if (!cancelled) {
            queryClient.invalidateQueries({ queryKey: ["runs"] });
            reconnectTimer = setTimeout(connect, 2000);
          }
        };
      } catch {
        if (!cancelled) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventSource?.close();
    };
  }, [liveRunId, liveRunStatus, queryClient]);

  const handleRefresh = async () => {
    await Promise.all([refetchPipelines(), refetchRuns()]);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Overview"
          description="Operational summary across pipelines and executions."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-lg" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Skeleton className="h-56 w-full rounded-lg" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Operational summary across pipelines and executions."
      >
        <Button variant="outline" size="sm" className="gap-1.5" onClick={handleRefresh}>
          <RotateCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
        {canCreate && (
          <Button size="sm" className="gap-1.5" onClick={() => router.push("/pipelines/new")}>
            <Plus className="h-3.5 w-3.5" />
            New Pipeline
          </Button>
        )}
      </PageHeader>

      <FeedbackAlert message={loadError} type="error" />

      {pipelines.length === 0 ? (
        <EmptyState
          icon={GitMerge}
          title="No pipelines configured"
          description="Create a Freestyle, Script, or ConduitFile pipeline to begin running builds and tracking execution metrics."
          actionLabel={canCreate ? "Create Pipeline" : undefined}
          onAction={canCreate ? () => router.push("/pipelines/new") : undefined}
        />
      ) : (
        <>
          {/* Compact Operational Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Total Pipelines"
              value={metrics.totalPipelines}
              subtitle={`${metrics.runsTodayCount} run${metrics.runsTodayCount === 1 ? "" : "s"} today`}
              icon={GitMerge}
            />
            <MetricCard
              label="Successful Executions"
              value={metrics.passedCount}
              subtitle={`${metrics.successRate}% pass rate`}
              icon={CheckCircle2}
              tone="success"
            />
            <MetricCard
              label="Failed Executions"
              value={metrics.failedCount}
              subtitle={
                metrics.avgDuration > 0
                  ? `avg ${formatDuration(metrics.avgDuration)}`
                  : "no timed runs"
              }
              icon={XCircle}
              tone="error"
            />
            <MetricCard
              label="Active Executions"
              value={metrics.activeCount}
              subtitle={`${metrics.queuedCount} queued`}
              icon={Activity}
              tone="running"
              pulse={metrics.activeCount > 0}
            />
          </div>

          {metrics.liveRun && <LiveRunCard run={metrics.liveRun} />}

          {/* Analytics Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ExecutionActivityChart data={metrics.dailyActivity} totalRuns={runs.length} />
            <StatusDistributionCard
              passed={metrics.passedCount}
              failed={metrics.failedCount}
              active={metrics.activeCount}
              cancelled={metrics.cancelledCount}
              successRate={metrics.successRate}
              successRateDiff={metrics.successRateDiff}
            />
          </div>

          {/* Recent Executions + Pipeline Health */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-lg border border-border bg-surface overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">Recent Executions</h2>
                <Link
                  href="/executions"
                  className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                >
                  All executions
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {runs.length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-foreground-muted">
                  No runs executed yet. Trigger a pipeline to observe live execution status.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-surface-elevated/60 hover:bg-surface-elevated/60">
                      <TableHead className="px-4 text-xs text-foreground-secondary">Pipeline</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary">Run</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary hidden sm:table-cell">Branch</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary">Status</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary text-right">Duration</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary text-right hidden md:table-cell">Started</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runs.slice(0, 7).map((run) => (
                      <TableRow
                        key={run.id}
                        className="cursor-pointer"
                        onClick={() => router.push(`/pipelines/${run.pipelineId}/runs/${run.id}`)}
                      >
                        <TableCell className="px-4 py-2.5 font-medium text-foreground">
                          {run.pipelineName}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 font-mono text-xs text-foreground-muted">
                          #{run.id.slice(0, 8)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 hidden sm:table-cell">
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground-secondary">
                            <GitBranch className="h-3 w-3 text-foreground-muted" />
                            {run.branch || "main"}
                          </span>
                        </TableCell>
                        <TableCell className="px-4 py-2.5">
                          <RunStatusBadge status={run.status} />
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-foreground-secondary tabular-nums">
                          {formatDuration(run.durationMs)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-foreground-muted hidden md:table-cell">
                          {formatRelativeTime(run.startedAt)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right">
                          <Link
                            href={`/pipelines/${run.pipelineId}/runs/${run.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            Open
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>

            <div className="rounded-lg border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Pipeline Health</h2>
                <Link
                  href="/pipelines"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  View all
                </Link>
              </div>
              <div className="space-y-3.5">
                {metrics.pipelineStats.map((stat) => (
                  <Link
                    key={stat.id}
                    href={`/pipelines/${stat.id}`}
                    className="block space-y-1.5 group"
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-foreground group-hover:text-primary transition-colors truncate">
                        {stat.name}
                      </span>
                      <span className="font-mono text-foreground-muted shrink-0 tabular-nums">
                        {stat.rate !== null
                          ? `${stat.rate}% (${stat.totalRuns})`
                          : `— (${stat.totalRuns})`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface-elevated overflow-hidden">
                      <div
                        className={
                          stat.rate === null
                            ? "h-full bg-foreground-muted/30 rounded-full"
                            : stat.rate >= 80
                              ? "h-full bg-status-success rounded-full"
                              : stat.rate >= 50
                                ? "h-full bg-status-warning rounded-full"
                                : "h-full bg-status-error rounded-full"
                        }
                        style={{ width: `${stat.rate ?? 0}%` }}
                      />
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
