"use client";

import React, { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Container,
  Copy,
  GitBranch,
  GitFork,
  Hammer,
  Loader2,
  Rocket,
  Terminal,
  TestTube2,
  Trash2,
  XCircle,
} from "lucide-react";
import type { FlowNode } from "@/store/useWorkflowEditor";
import { useWorkflowEditor } from "@/store/useWorkflowEditor";
import { validateWorkflowNode } from "@/lib/workflow-adapter";
import type { RunStatus } from "@/lib/runs";
import { cn } from "@/lib/utils";

export interface WorkflowNodeExtraProps {
  executionStatus?: RunStatus;
  executionDuration?: string;
  readOnly?: boolean;
}

function StageCategoryIcon({
  stageType,
  category,
}: {
  stageType: FlowNode["data"]["stageType"];
  category?: FlowNode["data"]["category"];
}) {
  if (category === "source") {
    return <GitBranch className="h-3.5 w-3.5 text-primary" />;
  }
  if (stageType === "CONDITION" || category === "control") {
    return <GitFork className="h-3.5 w-3.5 text-primary" />;
  }
  switch (stageType) {
    case "BUILD":
      return <Hammer className="h-3.5 w-3.5 text-primary" />;
    case "TEST":
      return <TestTube2 className="h-3.5 w-3.5 text-primary" />;
    case "DEPLOY":
      return <Rocket className="h-3.5 w-3.5 text-primary" />;
    default:
      return <Terminal className="h-3.5 w-3.5 text-primary" />;
  }
}

function ExecutionStatusIcon({ status }: { status?: RunStatus }) {
  if (!status) return null;
  if (status === "PASSED") return <CheckCircle2 className="h-3.5 w-3.5 text-status-success" />;
  if (status === "FAILED") return <XCircle className="h-3.5 w-3.5 text-status-error" />;
  if (status === "RUNNING") return <Loader2 className="h-3.5 w-3.5 text-status-running animate-spin" />;
  if (status === "CANCELLED") return <Ban className="h-3.5 w-3.5 text-status-skipped" />;
  return <Clock className="h-3.5 w-3.5 text-status-pending" />;
}

// Render each workflow stage as a uniform, compact card with input/output handles, validation state, and hover actions.
// Memoized so dragging one node does not re-render unaffected sibling nodes across the canvas.
export const WorkflowNode = memo(function WorkflowNode({
  id,
  data,
  selected,
}: NodeProps<FlowNode>) {
  const duplicateNode = useWorkflowEditor((s) => s.duplicateNode);
  const deleteNode = useWorkflowEditor((s) => s.deleteNode);
  const selectNode = useWorkflowEditor((s) => s.selectNode);

  const extra = data as FlowNode["data"] & WorkflowNodeExtraProps;
  const issues = validateWorkflowNode(id, data);
  const hasError = issues.length > 0;
  const execStatus = extra.executionStatus;

  const statusBorder =
    execStatus === "RUNNING"
      ? "border-status-running shadow-[0_0_0_2px_rgba(59,130,246,0.2)]"
      : execStatus === "PASSED"
        ? "border-status-success/60"
        : execStatus === "FAILED"
          ? "border-status-error/70"
          : selected
            ? "border-primary ring-2 ring-primary/25"
            : hasError
              ? "border-status-warning/70"
              : "border-border hover:border-foreground-muted";

  return (
    <div
      onClick={() => selectNode(id)}
      className={cn(
        "group relative w-[240px] rounded-xl border bg-surface p-3 shadow-xs transition-all duration-120",
        statusBorder
      )}
    >
      <Handle type="target" position={Position.Left} aria-label="Upstream dependency" />

      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="size-7 rounded-md bg-accent-soft border border-accent-border flex items-center justify-center shrink-0">
            <StageCategoryIcon stageType={data.stageType} category={data.category} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground truncate leading-tight">
              {data.name || "Untitled Stage"}
            </p>
            <p className="text-[10px] font-mono uppercase tracking-wider text-foreground-muted mt-0.5">
              {data.stageType}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasError && (
            <span
              title={issues.map((i) => i.message).join(" ")}
              className="text-status-warning"
            >
              <AlertCircle className="h-3.5 w-3.5" />
            </span>
          )}
          <ExecutionStatusIcon status={execStatus} />
          {!extra.readOnly && (
            <div className="hidden group-hover:flex items-center gap-0.5 bg-surface-elevated border border-border rounded-md p-0.5">
              <button
                type="button"
                aria-label="Duplicate node"
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateNode(id);
                }}
                className="p-1 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover cursor-pointer"
              >
                <Copy className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label="Delete node"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNode(id);
                }}
                className="p-1 rounded text-foreground-muted hover:text-status-error hover:bg-status-error/10 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Display the condition predicate on CONDITION nodes and the shell command on execution stages. */}
      {/* Lets operators inspect branch logic directly on the canvas before opening the inspector. */}
      <div className="mt-2.5 rounded-md border border-border-subtle bg-surface-elevated/70 px-2 py-1.5">
        <p className="text-[11px] font-mono text-foreground-secondary truncate">
          {data.stageType === "CONDITION"
            ? data.condition
              ? `if: ${data.condition}`
              : "if: <empty condition>"
            : data.command
              ? `$ ${data.command}`
              : "$ <empty command>"}
        </p>
      </div>

      {/* Surface stage-level container image or target architecture pills directly on canvas cards. */}
      {/* Helps operators verify heterogeneous polyglot stages at a glance without clicking every node. */}
      {data.stageType !== "CONDITION" && (data.dockerImage || data.dockerPlatform) && (
        <div className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded border border-border-subtle bg-background/70 px-1.5 py-0.5 text-[10px] font-mono text-foreground-muted">
          <Container className="h-2.5 w-2.5 shrink-0 text-primary" />
          <span className="truncate">
            {[data.dockerImage, data.dockerPlatform].filter(Boolean).join(" · ")}
          </span>
        </div>
      )}

      {extra.executionDuration && (
        <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-foreground-muted">
          <span>{execStatus}</span>
          <span>{extra.executionDuration}</span>
        </div>
      )}

      <Handle type="source" position={Position.Right} aria-label="Downstream dependency" />
    </div>
  );
});
