"use client";

import { create } from "zustand";
import { SIDEBAR_STORAGE_KEY } from "@/lib/theme";

interface SidebarState {
  isExpanded: boolean;
  hydrated: boolean;
  toggle: () => void;
  setExpanded: (val: boolean) => void;
  hydrate: () => void;
}

function persistSidebar(val: boolean) {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(val));
    } catch {
      // Ignore storage write failures
    }
  }
}

export const useSidebar = create<SidebarState>((set) => ({
  // Default the sidebar to expanded on desktop so workspace navigation labels are immediately discoverable.
  // Persisted state is restored on mount so user collapse preferences survive reloads.
  isExpanded: true,
  hydrated: false,

  toggle: () =>
    set((state) => {
      const next = !state.isExpanded;
      persistSidebar(next);
      return { isExpanded: next };
    }),

  setExpanded: (val) => {
    persistSidebar(val);
    set({ isExpanded: val });
  },

  hydrate: () => {
    // Read persisted sidebar collapse preference on the client after hydration to prevent SSR markup mismatches.
    // Keeps expanded/collapsed state synchronized between sidebar toggle and settings preferences.
    if (typeof window === "undefined") {
      return;
    }
    try {
      const stored = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (stored === "true" || stored === "false") {
        set({ isExpanded: stored === "true", hydrated: true });
        return;
      }
    } catch {
      // Ignore storage read failures
    }
    set({ hydrated: true });
  },
}));
