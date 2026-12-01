"use client";

import React from "react";
import {
  AlertCircle,
  Container,
  Copy,
  KeyRound,
  Link2Off,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { DOCKER_PLATFORM_PRESETS, type Pipeline } from "@/lib/pipelines";
import type { CredentialSummary } from "@/lib/credentials";
import { getCredentialEnvPreview } from "@/lib/pipeline-validation";
import {
  validateWorkflowNode,
  type WorkflowStageType,
  type WorkflowValidationIssue,
} from "@/lib/workflow-adapter";
import { useWorkflowEditor } from "@/store/useWorkflowEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface NodeInspectorProps {
  pipeline: Pipeline;
  credentials: CredentialSummary[];
  validationErrors: WorkflowValidationIssue[];
  readOnly?: boolean;
}

const STAGE_TYPE_OPTIONS: { value: WorkflowStageType; label: string }[] = [
  { value: "BUILD", label: "Build" },
  { value: "TEST", label: "Test" },
  { value: "DEPLOY", label: "Deploy" },
  { value: "CUSTOM", label: "Custom" },
  { value: "CONDITION", label: "Condition" },
];

const CONDITION_PRESETS = [
  "branch == 'main'",
  "branch != 'main'",
  "status == 'success'",
  "status == 'failure'",
  "always",
  "trigger == 'WEBHOOK'",
  "shell: test -f Dockerfile",
] as const;

const INHERIT_PLATFORM_VALUE = "__inherit__";

// Render properties, command editing, upstream dependency links, and runtime credential env references for the selected node.
// Shows pipeline summary and validation overview when no node is currently selected.
export function NodeInspector({
  pipeline,
  credentials,
  validationErrors,
  readOnly = false,
}: NodeInspectorProps) {
  const nodes = useWorkflowEditor((s) => s.nodes);
  const edges = useWorkflowEditor((s) => s.edges);
  const selectedNodeId = useWorkflowEditor((s) => s.selectedNodeId);
  const updateNodeData = useWorkflowEditor((s) => s.updateNodeData);
  const deleteNode = useWorkflowEditor((s) => s.deleteNode);
  const duplicateNode = useWorkflowEditor((s) => s.duplicateNode);
  const deleteEdge = useWorkflowEditor((s) => s.deleteEdge);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const boundCredentials = credentials.filter((c) =>
    pipeline.credentialIds?.includes(c.id)
  );

  if (!selectedNode) {
    return (
      <aside className="w-80 shrink-0 border-l border-border bg-surface flex flex-col h-full overflow-y-auto">
        <div className="p-4 border-b border-border flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-foreground-muted" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            Inspector
          </h2>
        </div>

        <div className="p-4 space-y-5 text-xs">
          <div className="rounded-lg border border-border-subtle bg-background/60 p-3.5 space-y-2">
            <p className="font-semibold text-foreground">{pipeline.name}</p>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Stages</span>
              <span className="font-mono">{nodes.length}</span>
            </div>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Connections</span>
              <span className="font-mono">{edges.length}</span>
            </div>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Execution</span>
              <span className="font-mono truncate max-w-[140px]">
                {pipeline.executionMode === "AGENT"
                  ? pipeline.agentLabels?.length
                    ? `Agent (${pipeline.agentLabels.join(",")})`
                    : "Remote Agent"
                  : "Local Runner"}
              </span>
            </div>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Runtime</span>
              <span className="font-mono truncate max-w-[140px]">
                {pipeline.dockerImage
                  ? `${pipeline.dockerImage}${pipeline.dockerPlatform ? ` (${pipeline.dockerPlatform})` : ""}`
                  : "Host shell"}
              </span>
            </div>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Git Auth</span>
              <span className="font-mono truncate max-w-[140px]">
                {credentials.find((c) => c.id === pipeline.gitCredentialId)?.name ||
                  "Public / None"}
              </span>
            </div>
            <div className="flex items-center justify-between text-foreground-secondary">
              <span>Validation</span>
              <span
                className={
                  validationErrors.length === 0
                    ? "font-mono text-status-success"
                    : "font-mono text-status-warning"
                }
              >
                {validationErrors.length === 0
                  ? "Ready"
                  : `${validationErrors.length} issue${validationErrors.length === 1 ? "" : "s"}`}
              </span>
            </div>
          </div>

          <p className="text-foreground-muted leading-relaxed">
            Select a stage node on the canvas to edit its name, stage category, shell command, and upstream dependencies.
          </p>
        </div>
      </aside>
    );
  }

  const nodeIssues = validateWorkflowNode(selectedNode.id, selectedNode.data);
  const upstreamEdges = edges.filter((e) => e.target === selectedNode.id);

  return (
    <aside className="w-80 shrink-0 border-l border-border bg-surface flex flex-col h-full overflow-hidden">
      <div className="p-4 border-b border-border flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            Stage Properties
          </h2>
          <p className="text-xs font-mono text-foreground-secondary truncate mt-0.5">
            {selectedNode.id}
          </p>
        </div>
        {!readOnly && (
          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Duplicate selected stage"
              onClick={() => duplicateNode(selectedNode.id)}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Delete selected stage"
              onClick={() => deleteNode(selectedNode.id)}
              className="text-foreground-muted hover:text-status-error hover:bg-status-error/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {nodeIssues.length > 0 && (
          <div className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 space-y-1">
            {nodeIssues.map((issue) => (
              <div
                key={issue.id}
                className="flex items-start gap-2 text-xs text-foreground"
              >
                <AlertCircle className="h-3.5 w-3.5 text-status-warning shrink-0 mt-0.5" />
                <span>{issue.message}</span>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Stage Name</label>
          <Input
            value={selectedNode.data.name}
            disabled={readOnly}
            onChange={(e) =>
              updateNodeData(selectedNode.id, { name: e.target.value })
            }
            placeholder="e.g. Build Docker Image"
            className="h-9 text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Stage Type</label>
          <Select
            value={selectedNode.data.stageType}
            disabled={readOnly}
            onValueChange={(v) => {
              const nextType = v as WorkflowStageType;
              updateNodeData(selectedNode.id, {
                stageType: nextType,
                ...(nextType === "CONDITION" && !selectedNode.data.condition
                  ? { condition: "branch == 'main'" }
                  : {}),
              });
            }}
          >
            <SelectTrigger className="h-9 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STAGE_TYPE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Swap the editor controls between Condition Expression presets and Shell/Docker fields based on StageType. */}
        {/* Prevents irrelevant container settings from cluttering Condition gate inspection. */}
        {selectedNode.data.stageType === "CONDITION" ? (
          <div className="space-y-2.5">
            <label className="text-xs font-medium text-foreground">
              Condition Expression
            </label>
            <textarea
              value={selectedNode.data.condition || ""}
              disabled={readOnly}
              onChange={(e) =>
                updateNodeData(selectedNode.id, { condition: e.target.value })
              }
              rows={3}
              spellCheck={false}
              placeholder="branch == 'main' && status == 'success'"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono text-foreground resize-y focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:opacity-60"
            />
            {!readOnly && (
              <div className="flex flex-wrap gap-1">
                {CONDITION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      updateNodeData(selectedNode.id, { condition: preset })
                    }
                    className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-mono text-foreground-secondary hover:border-primary hover:text-primary cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] text-foreground-muted leading-relaxed">
              Supports <code className="font-mono">branch</code>,{" "}
              <code className="font-mono">trigger</code>,{" "}
              <code className="font-mono">status</code>,{" "}
              <code className="font-mono">always</code>,{" "}
              <code className="font-mono">&&</code>/<code className="font-mono">||</code>, or{" "}
              <code className="font-mono">shell: &lt;cmd&gt;</code>. False checks skip downstream stages without failing the run.
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Shell Command</label>
              <textarea
                value={selectedNode.data.command}
                disabled={readOnly}
                onChange={(e) =>
                  updateNodeData(selectedNode.id, { command: e.target.value })
                }
                rows={6}
                spellCheck={false}
                placeholder="pnpm test"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono text-foreground resize-y focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:opacity-60"
              />
              <p className="text-[11px] text-foreground-muted">
                Executed inside the pipeline workspace directory via shell.
              </p>
            </div>

            {/* Allow overriding container image and CPU architecture per stage for polyglot monorepo workflows. */}
            {/* Blank values fall back cleanly to the pipeline's top-level Docker runtime configuration. */}
            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center gap-1.5">
                <Container className="h-3.5 w-3.5 text-foreground-muted" />
                <span className="text-xs font-medium text-foreground">
                  Container Override (Optional)
                </span>
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-foreground-secondary">
                  Stage Docker Image
                </label>
                <Input
                  value={selectedNode.data.dockerImage || ""}
                  disabled={readOnly}
                  onChange={(e) =>
                    updateNodeData(selectedNode.id, { dockerImage: e.target.value })
                  }
                  placeholder={pipeline.dockerImage || "Inherit pipeline default"}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-foreground-secondary">
                  Target Platform
                </label>
                <Select
                  value={selectedNode.data.dockerPlatform || INHERIT_PLATFORM_VALUE}
                  disabled={readOnly}
                  onValueChange={(v) =>
                    updateNodeData(selectedNode.id, {
                      dockerPlatform: v === INHERIT_PLATFORM_VALUE ? "" : v,
                    })
                  }
                >
                  <SelectTrigger className="h-8 w-full font-mono text-xs">
                    <SelectValue placeholder="Inherit pipeline default" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={INHERIT_PLATFORM_VALUE} className="text-xs">
                      {pipeline.dockerPlatform
                        ? `Inherit (${pipeline.dockerPlatform})`
                        : "Inherit pipeline default"}
                    </SelectItem>
                    {DOCKER_PLATFORM_PRESETS.map((preset) => (
                      <SelectItem
                        key={preset.value}
                        value={preset.value}
                        className="font-mono text-xs"
                      >
                        {preset.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        )}

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">
              Upstream Dependencies
            </span>
            <span className="text-[11px] font-mono text-foreground-muted">
              {upstreamEdges.length}
            </span>
          </div>
          {upstreamEdges.length === 0 ? (
            <p className="text-[11px] text-foreground-muted">
              No upstream stages connected. Connect from another stage&apos;s right handle.
            </p>
          ) : (
            <div className="space-y-1.5">
              {upstreamEdges.map((edge) => {
                const sourceNode = nodes.find((n) => n.id === edge.source);
                return (
                  <div
                    key={edge.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-background/60 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate text-foreground-secondary">
                      {sourceNode?.data.name || edge.source}
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        aria-label="Disconnect upstream stage"
                        onClick={() => deleteEdge(edge.id)}
                        className="p-1 rounded text-foreground-muted hover:text-status-error hover:bg-status-error/10 cursor-pointer shrink-0"
                      >
                        <Link2Off className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-foreground-muted" />
            <span className="text-xs font-medium text-foreground">
              Available Credential Env Vars
            </span>
          </div>
          {boundCredentials.length === 0 ? (
            <p className="text-[11px] text-foreground-muted">
              No credentials bound to this pipeline.
            </p>
          ) : (
            <div className="space-y-1.5">
              {boundCredentials.map((cred) => (
                <div
                  key={cred.id}
                  className="rounded-md border border-border-subtle bg-background/60 px-2.5 py-1.5"
                >
                  <p className="text-[11px] font-medium text-foreground truncate">
                    {cred.name}
                  </p>
                  <p className="text-[10px] font-mono text-foreground-muted truncate">
                    {getCredentialEnvPreview(cred.name, cred.type).join(", ")}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
