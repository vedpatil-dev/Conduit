"use client";

import { create } from "zustand";
import {
  addEdge,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
} from "@xyflow/react";
import type { WorkflowNodeData } from "@/lib/workflow-adapter";

export type FlowNodeData = WorkflowNodeData & {
  readOnly?: boolean;
} & Record<string, unknown>;
export type FlowNode = Node<FlowNodeData, "workflowNode">;
export type FlowEdge = Edge<{ readOnly?: boolean; animated?: boolean }>;

interface HistorySnapshot {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

interface WorkflowEditorState {
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  dirty: boolean;
  // Track graph initialization and auto-layout revisions so the canvas re-centers when nodes load or re-arrange.
  // Avoids stale initial fitView calls that ran while the Zustand node array was still empty.
  fitVersion: number;
  past: HistorySnapshot[];
  future: HistorySnapshot[];
  leftOpen: boolean;
  rightOpen: boolean;
  bottomOpen: boolean;
  bottomTab: "validation" | "execution";

  initialize: (nodes: FlowNode[], edges: FlowEdge[]) => void;
  onNodesChange: (changes: NodeChangeset<FlowNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<FlowEdge>) => void;
  onConnect: (connection: Connection) => void;
  addNode: (
    data: WorkflowNodeData,
    position?: { x: number; y: number }
  ) => string;
  updateNodeData: (id: string, patch: Partial<WorkflowNodeData>) => void;
  deleteNode: (id: string) => void;
  duplicateNode: (id: string) => void;
  deleteEdge: (id: string) => void;
  autoLayout: () => void;
  selectNode: (id: string | null) => void;
  undo: () => void;
  redo: () => void;
  markSaved: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  toggleBottom: () => void;
  setBottomTab: (tab: "validation" | "execution") => void;
}

const MAX_HISTORY = 50;

function cloneSnapshot(nodes: FlowNode[], edges: FlowEdge[]): HistorySnapshot {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data },
    })),
    edges: edges.map((e) => ({ ...e })),
  };
}

function pushHistory(
  past: HistorySnapshot[],
  nodes: FlowNode[],
  edges: FlowEdge[]
): HistorySnapshot[] {
  const next = [...past, cloneSnapshot(nodes, edges)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

function createUniqueId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// Manage transient React Flow graph state, bounded undo/redo history, and collapsible panel layout in Zustand.
// Keeps canvas drag and inspector edits decoupled from persisted React Query pipeline caches until Save.
export const useWorkflowEditor = create<WorkflowEditorState>((set, get) => ({
  nodes: [],
  edges: [],
  selectedNodeId: null,
  dirty: false,
  fitVersion: 0,
  past: [],
  future: [],
  leftOpen: true,
  rightOpen: true,
  bottomOpen: false,
  bottomTab: "validation",

  // Bump fitVersion whenever a pipeline graph hydrates so the canvas fits all loaded nodes into view.
  // Resets selection and undo history to match the freshly loaded pipeline definition cleanly.
  initialize: (nodes, edges) =>
    set((s) => ({
      nodes,
      edges,
      selectedNodeId: nodes[0]?.id ?? null,
      dirty: false,
      fitVersion: s.fitVersion + 1,
      past: [],
      future: [],
    })),

  onNodesChange: (changes) => {
    const { nodes, edges, past, selectedNodeId } = get();
    const changeList = changes.toArray();
    const hasStructuralOrDragEnd = changeList.some(
      (c) =>
        c.type === "remove" ||
        c.type === "add" ||
        (c.type === "position" && c.dragging === false)
    );
    const nextNodes = changes.applyTo(nodes);
    const stillSelected =
      selectedNodeId && nextNodes.some((n) => n.id === selectedNodeId)
        ? selectedNodeId
        : null;

    set({
      nodes: nextNodes,
      selectedNodeId: stillSelected,
      ...(hasStructuralOrDragEnd
        ? {
            past: pushHistory(past, nodes, edges),
            future: [],
            dirty: true,
          }
        : {}),
    });
  },

  onEdgesChange: (changes) => {
    const { nodes, edges, past } = get();
    const changeList = changes.toArray();
    const hasMutation = changeList.some((c) => c.type === "remove" || c.type === "add");
    const nextEdges = changes.applyTo(edges);
    set({
      edges: nextEdges,
      ...(hasMutation
        ? {
            past: pushHistory(past, nodes, edges),
            future: [],
            dirty: true,
          }
        : {}),
    });
  },

  onConnect: (connection) => {
    const { nodes, edges, past } = get();
    if (!connection.source || !connection.target || connection.source === connection.target) {
      return;
    }
    const alreadyExists = edges.some(
      (e) => e.source === connection.source && e.target === connection.target
    );
    if (alreadyExists) return;

    const newEdge: FlowEdge = {
      id: `e-${connection.source}-${connection.target}`,
      source: connection.source,
      target: connection.target,
      type: "workflowEdge",
    };

    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      edges: addEdge(newEdge, edges),
      dirty: true,
    });
  },

  addNode: (data, position) => {
    const { nodes, edges, past } = get();
    const id = createUniqueId("stage");
    const fallbackPos = {
      x: 80 + nodes.length * 280,
      y: 160,
    };
    const nextNode: FlowNode = {
      id,
      type: "workflowNode",
      position: position || fallbackPos,
      data: { ...data },
    };

    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      nodes: [...nodes, nextNode],
      selectedNodeId: id,
      dirty: true,
    });
    return id;
  },

  updateNodeData: (id, patch) => {
    const { nodes, edges, past } = get();
    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      nodes: nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...patch } } : n
      ),
      dirty: true,
    });
  },

  deleteNode: (id) => {
    const { nodes, edges, past, selectedNodeId } = get();
    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      nodes: nodes.filter((n) => n.id !== id),
      edges: edges.filter((e) => e.source !== id && e.target !== id),
      selectedNodeId: selectedNodeId === id ? null : selectedNodeId,
      dirty: true,
    });
  },

  duplicateNode: (id) => {
    const { nodes, edges, past } = get();
    const source = nodes.find((n) => n.id === id);
    if (!source) return;
    const newId = createUniqueId("stage");
    const copy: FlowNode = {
      id: newId,
      type: "workflowNode",
      position: {
        x: source.position.x + 48,
        y: source.position.y + 84,
      },
      data: {
        ...source.data,
        name: `${source.data.name} (Copy)`,
      },
    };
    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      nodes: [...nodes, copy],
      selectedNodeId: newId,
      dirty: true,
    });
  },

  deleteEdge: (id) => {
    const { nodes, edges, past } = get();
    set({
      past: pushHistory(past, nodes, edges),
      future: [],
      edges: edges.filter((e) => e.id !== id),
      dirty: true,
    });
  },

  autoLayout: () => {
    const { nodes, edges, past } = get();
    if (nodes.length === 0) return;

    // Assign horizontal topological levels so branching and linear pipelines snap cleanly into aligned columns.
    // Preserves relative visual ordering while giving operators a one-click cleanup action.
    const inDeg = new Map<string, number>();
    const out = new Map<string, string[]>();
    for (const n of nodes) {
      inDeg.set(n.id, 0);
      out.set(n.id, []);
    }
    for (const e of edges) {
      if (out.has(e.source) && inDeg.has(e.target)) {
        out.get(e.source)!.push(e.target);
        inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
      }
    }

    const level = new Map<string, number>();
    const queue = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
    for (const id of queue) level.set(id, 0);

    let cursor = 0;
    while (cursor < queue.length) {
      const id = queue[cursor++];
      const curLevel = level.get(id) ?? 0;
      for (const nxt of out.get(id) || []) {
        level.set(nxt, Math.max(level.get(nxt) ?? 0, curLevel + 1));
        const rem = (inDeg.get(nxt) ?? 1) - 1;
        inDeg.set(nxt, rem);
        if (rem === 0) queue.push(nxt);
      }
    }

    const rowsByCol = new Map<number, number>();
    const laidOut = nodes.map((n, idx) => {
      const col = level.get(n.id) ?? idx;
      const row = rowsByCol.get(col) ?? 0;
      rowsByCol.set(col, row + 1);
      return {
        ...n,
        position: {
          x: 80 + col * 300,
          y: 120 + row * 140,
        },
      };
    });

    // Increment fitVersion after snapping nodes into columns so the entire rearranged pipeline stays framed.
    // Preserves undo history before marking the graph dirty for saving.
    set((s) => ({
      past: pushHistory(past, nodes, edges),
      future: [],
      nodes: laidOut,
      fitVersion: s.fitVersion + 1,
      dirty: true,
    }));
  },

  selectNode: (id) => set({ selectedNodeId: id }),

  undo: () => {
    const { past, future, nodes, edges } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    set({
      nodes: previous.nodes,
      edges: previous.edges,
      past: past.slice(0, -1),
      future: [cloneSnapshot(nodes, edges), ...future].slice(0, MAX_HISTORY),
      dirty: true,
    });
  },

  redo: () => {
    const { past, future, nodes, edges } = get();
    if (future.length === 0) return;
    const next = future[0];
    set({
      nodes: next.nodes,
      edges: next.edges,
      past: [...past, cloneSnapshot(nodes, edges)].slice(-MAX_HISTORY),
      future: future.slice(1),
      dirty: true,
    });
  },

  markSaved: () => set({ dirty: false }),
  toggleLeft: () => set((s) => ({ leftOpen: !s.leftOpen })),
  toggleRight: () => set((s) => ({ rightOpen: !s.rightOpen })),
  toggleBottom: () => set((s) => ({ bottomOpen: !s.bottomOpen })),
  setBottomTab: (tab) => set({ bottomTab: tab, bottomOpen: true }),
}));
