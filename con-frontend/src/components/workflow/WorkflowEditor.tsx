"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  LayoutGrid,
  Loader2,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Redo2,
  Save,
  Undo2,
} from "lucide-react";
import "@/app/reactflow.css";
import { getPipeline, updatePipeline, type Pipeline } from "@/lib/pipelines";
import { listCredentials } from "@/lib/credentials";
import { listRuns, triggerPipeline } from "@/lib/runs";
import {
  graphToStages,
  pipelineToGraph,
  stagesToBuildSteps,
  type WorkflowNodeData,
} from "@/lib/workflow-adapter";
import { canManagePipelines, canTriggerOrCancelRuns } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { useWorkflowEditor, type FlowEdge, type FlowNode } from "@/store/useWorkflowEditor";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { RunStatusBadge } from "@/components/shared/StatusBadge";
import { NodeLibrary } from "@/components/workflow/NodeLibrary";
import { NodeInspector } from "@/components/workflow/NodeInspector";
import { WorkflowCanvas } from "@/components/workflow/WorkflowCanvas";
import { cn } from "@/lib/utils";

interface WorkflowEditorProps {
  pipelineId: string;
}

// Orchestrate the full visual workflow builder: top toolbar, node library, React Flow canvas, inspector, and bottom drawer.
// Synchronizes visual graphs cleanly with backend Pipeline.stages (and FREESTYLE buildSteps) without inventing new schemas.
export default function WorkflowEditor({ pipelineId }: WorkflowEditorProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);

  const canManage = canManagePipelines(user?.role);
  const canRun = canTriggerOrCancelRuns(user?.role);
  const readOnly = !canManage;

  const nodes = useWorkflowEditor((s) => s.nodes);
  const edges = useWorkflowEditor((s) => s.edges);
  const dirty = useWorkflowEditor((s) => s.dirty);
  const pastCount = useWorkflowEditor((s) => s.past.length);
  const futureCount = useWorkflowEditor((s) => s.future.length);
  const leftOpen = useWorkflowEditor((s) => s.leftOpen);
  const rightOpen = useWorkflowEditor((s) => s.rightOpen);
  const bottomOpen = useWorkflowEditor((s) => s.bottomOpen);
  const bottomTab = useWorkflowEditor((s) => s.bottomTab);

  const initialize = useWorkflowEditor((s) => s.initialize);
  const addNode = useWorkflowEditor((s) => s.addNode);
  const autoLayout = useWorkflowEditor((s) => s.autoLayout);
  const selectNode = useWorkflowEditor((s) => s.selectNode);
  const undo = useWorkflowEditor((s) => s.undo);
  const redo = useWorkflowEditor((s) => s.redo);
  const markSaved = useWorkflowEditor((s) => s.markSaved);
  const toggleLeft = useWorkflowEditor((s) => s.toggleLeft);
  const toggleRight = useWorkflowEditor((s) => s.toggleRight);
  const toggleBottom = useWorkflowEditor((s) => s.toggleBottom);
  const setBottomTab = useWorkflowEditor((s) => s.setBottomTab);

  const [initialized, setInitialized] = useState<{ id: string; key: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRunning, setIsRunning] = useState(false);

  const {
    data: pipeline,
    isLoading,
    error,
  } = useQuery<Pipeline>({
    queryKey: ["pipeline", pipelineId],
    queryFn: () => getPipeline(pipelineId),
  });

  const { data: credentials = [] } = useQuery({
    queryKey: ["credentials"],
    queryFn: listCredentials,
  });

  const { data: recentRuns = [] } = useQuery({
    queryKey: ["runs", pipelineId],
    queryFn: () => listRuns(pipelineId),
    refetchInterval: 4000,
  });

  // Track both pipeline ID and definition revision so background refetches refresh clean canvases.
  // Skips re-initialization while unsaved local edits exist so operator changes are never overwritten.
  useEffect(() => {
    if (!pipeline) return;
    const pipelineKey = `${pipeline.id}:${pipeline.updatedAt || ""}:${pipeline.definitionType}:${pipeline.stages?.length || 0}:${pipeline.buildSteps?.length || 0}:${pipeline.script?.length || 0}`;
    const isSamePipeline = initialized?.id === pipeline.id;
    const isSameRevision = initialized?.key === pipelineKey;
    if (isSamePipeline && (isSameRevision || dirty)) return;

    const graph = pipelineToGraph(pipeline);
    const flowNodes: FlowNode[] = graph.nodes.map((n) => ({
      id: n.id,
      type: "workflowNode",
      position: n.position,
      data: { ...n.data },
    }));
    const flowEdges: FlowEdge[] = graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: "workflowEdge",
    }));
    initialize(flowNodes, flowEdges);
    setInitialized({ id: pipeline.id, key: pipelineKey });
  }, [pipeline, initialized, dirty, initialize]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const serialization = useMemo(() => {
    const plainNodes = nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: n.data,
    }));
    const plainEdges = edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: e.type,
    }));
    return graphToStages(plainNodes, plainEdges);
  }, [nodes, edges]);

  const handleSave = useCallback(async () => {
    if (!pipeline || readOnly) return false;
    if (!serialization.valid) {
      setBottomTab("validation");
      toast({
        title: "Cannot save workflow",
        description: serialization.errors[0]?.message || "Fix validation issues first.",
        variant: "error",
      });
      return false;
    }

    setIsSaving(true);
    try {
      await updatePipeline(pipeline.id, {
        stages: serialization.stages,
        ...(pipeline.definitionType === "FREESTYLE"
          ? { buildSteps: stagesToBuildSteps(serialization.stages) }
          : {}),
      });
      markSaved();
      await queryClient.invalidateQueries({ queryKey: ["pipeline", pipeline.id] });
      await queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      toast({
        title: "Workflow saved",
        description: `${serialization.stages.length} stage${serialization.stages.length === 1 ? "" : "s"} updated`,
        variant: "success",
      });
      return true;
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : "Failed to save pipeline",
        variant: "error",
      });
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [pipeline, readOnly, serialization, setBottomTab, toast, markSaved, queryClient]);

  const handleRun = async () => {
    if (!pipeline || !canRun) return;
    if (dirty && canManage) {
      const saved = await handleSave();
      if (!saved) return;
    }
    setIsRunning(true);
    try {
      const run = await triggerPipeline(pipeline.id);
      await queryClient.invalidateQueries({ queryKey: ["runs", pipeline.id] });
      setBottomTab("execution");
      toast({
        title: "Pipeline triggered",
        description: `Run #${run.id.slice(0, 8)} started`,
        variant: "success",
      });
      router.push(`/pipelines/${pipeline.id}/runs/${run.id}`);
    } catch (err) {
      toast({
        title: "Trigger failed",
        description: err instanceof Error ? err.message : "Failed to start pipeline",
        variant: "error",
      });
    } finally {
      setIsRunning(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
        return;
      }

      if (isInput || readOnly) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, readOnly, undo, redo]);

  const handleAddTemplate = (templateData: WorkflowNodeData) => {
    addNode(templateData);
  };

  if (isLoading) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-12 w-full rounded-lg" />
        <Skeleton className="h-[70vh] w-full rounded-lg" />
      </div>
    );
  }

  if (error || !pipeline) {
    return (
      <div className="p-6">
        <EmptyState
          icon={AlertCircle}
          title="Unable to load workflow editor"
          description={
            error instanceof Error ? error.message : "Pipeline could not be loaded."
          }
          actionLabel="Back to Pipelines"
          onAction={() => router.push("/pipelines")}
        />
      </div>
    );
  }

  const latestRun = recentRuns[0];
  const issueCount = serialization.errors.length + serialization.warnings.length;

  return (
    <div className="flex flex-col h-[calc(100vh-3.5rem)] bg-background overflow-hidden">
      {/* Top Editor Toolbar */}
      <div className="h-12 shrink-0 border-b border-border bg-surface px-3 sm:px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Button asChild variant="outline" size="icon-sm" aria-label="Back to pipeline">
            <Link href={`/pipelines/${pipeline.id}`}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground truncate">
                {pipeline.name}
              </span>
              <span
                className={cn(
                  "rounded-md border px-1.5 py-0.5 text-[10px] font-mono",
                  dirty
                    ? "border-status-warning/40 bg-status-warning/10 text-status-warning"
                    : "border-border bg-surface-elevated text-foreground-muted"
                )}
              >
                {dirty ? "Unsaved" : "Saved"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!readOnly && (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Undo"
                disabled={pastCount === 0}
                onClick={undo}
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Redo"
                disabled={futureCount === 0}
                onClick={redo}
                title="Redo (Ctrl+Shift+Z)"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={autoLayout}
                className="hidden sm:inline-flex gap-1.5"
                title="Auto-arrange stages"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Layout
              </Button>
            </>
          )}

          <div className="hidden md:flex items-center gap-1 border-l border-border pl-2 ml-1">
            <Button
              type="button"
              variant={leftOpen ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle node library"
              onClick={toggleLeft}
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant={rightOpen ? "secondary" : "ghost"}
              size="icon-sm"
              aria-label="Toggle inspector"
              onClick={toggleRight}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant={bottomOpen ? "secondary" : "ghost"}
              size="sm"
              onClick={toggleBottom}
              className="gap-1.5"
            >
              <PanelBottom className="h-3.5 w-3.5" />
              <span className="text-xs font-mono">
                {issueCount > 0 ? `${issueCount}` : "Checks"}
              </span>
            </Button>
          </div>

          {canManage && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving || !dirty}
              onClick={() => void handleSave()}
              className="gap-1.5 ml-1"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save
            </Button>
          )}

          {canRun && (
            <Button
              type="button"
              size="sm"
              disabled={isRunning || pipeline.status !== "ACTIVE"}
              onClick={handleRun}
              className="gap-1.5"
              title={
                pipeline.status === "ACTIVE"
                  ? "Save and trigger pipeline run"
                  : "Set pipeline status to ACTIVE before running"
              }
            >
              {isRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Run
            </Button>
          )}
        </div>
      </div>

      {pipeline.definitionType !== "FREESTYLE" && (
        <div className="shrink-0 border-b border-border bg-surface-elevated/60 px-4 py-1.5 text-[11px] text-foreground-secondary flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 text-status-warning shrink-0" />
          <span>
            Saving stages in the visual editor configures <code className="font-mono">pipeline.stages</code>, which takes precedence during execution over {pipeline.definitionType.toLowerCase()} scripts.
          </span>
        </div>
      )}

      {/* Main 3-Pane Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {leftOpen && (
          <div className="hidden md:flex h-full">
            <NodeLibrary readOnly={readOnly} onAddTemplate={handleAddTemplate} />
          </div>
        )}

        <ReactFlowProvider>
          <WorkflowCanvas readOnly={readOnly} />
        </ReactFlowProvider>

        {rightOpen && (
          <div className="hidden lg:flex h-full">
            <NodeInspector
              pipeline={pipeline}
              credentials={credentials}
              validationErrors={serialization.errors}
              readOnly={readOnly}
            />
          </div>
        )}
      </div>

      {/* Collapsible Bottom Validation & Execution Bar */}
      {bottomOpen && (
        <div className="h-44 shrink-0 border-t border-border bg-surface flex flex-col overflow-hidden">
          <div className="h-9 px-4 border-b border-border flex items-center justify-between bg-surface-elevated/40">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBottomTab("validation")}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-medium cursor-pointer",
                  bottomTab === "validation"
                    ? "bg-surface text-foreground border border-border"
                    : "text-foreground-secondary hover:text-foreground"
                )}
              >
                Validation ({serialization.errors.length} errors, {serialization.warnings.length} warnings)
              </button>
              <button
                type="button"
                onClick={() => setBottomTab("execution")}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-medium cursor-pointer",
                  bottomTab === "execution"
                    ? "bg-surface text-foreground border border-border"
                    : "text-foreground-secondary hover:text-foreground"
                )}
              >
                Recent Execution
              </button>
            </div>
            <button
              type="button"
              onClick={toggleBottom}
              className="text-xs text-foreground-muted hover:text-foreground cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
            {bottomTab === "validation" ? (
              serialization.errors.length === 0 && serialization.warnings.length === 0 ? (
                <div className="flex items-center gap-2 text-status-success py-2">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>All workflow stages and connections are valid for backend execution.</span>
                </div>
              ) : (
                <>
                  {serialization.errors.map((err) => (
                    <button
                      key={err.id}
                      type="button"
                      onClick={() => err.nodeId && selectNode(err.nodeId)}
                      className="w-full flex items-center gap-2 rounded-md border border-status-error/30 bg-status-error/8 px-3 py-2 text-left text-foreground cursor-pointer"
                    >
                      <AlertCircle className="h-3.5 w-3.5 text-status-error shrink-0" />
                      <span>{err.message}</span>
                    </button>
                  ))}
                  {serialization.warnings.map((warn) => (
                    <div
                      key={warn.id}
                      className="flex items-center gap-2 rounded-md border border-status-warning/30 bg-status-warning/8 px-3 py-2 text-foreground"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 text-status-warning shrink-0" />
                      <span>{warn.message}</span>
                    </div>
                  ))}
                </>
              )
            ) : latestRun ? (
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-background/60 p-3">
                <div className="flex items-center gap-3">
                  <RunStatusBadge status={latestRun.status} />
                  <div>
                    <p className="font-mono text-xs font-medium text-foreground">
                      Run #{latestRun.id.slice(0, 8)}
                    </p>
                    <p className="text-[11px] text-foreground-muted">
                      Triggered by {latestRun.triggeredBy || "system"} · {latestRun.stageResults?.length || 0} stages
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="gap-1.5">
                  <Link href={`/pipelines/${pipeline.id}/runs/${latestRun.id}`}>
                    Open Live Logs
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </Button>
              </div>
            ) : (
              <p className="text-foreground-muted py-2">
                No executions recorded for this pipeline yet.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
