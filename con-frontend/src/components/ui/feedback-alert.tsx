"use client";

import React from "react";
import { Check, AlertTriangle, X, Info } from "lucide-react";
import { cn } from "@/lib/utils";

interface FeedbackAlertProps {
  message: string | null;
  type: "success" | "error" | "warning" | "info";
  onClose?: () => void;
}

export function FeedbackAlert({ message, type, onClose }: FeedbackAlertProps) {
  if (!message) return null;

  const styles = {
    success: {
      container: "text-green-600 dark:text-green-400 bg-green-500/10 border-green-500/20",
      icon: Check,
    },
    error: {
      container: "text-destructive bg-destructive/10 border-destructive/20 animate-in fade-in slide-in-from-top-2",
      icon: AlertTriangle,
    },
    warning: {
      container: "text-amber-600 dark:text-amber-500 bg-amber-500/10 border-amber-500/20",
      icon: AlertTriangle,
    },
    info: {
      container: "text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/20",
      icon: Info,
    },
  }[type];

  const Icon = styles.icon;

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-sm font-medium px-4 py-2.5 rounded-lg border w-full mb-4",
        styles.container
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1 text-left">{message}</span>
      {onClose && (
        <button
          onClick={onClose}
          type="button"
          className="ml-auto p-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 transition-colors shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
