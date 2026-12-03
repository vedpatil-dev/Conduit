"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: "default" | "success" | "error" | "running";
  pulse?: boolean;
  className?: string;
}

// Keep operational metric cards compact and information-dense with tabular numerals and optional status indicators.
// Prevents oversized SaaS hero cards while keeping key CI/CD health figures scannable at a glance.
export function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
  tone = "default",
  pulse = false,
  className,
}: MetricCardProps) {
  const iconTone = {
    default: "text-foreground-muted bg-surface-elevated border-border-subtle",
    success: "text-status-success bg-status-success/10 border-status-success/25",
    error: "text-status-error bg-status-error/10 border-status-error/25",
    running: "text-status-running bg-status-running/10 border-status-running/25",
  }[tone];

  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-surface p-4 flex flex-col justify-between gap-3",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground-secondary">{label}</span>
        {Icon && (
          <span
            className={cn(
              "inline-flex items-center justify-center size-7 rounded-md border shrink-0",
              iconTone
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {value}
          </span>
          {pulse && (
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-status-running opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-status-running" />
            </span>
          )}
        </div>
        {subtitle && (
          <span className="text-xs text-foreground-muted font-mono truncate">{subtitle}</span>
        )}
      </div>
    </div>
  );
}
