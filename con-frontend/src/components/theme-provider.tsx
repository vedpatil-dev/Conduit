"use client";

import * as React from "react";
import { useEffect } from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { useAppearance } from "@/store/useAppearance";
import { useSidebar } from "@/store/useSidebar";

export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  const hydrateAppearance = useAppearance((s) => s.hydrate);
  const hydrateSidebar = useSidebar((s) => s.hydrate);

  // Hydrate persisted accent theme, log density, and sidebar state once on client mount.
  // Avoids SSR markup mismatches while keeping user interface preferences synchronized across reloads.
  useEffect(() => {
    hydrateAppearance();
    hydrateSidebar();
  }, [hydrateAppearance, hydrateSidebar]);

  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
      {...props}
    >
      {children}
    </NextThemesProvider>
  );
}
