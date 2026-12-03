"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Clock,
  GitBranch,
  Loader2,
  Play,
  RotateCw,
  Server,
  StopCircle,
  User as UserIcon,
  Workflow,
} from "lucide-react";
import { getPipeline } from "@/lib/pipelines";
import {
  cancelRun,
  createRunStreamTicket,
  getRun,
  triggerPipeline,
  type Run,
} from "@/lib/runs";
import {
  getReconnectDelayMs,
  nextSseState,
  shouldStreamRun,
  type SseConnectionState,
} from "@/lib/sse-reconnect";
import { formatDateTime, formatDuration } from "@/lib/format";
import { canTriggerOrCancelRuns } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { RunStatusBadge } from "@/components/shared/StatusBadge";
import { ExecutionGraph } from "@/components/executions/ExecutionGraph";
import { ExecutionTimeline } from "@/components/executions/ExecutionTimeline";
import { ExecutionLogViewer } from "@/components/executions/ExecutionLogViewer";

// Render the real-time execution monitoring view with interactive graph, step timeline, and virtualized terminal.
// Preserves the single-use POST /stream-ticket SSE authentication flow without ever placing JWTs in URLs.
export default function RunDetailPage() {
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);
  const canControlRun = canTriggerOrCancelRuns(user?.role);

  const pipelineId = params.id as string;
  const runId = params.runId as string;

  const lastStatusRef = useRef<string | undefined>(undefined);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [sseState, setSseState] = useState<SseConnectionState>("idle");
  const [isCancelling, setIsCancelling] = useState(false);
  const [isRerunning, setIsRerunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const {
    data: pipeline,
    isLoading: isPipelineLoading,
    error: pipelineError,
  } = useQuery({
    queryKey: ["pipeline", pipelineId],
    queryFn: () => getPipeline(pipelineId),
  });

  const {
    data: run,
    isLoading: isRunLoading,
    error: runError,
  } = useQuery({
    queryKey: ["run", runId],
    queryFn: () => getRun(runId),
  });

  const runStatus = run?.status;

  useEffect(() => {
    if (!shouldStreamRun(runStatus)) {
      setSseState("completed");
      return;
    }

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    // Issue a single-use short-lived SSE ticket per connection attempt so EventSource never leaks bearer tokens.
    // Applies bounded exponential backoff on transient errors and completes once the run finishes.
    const connect = async () => {
      setSseState((prev) => nextSseState(prev, "start"));
      try {
        const { ticket } = await createRunStreamTicket(runId);
        if (cancelled) return;

        eventSource = new EventSource(
          `/api/runs/${encodeURIComponent(runId)}/stream?ticket=${encodeURIComponent(ticket)}`
        );

        eventSource.onopen = () => {
          attempt = 0;
          setSseState((prev) => nextSseState(prev, "open"));
        };

        eventSource.onmessage = (event) => {
          try {
            const updatedRun: Run = JSON.parse(event.data);
            queryClient.setQueryData(["run", runId], updatedRun);
            if (!shouldStreamRun(updatedRun.status)) {
              setSseState("completed");
            }
            if (lastStatusRef.current !== updatedRun.status) {
              lastStatusRef.current = updatedRun.status;
              queryClient.invalidateQueries({ queryKey: ["runs", pipelineId] });
              queryClient.invalidateQueries({ queryKey: ["runs"] });
              queryClient.invalidateQueries({ queryKey: ["pipeline", pipelineId] });
            }
          } catch (e) {
            console.error("Failed to parse SSE event", e);
          }
        };

        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          if (!cancelled) {
            setSseState((prev) => nextSseState(prev, "error"));
            queryClient.invalidateQueries({ queryKey: ["run", runId] });
            const delay = getReconnectDelayMs(attempt);
            attempt += 1;
            reconnectTimer = setTimeout(connect, delay);
          }
        };
      } catch {
        if (!cancelled) {
          setSseState((prev) => nextSseState(prev, "error"));
          const delay = getReconnectDelayMs(attempt);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        }
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventSource?.close();
    };
  }, [runId, runStatus, queryClient, pipelineId]);

  const handleCancel = async () => {
    if (!run) return;
    setIsCancelling(true);
    setActionError(null);
    try {
      await cancelRun(run.id);
      toast({
        title: "Execution cancelled",
        description: `Run #${run.id.slice(0, 8)}`,
        variant: "warning",
      });
      await queryClient.invalidateQueries({ queryKey: ["run", runId] });
      await queryClient.invalidateQueries({ queryKey: ["runs", pipelineId] });
      await queryClient.invalidateQueries({ queryKey: ["runs"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to cancel run");
    } finally {
      setIsCancelling(false);
    }
  };

  const handleRerun = async () => {
    if (!pipeline) return;
    setIsRerunning(true);
    setActionError(null);
    try {
      const nextRun = await triggerPipeline(pipeline.id);
      toast({
        title: "Pipeline re-triggered",
        description: `Run #${nextRun.id.slice(0, 8)} started`,
        variant: "success",
      });
      await queryClient.invalidateQueries({ queryKey: ["runs", pipelineId] });
      await queryClient.invalidateQueries({ queryKey: ["runs"] });
      router.push(`/pipelines/${pipeline.id}/runs/${nextRun.id}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to re-run pipeline");
    } finally {
      setIsRerunning(false);
    }
  };

  const isLoading = isPipelineLoading || isRunLoading;
  const errorObj = pipelineError || runError;
  const loadError =
    actionError ||
    (errorObj instanceof Error
      ? errorObj.message
      : errorObj
        ? "Failed to load execution details"
        : null);

  if (isLoading && (!pipeline || !run)) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-[460px] w-full rounded-lg" />
      </div>
    );
  }

  if (!pipeline || !run) {
    return (
      <div className="space-y-4">
        <FeedbackAlert message={loadError || "Run not found"} type="error" />
        <Button variant="outline" onClick={() => router.push(`/pipelines/${pipelineId}`)}>
          Back to Pipeline
        </Button>
      </div>
    );
  }

  const totalStages = Math.max(
    pipeline.stages?.length || 0,
    pipeline.buildSteps?.length || 0,
    run.stageResults?.length || 1
  );
  const completedStages =
    run.stageResults?.filter((r) => r.status === "PASSED" || r.status === "FAILED")
      .length || 0;
  const passedStages =
    run.stageResults?.filter((r) => r.status === "PASSED").length || 0;
  const hasRunningStage = run.stageResults?.some((r) => r.status === "RUNNING");
  const progressPct =
    run.status === "RUNNING"
      ? Math.min(
          Math.round(((completedStages + (hasRunningStage ? 0.5 : 0)) / totalStages) * 100),
          96
        )
      : 100;

  const isLive = shouldStreamRun(run.status);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <PageHeader
        onBack={() => router.push(`/pipelines/${pipelineId}`)}
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            <span>{pipeline.name}</span>
            <span className="text-base font-mono font-normal text-foreground-muted">
              #{run.id.slice(0, 8)}
            </span>
            <RunStatusBadge status={run.status} />
          </span>
        }
        description={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground-secondary mt-1">
            <span className="inline-flex items-center gap-1 font-mono">
              <GitBranch className="h-3.5 w-3.5 text-foreground-muted" />
              {run.branch || pipeline.branch || "main"}
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <Clock className="h-3.5 w-3.5 text-foreground-muted" />
              {formatDateTime(run.startedAt)}
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <UserIcon className="h-3.5 w-3.5 text-foreground-muted" />
              {run.triggeredBy || "system"} ({run.trigger || "MANUAL"})
            </span>
            {/* Display claimed remote agent host and CPU architecture on agent-dispatched runs. */}
            {/* Helps operators diagnose OS- or architecture-specific failures directly from run logs. */}
            {run.executionMode === "AGENT" && (
              <span className="inline-flex items-center gap-1 font-mono">
                <Server className="h-3.5 w-3.5 text-foreground-muted" />
                {run.agentName
                  ? `${run.agentName}${run.agentOs && run.agentArch ? ` (${run.agentOs}/${run.agentArch})` : ""}`
                  : "Waiting for agent..."}
              </span>
            )}
          </div>
        }
      >
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={`/pipelines/${pipelineId}/editor`}>
            <Workflow className="h-3.5 w-3.5" />
            Workflow
          </Link>
        </Button>

        {canControlRun && isLive && (
          <Button
            variant="destructive"
            size="sm"
            onClick={handleCancel}
            disabled={isCancelling}
            className="gap-1.5"
          >
            {isCancelling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <StopCircle className="h-3.5 w-3.5" />
            )}
            Cancel Run
          </Button>
        )}

        {canControlRun && !isLive && (
          <Button
            size="sm"
            onClick={handleRerun}
            disabled={isRerunning || pipeline.status !== "ACTIVE"}
            className="gap-1.5"
            title={
              pipeline.status === "ACTIVE"
                ? "Trigger a new run of this pipeline"
                : "Pipeline must be ACTIVE to re-run"
            }
          >
            {isRerunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCw className="h-3.5 w-3.5" />
            )}
            Re-run
          </Button>
        )}
      </PageHeader>

      <FeedbackAlert message={loadError} type="error" onClose={() => setActionError(null)} />

      {/* Execution Metadata Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <p className="text-[11px] font-medium text-foreground-muted">Duration</p>
          <p className="text-sm font-mono font-semibold text-foreground mt-0.5 tabular-nums">
            {run.status === "RUNNING"
              ? "In progress..."
              : formatDuration(run.durationMs)}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <p className="text-[11px] font-medium text-foreground-muted">Stages Passed</p>
          <p className="text-sm font-mono font-semibold text-foreground mt-0.5 tabular-nums">
            {passedStages} / {run.stageResults?.length || 0}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <p className="text-[11px] font-medium text-foreground-muted">Trigger Mode</p>
          <p className="text-sm font-mono font-semibold text-foreground mt-0.5 flex items-center gap-1.5">
            <Play className="h-3 w-3 text-primary" />
            {run.trigger || "MANUAL"}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <p className="text-[11px] font-medium text-foreground-muted">Progress</p>
          <div className="flex items-center gap-2 mt-1.5">
            <div className="flex-1 h-1.5 rounded-full bg-surface-elevated overflow-hidden">
              <div
                className={
                  run.status === "FAILED"
                    ? "h-full bg-status-error rounded-full transition-all duration-300"
                    : run.status === "PASSED"
                      ? "h-full bg-status-success rounded-full transition-all duration-300"
                      : "h-full bg-status-running rounded-full transition-all duration-300"
                }
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-xs font-mono text-foreground-secondary tabular-nums">
              {progressPct}%
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Execution Graph */}
      <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-primary" />
            Execution Graph
          </h2>
          <span className="text-[11px] text-foreground-muted">
            Click a stage to filter logs
          </span>
        </div>
        <ExecutionGraph
          pipeline={pipeline}
          stageResults={run.stageResults}
          selectedStageId={selectedStageId}
          onSelectStage={setSelectedStageId}
        />
      </div>

      {/* Timeline + Virtualized Terminal */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className="xl:col-span-1">
          <ExecutionTimeline
            stages={run.stageResults || []}
            totalDurationMs={run.durationMs}
            selectedStageId={selectedStageId}
            onSelectStage={setSelectedStageId}
          />
        </div>
        <div className="xl:col-span-2">
          <ExecutionLogViewer
            runId={run.id}
            stages={run.stageResults || []}
            selectedStageId={selectedStageId}
            onSelectStage={setSelectedStageId}
            sseState={sseState}
          />
        </div>
      </div>
    </div>
  );
}
