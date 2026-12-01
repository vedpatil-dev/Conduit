"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useToastStore, type ToastVariant } from "@/store/useToast";
import { cn } from "@/lib/utils";

const VARIANT_STYLES: Record<ToastVariant, { icon: typeof Info; accent: string }> = {
  default: { icon: Info, accent: "text-primary" },
  success: { icon: CheckCircle2, accent: "text-status-success" },
  error: { icon: AlertTriangle, accent: "text-status-error" },
  warning: { icon: AlertTriangle, accent: "text-status-warning" },
};

// Render non-blocking floating notifications anchored bottom-right above modals and editor panels.
// Gives immediate confirmation for saves, triggers, cancellations, and clipboard copies.
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
    >
      {toasts.map((item) => {
        const { icon: Icon, accent } = VARIANT_STYLES[item.variant];
        return (
          <div
            key={item.id}
            className={cn(
              "pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3 shadow-lg text-sm transition-all duration-150"
            )}
          >
            <Icon className={cn("h-4 w-4 mt-0.5 shrink-0", accent)} />
            <div className="flex-1 min-w-0">
              <p className="font-medium text-foreground leading-snug">{item.title}</p>
              {item.description && (
                <p className="text-xs text-foreground-secondary mt-0.5 leading-snug">
                  {item.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="p-0.5 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
