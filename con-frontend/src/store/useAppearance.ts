"use client";

import { create } from "zustand";
import {
  ACCENT_STORAGE_KEY,
  COMPACT_LOGS_STORAGE_KEY,
  DEFAULT_ACCENT,
  isValidAccent,
  type AccentTheme,
} from "@/lib/theme";

interface AppearanceState {
  accent: AccentTheme;
  compactLogs: boolean;
  hydrated: boolean;
  setAccent: (accent: AccentTheme) => void;
  setCompactLogs: (compact: boolean) => void;
  hydrate: () => void;
}

function applyAccentAttribute(accent: AccentTheme) {
  // Synchronize the root data-accent attribute so CSS custom properties switch atomically across all components.
  // Keeps accent theming independent of Tailwind dark/light class toggles.
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-accent", accent);
  }
}

export const useAppearance = create<AppearanceState>((set) => ({
  accent: DEFAULT_ACCENT,
  compactLogs: false,
  hydrated: false,

  setAccent: (accent) => {
    applyAccentAttribute(accent);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
      } catch {
        // Ignore storage write failures in restricted browser modes
      }
    }
    set({ accent });
  },

  setCompactLogs: (compactLogs) => {
    // Persist terminal density preference locally so operators keep their preferred log spacing across sessions.
    // Avoids extra backend profile calls since log density is a pure client-side preference.
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(COMPACT_LOGS_STORAGE_KEY, String(compactLogs));
      } catch {
        // Ignore storage write failures in restricted browser modes
      }
    }
    set({ compactLogs });
  },

  hydrate: () => {
    // Restore saved accent and log density on client mount without causing SSR hydration mismatches.
    // Ensures invalid or missing localStorage entries fall back cleanly to the default Indigo accent.
    if (typeof window === "undefined") {
      return;
    }
    let nextAccent: AccentTheme = DEFAULT_ACCENT;
    let nextCompact = false;
    try {
      const storedAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
      if (storedAccent && isValidAccent(storedAccent)) {
        nextAccent = storedAccent;
      }
      nextCompact = window.localStorage.getItem(COMPACT_LOGS_STORAGE_KEY) === "true";
    } catch {
      // Ignore storage read failures
    }
    applyAccentAttribute(nextAccent);
    set({ accent: nextAccent, compactLogs: nextCompact, hydrated: true });
  },
}));
