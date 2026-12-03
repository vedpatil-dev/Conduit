import React from "react";
import { Loader2 } from "lucide-react";

// Provide a clean route-level loading fallback aligned with Conduit surface tokens.
// Replaces legacy loader-ball animation removed from globals.css.
export default function Loading() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-4 py-2.5 text-xs font-medium text-foreground-secondary shadow-xs">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        <span>Loading view...</span>
      </div>
    </div>
  );
}
