"use client";

import React from "react";
import {
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
} from "lucide-react";
import type { RunStatus, StageResult } from "@/lib/runs";
import { formatDateTime, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ExecutionTimelineProps {
  stages: StageResult[];
  totalDurationMs?: number;
  selectedStageId: string | null;
  onSelectStage: (stageId: string | null) => void;
}

function getStageStatusIcon(status: RunStatus) {
  switch (status) {
    case "PASSED":
      return <CheckCircle2 className="h-4 w-4 text-status-success" />;
    case "FAILED":
      return <XCircle className="h-4 w-4 text-status-error" />;
    case "RUNNING":
      return <Loader2 className="h-4 w-4 text-status-running animate-spin" />;
    case "CANCELLED":
      return <Ban className="h-4 w-4 text-status-skipped" />;
    default:
      return <Clock className="h-4 w-4 text-status-pending" />;
  }
}

// Render a clickable step timeline with proportional duration bars synchronized to the terminal stage filter.
// Gives operators immediate visibility into slow or failing stages without scrolling through full logs first.
export function ExecutionTimeline({
  stages,
  totalDurationMs,
  selectedStageId,
  onSelectStage,
}: ExecutionTimelineProps) {
  if (stages.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6 text-center text-xs text-foreground-muted">
        Waiting for stage execution steps...
      </div>
    );
  }

  const stageDurations = stages.map((s) =>
    s.startedAt && s.finishedAt
      ? Math.max(0, new Date(s.finishedAt).getTime() - new Date(s.startedAt).getTime())
      : 0
  );
  const scaleBase = Math.max(
    1,
    totalDurationMs || 0,
    ...stageDurations
  );

  return (
    <div className="rounded-xl border border-border bg-surface overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-surface-elevated/40">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
          Stage Timeline
        </h2>
        {selectedStageId && (
          <button
            type="button"
            onClick={() => onSelectStage(null)}
            className="text-xs font-medium text-primary hover:underline cursor-pointer"
          >
            Show all stages
          </button>
        )}
      </div>

      <div className="divide-y divide-border-subtle">
        {stages.map((stage, idx) => {
          const durationMs = stageDurations[idx];
          const barPct =
            durationMs > 0
              ? Math.max(4, Math.min(100, Math.round((durationMs / scaleBase) * 100)))
              : stage.status === "RUNNING"
                ? 35
                : 0;
          const isSelected = selectedStageId === stage.stageId;

          const barColor =
            stage.status === "PASSED"
              ? "bg-status-success"
              : stage.status === "FAILED"
                ? "bg-status-error"
                : stage.status === "RUNNING"
                  ? "bg-status-running animate-pulse"
                  : "bg-status-skipped/40";

          return (
            <button
              key={stage.stageId || idx}
              type="button"
              onClick={() =>
                onSelectStage(isSelected ? null : stage.stageId)
              }
              className={cn(
                "w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer",
                isSelected ? "bg-accent-soft" : "hover:bg-surface-hover/70"
              )}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span className="inline-flex items-center justify-center size-5 rounded bg-surface-elevated border border-border-subtle text-[10px] font-mono text-foreground-muted shrink-0">
                  {idx + 1}
                </span>
                <span className="shrink-0">{getStageStatusIcon(stage.status)}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-foreground truncate">
                    {stage.stageName}
                  </p>
                  <p className="text-[11px] font-mono text-foreground-muted truncate mt-0.5">
                    {stage.startedAt ? formatDateTime(stage.startedAt) : "Queued"}
                    {stage.logs?.length ? ` · ${stage.logs.length} lines` : ""}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:w-56 shrink-0">
                <div className="flex-1 h-1.5 rounded-full bg-surface-elevated overflow-hidden">
                  {barPct > 0 && (
                    <div
                      className={cn("h-full rounded-full transition-all duration-300", barColor)}
                      style={{ width: `${barPct}%` }}
                    />
                  )}
                </div>
                <span className="w-16 text-right text-[11px] font-mono text-foreground-secondary tabular-nums shrink-0">
                  {stage.status === "RUNNING"
                    ? "running..."
                    : durationMs > 0
                      ? formatDuration(durationMs)
                      : "—"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
