"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";

// Render a concise error boundary recovery view using semantic error and surface design tokens.
// Removes decorative oversized typography while offering immediate retry and dashboard navigation.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[65vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 text-center space-y-4">
        <div className="mx-auto size-11 rounded-lg bg-status-error/10 border border-status-error/25 text-status-error flex items-center justify-center">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-mono uppercase tracking-wider text-foreground-muted">
            500 · Unexpected Error
          </p>
          <h2 className="text-lg font-semibold text-foreground">
            Something went wrong
          </h2>
          <p className="text-[13px] text-foreground-secondary leading-relaxed">
            An unexpected rendering error occurred. Retry this view or return to the overview.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button onClick={() => reset()} className="gap-1.5">
            <RotateCw className="h-3.5 w-3.5" />
            Try Again
          </Button>
          <Button asChild variant="outline" className="gap-1.5">
            <Link href="/dashboard">
              <ArrowLeft className="h-3.5 w-3.5" />
              Overview
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
