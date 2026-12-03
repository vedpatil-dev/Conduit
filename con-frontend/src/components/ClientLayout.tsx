"use client";

import React, { useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/Sidebar";
import { Topbar } from "@/components/Topbar";
import { AuthGuard } from "@/components/AuthGuard";
import { CommandPalette } from "@/components/shared/CommandPalette";
import { Toaster } from "@/components/ui/toast";
import { useSidebar } from "@/store/useSidebar";
import { cn } from "@/lib/utils";

// Coordinate the fixed sidebar offset, 56px header, command palette, and full-bleed workflow editor layout.
// Preserves AuthGuard wrapping around all public and protected routes without duplicating shell logic.
export function ClientLayout({ children }: { children: React.ReactNode }) {
  const { isExpanded } = useSidebar();
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const isAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/auth");

  const isEditorRoute = /^\/pipelines\/[^/]+\/editor/.test(pathname);

  if (isAuthRoute) {
    return (
      <AuthGuard>
        {children}
        <Toaster />
      </AuthGuard>
    );
  }

  return (
    <AuthGuard>
      <Sidebar />
      <div
        className={cn(
          "min-h-screen bg-background flex flex-col transition-all duration-180",
          isExpanded ? "md:ml-60" : "md:ml-16"
        )}
      >
        <Topbar onOpenCommandPalette={() => setPaletteOpen(true)} />
        <main
          className={cn(
            "flex-1 min-w-0",
            isEditorRoute ? "p-0 flex flex-col" : "px-4 py-5 md:px-7 md:py-7"
          )}
        >
          {children}
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <Toaster />
    </AuthGuard>
  );
}
