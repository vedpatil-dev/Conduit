"use client";

import React, { useCallback, useEffect, useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import type { WorkflowNodeData } from "@/lib/workflow-adapter";
import {
  useWorkflowEditor,
  type FlowEdge,
  type FlowNode,
} from "@/store/useWorkflowEditor";
import { WorkflowNode } from "@/components/workflow/WorkflowNode";
import { WorkflowEdge } from "@/components/workflow/WorkflowEdge";

const NODE_TYPES: NodeTypes = {
  workflowNode: WorkflowNode,
};

const EDGE_TYPES: EdgeTypes = {
  workflowEdge: WorkflowEdge,
};

interface WorkflowCanvasProps {
  readOnly?: boolean;
}

// Host the interactive React Flow canvas with dot grid, minimap, zoom controls, and drag-and-drop node creation.
// Delegates state mutations to useWorkflowEditor while resolving drop screen coordinates via useReactFlow.
export function WorkflowCanvas({ readOnly = false }: WorkflowCanvasProps) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const nodes = useWorkflowEditor((s) => s.nodes);
  const edges = useWorkflowEditor((s) => s.edges);
  const fitVersion = useWorkflowEditor((s) => s.fitVersion);
  const onNodesChange = useWorkflowEditor((s) => s.onNodesChange);
  const onEdgesChange = useWorkflowEditor((s) => s.onEdgesChange);
  const onConnect = useWorkflowEditor((s) => s.onConnect);
  const addNode = useWorkflowEditor((s) => s.addNode);
  const selectNode = useWorkflowEditor((s) => s.selectNode);

  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      if (readOnly) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    [readOnly]
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      if (readOnly) return;
      event.preventDefault();
      const raw = event.dataTransfer.getData("application/conduit-node");
      if (!raw) return;

      try {
        const template = JSON.parse(raw) as WorkflowNodeData;
        const position = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        addNode(template, position);
      } catch {
        // Ignore malformed drag payloads
      }
    },
    [readOnly, screenToFlowPosition, addNode]
  );

  // Memoize node and edge projections so unrelated React renders never trigger spurious @xyflow/react measurements.
  // Keeps drag state, node bounds, and selection stable while propagating readOnly permissions.
  const decoratedNodes: FlowNode[] = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        data: { ...node.data, readOnly },
      })),
    [nodes, readOnly]
  );

  const decoratedEdges: FlowEdge[] = useMemo(
    () =>
      edges.map((edge) => ({
        ...edge,
        data: { ...(edge.data || {}), readOnly },
      })),
    [edges, readOnly]
  );

  // Re-center the viewport after pipeline hydration or auto-layout once @xyflow/react paints node dimensions.
  // Fixes pipelines appearing off-screen when React Flow mounts before Zustand nodes are populated.
  useEffect(() => {
    if (nodes.length === 0 || fitVersion === 0) return;

    let innerFrame = 0;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        void fitView({ padding: 0.25, duration: 200 });
      });
    });

    return () => {
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame) window.cancelAnimationFrame(innerFrame);
    };
  }, [fitVersion, nodes.length, fitView]);

  return (
    <div className="conduit-flow flex-1 w-full h-full min-h-[400px] relative min-w-0">
      <ReactFlow<FlowNode, FlowEdge>
        nodes={decoratedNodes}
        edges={decoratedEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={readOnly ? undefined : onNodesChange}
        onEdgesChange={readOnly ? undefined : onEdgesChange}
        onConnect={readOnly ? undefined : onConnect}
        onNodeClick={(_e, node) => selectNode(node.id)}
        onPaneClick={() => selectNode(null)}
        onDragOver={onDragOver}
        onDrop={onDrop}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable
        fitView
        fitViewOptions={{ padding: 0.25 }}
        style={{ width: "100%", height: "100%" }}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="var(--border)"
        />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          nodeColor="var(--primary)"
          maskColor="rgba(0, 0, 0, 0.12)"
        />
      </ReactFlow>

      {/* Show non-blocking canvas guidance when no stages exist yet so empty pipelines look intentional. */}
      {/* Remains pointer-events-none so dragging templates from the left library still drops anywhere on the canvas. */}
      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="rounded-xl border border-dashed border-border bg-surface/90 px-5 py-4 text-center shadow-xs backdrop-blur-xs">
            <p className="text-xs font-medium text-foreground">
              No stages yet
            </p>
            <p className="mt-1 text-[11px] text-foreground-muted">
              Click or drag a stage node from the left library to build this workflow.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
