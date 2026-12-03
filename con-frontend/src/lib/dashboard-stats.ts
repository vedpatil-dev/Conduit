import type { Pipeline } from "./pipelines.ts";
import type { Run } from "./runs.ts";

export interface PipelineHealthStat {
  id: string;
  name: string;
  rate: number | null;
  totalRuns: number;
}

export interface DailyActivityPoint {
  dateKey: string;
  label: string;
  passed: number;
  failed: number;
  cancelled: number;
  active: number;
  total: number;
}

export interface DashboardMetrics {
  totalPipelines: number;
  passedCount: number;
  failedCount: number;
  cancelledCount: number;
  runsTodayCount: number;
  runsDiff: number;
  successRate: number;
  successRateDiff: number | null;
  avgDuration: number;
  activeRuns: Run[];
  activeCount: number;
  queuedCount: number;
  liveRun: Run | undefined;
  pipelineStats: PipelineHealthStat[];
  dailyActivity: DailyActivityPoint[];
}

const MS_PER_DAY = 86_400_000;

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Compute dashboard execution metrics using calendar-day and 7-day rolling windows.
 * Extracted into a pure helper so edge cases (DST days, zero-run pipelines, empty priors) are unit-tested cleanly.
 */
export function computeDashboardMetrics(
  pipelines: Pipeline[],
  runs: Run[],
  now: Date = new Date()
): DashboardMetrics {
  // Use local calendar midnight dates rather than subtracting 86400000ms so DST transitions never misclassify yesterday's runs.
  // Compares today's run count accurately against the previous calendar day.
  const todayStr = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toDateString();
  const yesterdayStr = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();

  const runsTodayCount = runs.filter((run) => {
    const d = new Date(run.startedAt);
    return !Number.isNaN(d.getTime()) && d.toDateString() === todayStr;
  }).length;

  const runsYesterdayCount = runs.filter((run) => {
    const d = new Date(run.startedAt);
    return !Number.isNaN(d.getTime()) && d.toDateString() === yesterdayStr;
  }).length;

  const runsDiff = runsTodayCount - runsYesterdayCount;

  const passedCount = runs.filter((r) => r.status === "PASSED").length;
  const failedCount = runs.filter((r) => r.status === "FAILED").length;
  const cancelledCount = runs.filter((r) => r.status === "CANCELLED").length;

  const completedRuns = runs.filter((r) => r.status === "PASSED" || r.status === "FAILED");
  const passedRunsCount = completedRuns.filter((r) => r.status === "PASSED").length;
  const successRate = completedRuns.length > 0 ? Math.round((passedRunsCount / completedRuns.length) * 100) : 0;

  // Compare the trailing 7-day window against the preceding 7-day window instead of comparing all-time against older runs.
  // Returns null when the prior 7-day window has no completed runs so the UI avoids misleading diffs.
  const nowMs = now.getTime();
  const lastWeekStartMs = nowMs - 7 * MS_PER_DAY;
  const prevWeekStartMs = nowMs - 14 * MS_PER_DAY;

  const recentCompleted = completedRuns.filter((r) => {
    const t = new Date(r.startedAt).getTime();
    return t >= lastWeekStartMs && t <= nowMs;
  });
  const priorCompleted = completedRuns.filter((r) => {
    const t = new Date(r.startedAt).getTime();
    return t >= prevWeekStartMs && t < lastWeekStartMs;
  });

  let successRateDiff: number | null = null;
  if (recentCompleted.length > 0 && priorCompleted.length > 0) {
    const recentRate = Math.round(
      (recentCompleted.filter((r) => r.status === "PASSED").length / recentCompleted.length) * 100
    );
    const priorRate = Math.round(
      (priorCompleted.filter((r) => r.status === "PASSED").length / priorCompleted.length) * 100
    );
    successRateDiff = recentRate - priorRate;
  }

  const runsWithDuration = completedRuns.filter((r) => r.durationMs > 0);
  const avgDuration =
    runsWithDuration.length > 0
      ? Math.round(runsWithDuration.reduce((acc, r) => acc + r.durationMs, 0) / runsWithDuration.length)
      : 0;

  const activeRuns = runs.filter((r) => r.status === "RUNNING" || r.status === "QUEUED");
  const activeCount = activeRuns.length;
  const queuedCount = runs.filter((r) => r.status === "QUEUED").length;
  const liveRun = activeRuns[0] || runs[0];

  // Report null pass rate for pipelines with zero completed runs instead of falsely displaying 100%.
  // Gives operators an accurate distinction between untested pipelines and 100%-passing ones.
  const pipelineStats = pipelines.slice(0, 6).map((pipeline) => {
    const pipeRuns = runs.filter((r) => r.pipelineId === pipeline.id);
    const pipeCompleted = pipeRuns.filter((r) => r.status === "PASSED" || r.status === "FAILED");
    const pipePassed = pipeCompleted.filter((r) => r.status === "PASSED").length;
    const rate = pipeCompleted.length > 0 ? Math.round((pipePassed / pipeCompleted.length) * 100) : null;
    return {
      id: pipeline.id,
      name: pipeline.name,
      rate,
      totalRuns: pipeRuns.length,
    };
  });

  // Aggregate real runs over the trailing 7 local calendar days so activity charts display genuine execution history.
  // Keeps every day bucket populated even when zero runs occurred on a given day.
  const dayBuckets = new Map<string, DailyActivityPoint>();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = toLocalDayKey(d);
    const label = d.toLocaleDateString("en-US", { weekday: "short" });
    dayBuckets.set(key, {
      dateKey: key,
      label,
      passed: 0,
      failed: 0,
      cancelled: 0,
      active: 0,
      total: 0,
    });
  }

  for (const run of runs) {
    const d = new Date(run.startedAt);
    if (Number.isNaN(d.getTime())) continue;
    const bucket = dayBuckets.get(toLocalDayKey(d));
    if (!bucket) continue;
    bucket.total += 1;
    if (run.status === "PASSED") bucket.passed += 1;
    else if (run.status === "FAILED") bucket.failed += 1;
    else if (run.status === "CANCELLED") bucket.cancelled += 1;
    else bucket.active += 1;
  }

  return {
    totalPipelines: pipelines.length,
    passedCount,
    failedCount,
    cancelledCount,
    runsTodayCount,
    runsDiff,
    successRate,
    successRateDiff,
    avgDuration,
    activeRuns,
    activeCount,
    queuedCount,
    liveRun,
    pipelineStats,
    dailyActivity: Array.from(dayBuckets.values()),
  };
}
