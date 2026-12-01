"use client";

import React from "react";
import type { DailyActivityPoint } from "@/lib/dashboard-stats";
import { BarChart3 } from "lucide-react";

interface ExecutionActivityChartProps {
  data: DailyActivityPoint[];
  totalRuns: number;
}

// Render a 7-day stacked bar activity chart using real execution counts and semantic status variables.
// Avoids decorative placeholder charts by showing a clear empty message when no runs exist.
export function ExecutionActivityChart({ data, totalRuns }: ExecutionActivityChartProps) {
  const maxDayTotal = Math.max(1, ...data.map((d) => d.total));

  return (
    <div className="rounded-lg border border-border bg-surface p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Execution Activity</h2>
          <p className="text-xs text-foreground-muted mt-0.5">
            Run outcomes across the last 7 days
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-foreground-secondary">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-success" />
            Passed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-error" />
            Failed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-skipped" />
            Other
          </span>
        </div>
      </div>

      {totalRuns === 0 ? (
        <div className="flex flex-col items-center justify-center h-40 text-center border border-dashed border-border rounded-lg bg-background/50">
          <BarChart3 className="h-5 w-5 text-foreground-muted mb-2" />
          <p className="text-xs text-foreground-muted">
            No execution history recorded in the last 7 days.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-2 items-end h-40 pt-2">
          {data.map((day) => {
            const other = day.cancelled + day.active;
            const passedPct = (day.passed / maxDayTotal) * 100;
            const failedPct = (day.failed / maxDayTotal) * 100;
            const otherPct = (other / maxDayTotal) * 100;

            return (
              <div
                key={day.dateKey}
                title={`${day.dateKey}: ${day.passed} passed, ${day.failed} failed, ${other} other`}
                className="flex flex-col items-center gap-1.5 h-full justify-end group"
              >
                <span className="text-[10px] font-mono text-foreground-muted opacity-0 group-hover:opacity-100 transition-opacity tabular-nums">
                  {day.total}
                </span>
                <div className="w-full max-w-8 flex-1 flex flex-col justify-end rounded-t-sm overflow-hidden bg-surface-elevated/60">
                  {other > 0 && (
                    <div
                      className="w-full bg-status-skipped/70 transition-all duration-300"
                      style={{ height: `${Math.max(otherPct, 4)}%` }}
                    />
                  )}
                  {day.failed > 0 && (
                    <div
                      className="w-full bg-status-error transition-all duration-300"
                      style={{ height: `${Math.max(failedPct, 4)}%` }}
                    />
                  )}
                  {day.passed > 0 && (
                    <div
                      className="w-full bg-status-success transition-all duration-300"
                      style={{ height: `${Math.max(passedPct, 4)}%` }}
                    />
                  )}
                </div>
                <span className="text-[11px] font-mono text-foreground-muted">{day.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
