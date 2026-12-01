import type { Pipeline } from "./pipelines";
import type { Run } from "./runs";

export interface PipelineHealthStat {
  id: string;
  name: string;
  rate: number | null;
  totalRuns: number;
}

export interface DashboardMetrics {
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
}

const MS_PER_DAY = 86_400_000;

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
  const pipelineStats = pipelines.slice(0, 5).map((pipeline) => {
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

  return {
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
  };
}
