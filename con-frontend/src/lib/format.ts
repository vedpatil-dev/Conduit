/**
 * Format millisecond durations into concise human-readable strings for execution tables and stage cards.
 * Keeps timing units consistent across Dashboard, Pipelines, Executions, and Run Details.
 */
export function formatDuration(ms?: number | null): string {
  if (!ms || ms <= 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

/**
 * Format an ISO timestamp into a compact relative age string (e.g., "4m ago", "2h ago").
 * Falls back to a short calendar date for timestamps older than 24 hours.
 */
export function formatRelativeTime(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * Format an ISO timestamp as a concise short date ("Dec 1, 2026") for tables and metadata cards.
 * Returns an em dash when timestamps are absent or unparseable.
 */
export function formatShortDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Format an ISO timestamp with both date and time for execution inspection and audit headers.
 * Keeps run timestamps scannable in monospace metadata strips.
 */
export function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * Strip common Git hosting prefixes so repository identifiers fit cleanly inside dense table cells.
 * Preserves SSH and custom self-hosted Git URLs intact beyond protocol trimming.
 */
export function formatRepoDisplay(repoUrl?: string | null): string {
  if (!repoUrl) return "";
  return repoUrl
    .replace(/^https?:\/\/(github\.com|gitlab\.com|bitbucket\.org)\//, "")
    .replace(/^https?:\/\//, "")
    .replace(/\.git$/, "");
}
