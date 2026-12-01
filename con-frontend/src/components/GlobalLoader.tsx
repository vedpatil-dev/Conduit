"use client";

import React, { useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { ConduitLogo } from "@/components/ConduitLogo";

const emptySubscribe = () => () => {};

// Display a minimal themed loading overlay only during initial SSR-to-client hydration.
// Uses useSyncExternalStore to avoid cascading renders while replacing the legacy brown loader-ball CSS.
const GlobalLoader = () => {
  const isServer = useSyncExternalStore(
    emptySubscribe,
    () => false,
    () => true
  );

  if (!isServer) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-background/90 backdrop-blur-sm">
      <div className="flex flex-col items-center gap-4">
        <ConduitLogo showWordmark size="lg" />
        <div className="flex items-center gap-2 text-xs font-mono text-foreground-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          <span>Initializing workspace...</span>
        </div>
      </div>
    </div>
  );
};

export default GlobalLoader;
