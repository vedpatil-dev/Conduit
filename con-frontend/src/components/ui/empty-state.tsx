"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";

interface EmptyStateProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryAction?: React.ReactNode;
}

// Render empty states on theme-aware surface tokens with clear hierarchy and optional primary action.
// Prevents stark blank panels when no pipelines, runs, or credentials exist yet.
export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryAction,
}: EmptyStateProps) {
  return (
    <div className="border border-border rounded-xl bg-surface flex flex-col items-center justify-center py-14 px-6 text-center">
      <div className="h-11 w-11 rounded-lg bg-surface-elevated border border-border text-foreground-muted flex items-center justify-center mb-4">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="text-base font-semibold text-foreground mb-1">{title}</h3>
      <p className="text-[13px] text-foreground-secondary mb-5 max-w-md leading-relaxed">
        {description}
      </p>
      {(actionLabel && onAction) || secondaryAction ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <Button className="gap-1.5" onClick={onAction}>
              <Plus className="h-4 w-4" />
              {actionLabel}
            </Button>
          )}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
