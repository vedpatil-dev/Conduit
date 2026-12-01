"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, GitBranch, ExternalLink } from "lucide-react";
import type { Run } from "@/lib/runs";
import { RunStatusBadge } from "@/components/shared/StatusBadge";
import { formatDuration, formatRelativeTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface LiveRunCardProps {
  run: Run;
}

// Display the currently active or most recent execution with stage-by-stage progress pills.
// Links directly to the live terminal view for immediate log inspection.
export function LiveRunCard({ run }: LiveRunCardProps) {
  const isLive = run.status === "RUNNING" || run.status === "QUEUED";

  return (
    <div className="rounded-lg border border-border bg-surface p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="text-xs font-mono uppercase tracking-wider text-foreground-muted">
            {isLive ? "Live Execution" : "Latest Execution"}
          </span>
          <span className="text-sm font-semibold text-foreground truncate">
            {run.pipelineName}
          </span>
          <span className="text-xs font-mono text-foreground-muted">
            #{run.id.slice(0, 8)}
          </span>
          {run.branch && (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-mono text-foreground-secondary">
              <GitBranch className="h-3 w-3 text-foreground-muted" />
              {run.branch}
            </span>
          )}
          <RunStatusBadge status={run.status} />
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs text-foreground-muted font-mono">
            {formatRelativeTime(run.startedAt)}
          </span>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={`/pipelines/${run.pipelineId}/runs/${run.id}`}>
              Inspect
              <ExternalLink className="h-3 w-3" />
            </Link>
          </Button>
        </div>
      </div>

      {run.stageResults && run.stageResults.length > 0 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {run.stageResults.map((stage, idx) => {
            const isRunning = stage.status === "RUNNING";
            const isPassed = stage.status === "PASSED";
            const isFailed = stage.status === "FAILED";
            const duration =
              stage.finishedAt && stage.startedAt
                ? formatDuration(
                    new Date(stage.finishedAt).getTime() -
                      new Date(stage.startedAt).getTime()
                  )
                : isRunning
                  ? "running..."
                  : stage.status.toLowerCase();

            return (
              <React.Fragment key={stage.stageId || idx}>
                {idx > 0 && (
                  <ArrowRight className="h-3.5 w-3.5 text-foreground-muted shrink-0" />
                )}
                <div
                  className={cn(
                    "shrink-0 rounded-md border px-2.5 py-1.5 min-w-[110px]",
                    isPassed &&
                      "border-status-success/30 bg-status-success/8 text-foreground",
                    isFailed &&
                      "border-status-error/30 bg-status-error/8 text-foreground",
                    isRunning &&
                      "border-status-running/40 bg-status-running/10 text-foreground",
                    !isPassed &&
                      !isFailed &&
                      !isRunning &&
                      "border-border bg-surface-elevated text-foreground-secondary"
                  )}
                >
                  <div className="text-xs font-medium truncate max-w-[140px]">
                    {stage.stageName}
                  </div>
                  <div className="text-[10px] font-mono text-foreground-muted mt-0.5">
                    {duration}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-foreground-muted">
          No stages recorded for this execution.
        </p>
      )}
    </div>
  );
}
