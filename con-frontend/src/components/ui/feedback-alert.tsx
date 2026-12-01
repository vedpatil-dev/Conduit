"use client";

import React from "react";
import { CheckCircle2, AlertTriangle, X, Info } from "lucide-react";
import { cn } from "@/lib/utils";

interface FeedbackAlertProps {
  message: string | null;
  type: "success" | "error" | "warning" | "info";
  onClose?: () => void;
  className?: string;
}

// Bind alert colors to semantic status variables so banners stay legible in both light and dark themes.
// Avoids mixing hardcoded Tailwind color scales with accent theme overrides.
export function FeedbackAlert({ message, type, onClose, className }: FeedbackAlertProps) {
  if (!message) return null;

  const styles = {
    success: {
      container: "text-status-success bg-status-success/10 border-status-success/25",
      icon: CheckCircle2,
    },
    error: {
      container: "text-status-error bg-status-error/10 border-status-error/25",
      icon: AlertTriangle,
    },
    warning: {
      container: "text-status-warning bg-status-warning/10 border-status-warning/25",
      icon: AlertTriangle,
    },
    info: {
      container: "text-status-running bg-status-running/10 border-status-running/25",
      icon: Info,
    },
  }[type];

  const Icon = styles.icon;

  return (
    <div
      role={type === "error" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-2.5 text-[13px] font-medium px-3.5 py-2.5 rounded-lg border w-full",
        styles.container,
        className
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1 text-left text-foreground">{message}</span>
      {onClose && (
        <button
          onClick={onClose}
          type="button"
          aria-label="Dismiss message"
          className="ml-auto p-1 rounded-md text-foreground-secondary hover:text-foreground hover:bg-surface-hover transition-colors shrink-0 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
