"use client";

import React, { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

const GlobalLoader = () => {
  // Use useSyncExternalStore instead of setState inside useEffect to detect client hydration without triggering cascading renders.
  // Eliminates react-hooks/set-state-in-effect lint failures while preserving the SSR-to-client overlay behavior.
  const isServer = useSyncExternalStore(
    emptySubscribe,
    () => false,
    () => true
  );

  if (!isServer) return null;

  return (
    <div className="fixed inset-0 z-9999 flex items-center justify-center bg-transparent backdrop-blur-md transition-all duration-300">
      <div className="flex flex-col items-center gap-6">
        <span className="loader-ball scale-125"></span>
        <p className="text-sm font-bold tracking-widest uppercase animate-pulse text-(--loader-text) drop-shadow-sm">
          Please wait...
        </p>
      </div>
    </div>
  );
};

export default GlobalLoader;
