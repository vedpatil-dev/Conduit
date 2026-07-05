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
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="border rounded-xl bg-card flex flex-col items-center justify-center py-20 px-6 text-center shadow-sm">
      <div className="h-12 w-12 rounded-full bg-primary/5 text-muted-foreground/50 flex items-center justify-center mb-4 border border-border/50">
        <Icon className="h-6 w-6 text-muted-foreground/60" />
      </div>
      <h3 className="text-lg font-semibold text-foreground mb-1">{title}</h3>
      <p className="text-sm text-muted-foreground mb-6 max-w-md leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button className="gap-2 shrink-0" onClick={onAction}>
          <Plus className="h-4 w-4" />
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
