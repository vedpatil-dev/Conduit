"use client";

import React from "react";

interface StatusDistributionCardProps {
  passed: number;
  failed: number;
  active: number;
  cancelled: number;
  successRate: number;
  successRateDiff: number | null;
}

// Summarize execution status counts and 7-day pass-rate trend without inventing synthetic metrics.
// Gives operators an immediate proportional breakdown of healthy vs failing runs.
export function StatusDistributionCard({
  passed,
  failed,
  active,
  cancelled,
  successRate,
  successRateDiff,
}: StatusDistributionCardProps) {
  const total = passed + failed + active + cancelled;

  const segments = [
    { label: "Passed", count: passed, color: "bg-status-success", dot: "bg-status-success" },
    { label: "Failed", count: failed, color: "bg-status-error", dot: "bg-status-error" },
    { label: "Active", count: active, color: "bg-status-running", dot: "bg-status-running" },
    { label: "Cancelled", count: cancelled, color: "bg-status-skipped", dot: "bg-status-skipped" },
  ];

  return (
    <div className="rounded-lg border border-border bg-surface p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Status Distribution</h2>
          <p className="text-xs text-foreground-muted mt-0.5">
            {total} total execution{total === 1 ? "" : "s"}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold text-foreground tabular-nums">{successRate}%</p>
          <p className="text-[11px] font-mono text-foreground-muted">
            {successRateDiff === null
              ? "pass rate"
              : `${successRateDiff >= 0 ? `+${successRateDiff}%` : `${successRateDiff}%`} vs prior 7d`}
          </p>
        </div>
      </div>

      <div className="h-2.5 w-full rounded-full bg-surface-elevated overflow-hidden flex">
        {total === 0 ? (
          <div className="h-full w-full bg-surface-elevated" />
        ) : (
          segments.map((seg) =>
            seg.count > 0 ? (
              <div
                key={seg.label}
                className={`${seg.color} h-full transition-all duration-300`}
                style={{ width: `${(seg.count / total) * 100}%` }}
                title={`${seg.label}: ${seg.count}`}
              />
            ) : null
          )
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
          return (
            <div
              key={seg.label}
              className="flex items-center justify-between rounded-md border border-border-subtle bg-background/60 px-3 py-2"
            >
              <span className="flex items-center gap-2 text-xs text-foreground-secondary">
                <span className={`size-2 rounded-full ${seg.dot}`} />
                {seg.label}
              </span>
              <span className="text-xs font-mono font-medium text-foreground tabular-nums">
                {seg.count}{" "}
                <span className="text-foreground-muted">({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
