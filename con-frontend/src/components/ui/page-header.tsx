"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  children?: React.ReactNode;
  onBack?: () => void;
}

// Enforce consistent 24px title hierarchy, muted subtitle, and right-aligned action slot on every screen.
// Eliminates per-page header drift and gives nested detail views a uniform back affordance.
export function PageHeader({
  title,
  description,
  icon: Icon,
  children,
  onBack,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 mb-6 border-b border-border">
      <div className="flex items-start gap-3 min-w-0">
        {onBack && (
          <Button
            onClick={onBack}
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Go back"
            className="mt-0.5 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground flex items-center gap-2.5 leading-tight">
            {Icon && (
              <span className="inline-flex items-center justify-center size-7 rounded-md bg-accent-soft border border-accent-border text-primary shrink-0">
                <Icon className="h-4 w-4" />
              </span>
            )}
            <span className="truncate">{title}</span>
          </h1>
          {description && (
            <div className="text-[13px] text-foreground-secondary mt-1">
              {description}
            </div>
          )}
        </div>
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:ml-auto">
          {children}
        </div>
      )}
    </div>
  );
}
