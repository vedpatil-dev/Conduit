export const ACCENT_THEMES = [
  "indigo",
  "blue",
  "emerald",
  "violet",
  "orange",
  "rose",
] as const;

export type AccentTheme = (typeof ACCENT_THEMES)[number];

export const THEME_MODES = ["light", "dark", "system"] as const;

export type ThemeMode = (typeof THEME_MODES)[number];

export const DEFAULT_ACCENT: AccentTheme = "indigo";

export const ACCENT_STORAGE_KEY = "conduit_accent";
export const SIDEBAR_STORAGE_KEY = "conduit_sidebar_expanded";
export const COMPACT_LOGS_STORAGE_KEY = "conduit_compact_logs";

export interface AccentMetadata {
  id: AccentTheme;
  label: string;
  lightSwatch: string;
  darkSwatch: string;
}

// Centralize accent metadata in one dependency-free map so settings, header pickers, and tests share identical swatches and labels.
// Keeps accent theme selection decoupled from DOM APIs and easy to verify in Node unit tests.
export const ACCENT_METADATA: Record<AccentTheme, AccentMetadata> = {
  indigo: {
    id: "indigo",
    label: "Indigo",
    lightSwatch: "#4F46E5",
    darkSwatch: "#6366F1",
  },
  blue: {
    id: "blue",
    label: "Blue",
    lightSwatch: "#2563EB",
    darkSwatch: "#3B82F6",
  },
  emerald: {
    id: "emerald",
    label: "Emerald",
    lightSwatch: "#059669",
    darkSwatch: "#10B981",
  },
  violet: {
    id: "violet",
    label: "Violet",
    lightSwatch: "#7C3AED",
    darkSwatch: "#8B5CF6",
  },
  orange: {
    id: "orange",
    label: "Orange",
    lightSwatch: "#EA580C",
    darkSwatch: "#F97316",
  },
  rose: {
    id: "rose",
    label: "Rose",
    lightSwatch: "#E11D48",
    darkSwatch: "#F43F5E",
  },
};

/**
 * Validate persisted or user-supplied accent values before applying them to the root DOM attribute.
 * Prevents unknown localStorage values from breaking CSS theme token resolution.
 */
export function isValidAccent(value: string): value is AccentTheme {
  return (ACCENT_THEMES as readonly string[]).includes(value);
}

/**
 * Validate theme mode identifiers used across next-themes controls and unit tests.
 * Ensures only supported light, dark, and system modes are persisted or rendered.
 */
export function isValidThemeMode(value: string): value is ThemeMode {
  return (THEME_MODES as readonly string[]).includes(value);
}
