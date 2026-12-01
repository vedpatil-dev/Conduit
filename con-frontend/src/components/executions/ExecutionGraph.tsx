"use client";

import React from "react";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Hammer,
  Loader2,
  Rocket,
  Terminal,
  TestTube2,
  XCircle,
} from "lucide-react";
import type { Pipeline } from "@/lib/pipelines";
import type { RunStatus, StageResult } from "@/lib/runs";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ExecutionNode {
  id: string;
  label: string;
  command: string;
  type?: string;
}

interface ExecutionGraphProps {
  pipeline: Pipeline;
  stageResults?: StageResult[];
  selectedStageId?: string | null;
  onSelectStage?: (stageId: string | null) => void;
}

function buildExecutionNodes(
  pipeline: Pipeline,
  stageResults?: StageResult[]
): ExecutionNode[] {
  // Prefer persisted stageResults when inspecting a historical or live run so actual executed steps are shown.
  // Falls back to pipeline stages, freestyle build steps, or parsed script/ConduitFile stages on pipeline detail views.
  if (stageResults && stageResults.length > 0) {
    return stageResults.map((sr) => ({
      id: sr.stageId,
      label: sr.stageName,
      command: sr.command,
    }));
  }

  if (pipeline.stages && pipeline.stages.length > 0) {
    const list: ExecutionNode[] = [];
    if (pipeline.repoUrl) {
      list.push({
        id: "ph-checkout",
        label: "Checkout",
        command: `git checkout ${pipeline.branch || "main"} (${pipeline.repoUrl})`,
      });
    }
    [...pipeline.stages]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .forEach((s, idx) => {
        list.push({
          id: s.id || `stage-${idx}`,
          label: s.name,
          command: s.command,
          type: s.type,
        });
      });
    return list;
  }

  if (pipeline.buildSteps && pipeline.buildSteps.length > 0) {
    const list: ExecutionNode[] = [];
    if (pipeline.repoUrl) {
      list.push({
        id: "ph-checkout",
        label: "Checkout",
        command: `git checkout ${pipeline.branch || "main"} (${pipeline.repoUrl})`,
      });
    }
    [...pipeline.buildSteps]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .forEach((step, idx) => {
        list.push({
          id: step.id || `step-${idx}`,
          label: step.name || `Step ${idx + 1}`,
          command: step.command,
        });
      });
    return list;
  }

  if (pipeline.definitionType === "CONDUIT_FILE") {
    const filePath = pipeline.conduitFilePath || "ConduitFile";
    const list: ExecutionNode[] = [];
    if (pipeline.repoUrl) {
      list.push({
        id: "ph-checkout",
        label: "Checkout",
        command: `git clone -b ${pipeline.branch || "main"} ${pipeline.repoUrl}`,
      });
    }
    list.push(
      { id: "ph-parse", label: `Parse ${filePath}`, command: `read ${filePath}` },
      { id: "ph-build", label: "Build", command: "./build.sh", type: "BUILD" },
      { id: "ph-test", label: "Test", command: "./test.sh", type: "TEST" },
      { id: "ph-deploy", label: "Deploy", command: "./deploy.sh", type: "DEPLOY" }
    );
    return list;
  }

  if (pipeline.definitionType === "SCRIPT" && pipeline.script) {
    const list: ExecutionNode[] = [];
    if (pipeline.repoUrl) {
      list.push({
        id: "ph-checkout",
        label: "Checkout",
        command: `git clone -b ${pipeline.branch || "main"} ${pipeline.repoUrl}`,
      });
    }
    let parsedDeclarative = false;
    if (pipeline.script.includes("pipeline") && pipeline.script.includes("stage")) {
      const regex =
        /stage\s*\(\s*['"](.*?)['"]\s*\)\s*\{[\s\S]*?steps\s*\{([\s\S]*?)\}(?=\s*\}|\s*stage)/g;
      let match: RegExpExecArray | null;
      let idx = 1;
      while ((match = regex.exec(pipeline.script)) !== null) {
        list.push({
          id: `ph-script-${idx}`,
          label: match[1].trim(),
          command: match[2].trim(),
        });
        idx += 1;
        parsedDeclarative = true;
      }
    }
    if (!parsedDeclarative) {
      const lines = pipeline.script
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));
      lines.forEach((line, idx) => {
        list.push({
          id: `ph-script-${idx}`,
          label: `Step ${idx + 1}`,
          command: line,
        });
      });
    }
    list.push({ id: "ph-finalize", label: "Finalize", command: "echo 'Pipeline complete'" });
    return list;
  }

  return [];
}

function getStageIcon(status?: RunStatus, type?: string) {
  if (status === "PASSED") return <CheckCircle2 className="h-4 w-4 text-status-success" />;
  if (status === "FAILED") return <XCircle className="h-4 w-4 text-status-error" />;
  if (status === "RUNNING") return <Loader2 className="h-4 w-4 text-status-running animate-spin" />;
  if (status === "CANCELLED") return <Ban className="h-4 w-4 text-status-skipped" />;
  if (status === "QUEUED") return <Clock className="h-4 w-4 text-status-pending" />;

  switch (type) {
    case "BUILD":
      return <Hammer className="h-4 w-4 text-foreground-muted" />;
    case "TEST":
      return <TestTube2 className="h-4 w-4 text-foreground-muted" />;
    case "DEPLOY":
      return <Rocket className="h-4 w-4 text-foreground-muted" />;
    default:
      return <Terminal className="h-4 w-4 text-foreground-muted" />;
  }
}

// Render an interactive, theme-aware horizontal execution graph using CSS variables instead of hardcoded light SVG gradients.
// Supports clicking any stage node to filter live logs and timeline views on execution monitoring pages.
export function ExecutionGraph({
  pipeline,
  stageResults,
  selectedStageId,
  onSelectStage,
}: ExecutionGraphProps) {
  const nodes = buildExecutionNodes(pipeline, stageResults);

  if (nodes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/50 py-10 px-4 text-center">
        <Terminal className="h-5 w-5 text-foreground-muted mb-2" />
        <p className="text-xs text-foreground-secondary">
          No stages or build steps defined yet. Add steps or open the Visual Editor to design the flow.
        </p>
      </div>
    );
  }

  const getResult = (nodeId: string) =>
    stageResults?.find((sr) => sr.stageId === nodeId);

  return (
    <div className="overflow-x-auto pb-1">
      <div className="inline-flex items-center gap-2 min-w-full py-1">
        {nodes.map((node, index) => {
          const result = getResult(node.id);
          const status = result?.status;
          const isSelected = selectedStageId === node.id;
          const durationMs =
            result?.startedAt && result?.finishedAt
              ? new Date(result.finishedAt).getTime() -
                new Date(result.startedAt).getTime()
              : undefined;

          const cardTone =
            status === "PASSED"
              ? "border-status-success/35 bg-status-success/5"
              : status === "FAILED"
                ? "border-status-error/40 bg-status-error/5"
                : status === "RUNNING"
                  ? "border-status-running/50 bg-status-running/8"
                  : status === "CANCELLED"
                    ? "border-border bg-surface-elevated/60 opacity-75"
                    : "border-border bg-surface";

          const interactive = Boolean(onSelectStage);

          return (
            <React.Fragment key={node.id}>
              {index > 0 && (
                <div className="flex items-center shrink-0">
                  <div
                    className={cn(
                      "w-4 h-px",
                      getResult(nodes[index - 1].id)?.status === "PASSED"
                        ? "bg-status-success/60"
                        : getResult(nodes[index - 1].id)?.status === "FAILED"
                          ? "bg-status-error/60"
                          : "bg-border"
                    )}
                  />
                  <ArrowRight className="h-3.5 w-3.5 text-foreground-muted -ml-1" />
                </div>
              )}

              <button
                type="button"
                disabled={!interactive}
                onClick={() =>
                  onSelectStage?.(isSelected ? null : node.id)
                }
                className={cn(
                  "group relative flex flex-col gap-1.5 rounded-lg border p-3 text-left min-w-[190px] max-w-[230px] shrink-0 transition-all duration-120",
                  cardTone,
                  interactive
                    ? "cursor-pointer hover:border-primary/60"
                    : "cursor-default",
                  isSelected && "ring-2 ring-primary/40 border-primary"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center size-5 rounded bg-surface-elevated border border-border-subtle text-[10px] font-mono text-foreground-muted shrink-0">
                      {index + 1}
                    </span>
                    <span className="text-xs font-semibold text-foreground truncate">
                      {node.label}
                    </span>
                  </div>
                  <span className="shrink-0">{getStageIcon(status, node.type)}</span>
                </div>

                <div className="rounded bg-surface-elevated/80 border border-border-subtle px-2 py-1 text-[11px] font-mono text-foreground-secondary truncate">
                  $ {node.command || "—"}
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-foreground-muted pt-0.5">
                  <span className="uppercase tracking-wider">
                    {status || node.type || "STAGE"}
                  </span>
                  <span>
                    {status === "RUNNING"
                      ? "running..."
                      : durationMs !== undefined
                        ? formatDuration(durationMs)
                        : ""}
                  </span>
                </div>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
