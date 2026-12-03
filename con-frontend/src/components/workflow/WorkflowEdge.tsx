"use client";

import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from "@xyflow/react";
import { X } from "lucide-react";
import { useWorkflowEditor } from "@/store/useWorkflowEditor";

// Render dependency connections with smooth-step routing and an inline remove control when selected.
// Uses CSS variables so edge strokes automatically adapt across light and dark themes.
export function WorkflowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps) {
  const deleteEdge = useWorkflowEditor((s) => s.deleteEdge);
  const readOnly = Boolean((data as { readOnly?: boolean } | undefined)?.readOnly);
  const animated = Boolean((data as { animated?: boolean } | undefined)?.animated);

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 12,
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: selected ? "var(--primary)" : "var(--border)",
          strokeWidth: selected ? 2.25 : 1.75,
          strokeDasharray: animated ? "6 4" : undefined,
        }}
      />
      {selected && !readOnly && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: "all",
            }}
            className="nodrag nopan"
          >
            <button
              type="button"
              aria-label="Remove connection"
              onClick={() => deleteEdge(id)}
              className="size-5 rounded-full border border-border bg-surface text-foreground-secondary hover:text-status-error hover:border-status-error/50 shadow-xs flex items-center justify-center cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
