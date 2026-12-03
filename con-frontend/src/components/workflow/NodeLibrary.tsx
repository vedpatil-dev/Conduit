"use client";

import React, { useMemo, useState } from "react";
import {
  GitBranch,
  GitFork,
  Hammer,
  Plus,
  Rocket,
  Terminal,
  TestTube2,
} from "lucide-react";
import type { WorkflowNodeData } from "@/lib/workflow-adapter";
import { SearchInput } from "@/components/ui/search-input";
import { cn } from "@/lib/utils";

export interface NodeTemplate {
  id: string;
  category: "Source" | "Execution" | "Control" | "Deployment";
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  supported: boolean;
  unsupportedReason?: string;
  defaults?: WorkflowNodeData;
}

export const NODE_LIBRARY_TEMPLATES: NodeTemplate[] = [
  {
    id: "git-checkout",
    category: "Source",
    label: "Git Checkout",
    description: "Inspect or verify checked-out branch state in the workspace.",
    icon: GitBranch,
    supported: true,
    defaults: {
      name: "Git Status",
      stageType: "CUSTOM",
      command: "git status -s && git log -1 --oneline",
      category: "source",
    },
  },
  {
    id: "build",
    category: "Execution",
    label: "Build",
    description: "Compile application artifacts or container images.",
    icon: Hammer,
    supported: true,
    defaults: {
      name: "Build",
      stageType: "BUILD",
      command: "pnpm run build",
      category: "build",
    },
  },
  {
    id: "test",
    category: "Execution",
    label: "Test",
    description: "Run automated unit, lint, or integration checks.",
    icon: TestTube2,
    supported: true,
    defaults: {
      name: "Test",
      stageType: "TEST",
      command: "pnpm test",
      category: "test",
    },
  },
  {
    id: "run-command",
    category: "Execution",
    label: "Run Command",
    description: "Execute an arbitrary shell command in the workspace.",
    icon: Terminal,
    supported: true,
    defaults: {
      name: "Run Command",
      stageType: "CUSTOM",
      command: "echo 'Running step...'",
      category: "custom",
    },
  },
  {
    id: "condition",
    category: "Control",
    label: "Condition",
    description: "Branch execution based on expression or previous status.",
    icon: GitFork,
    // Enable Condition gates directly in the workflow library now that local and remote executors support DAG branching.
    // Dragging or clicking inserts a CONDITION node preconfigured with branch == 'main'.
    supported: true,
    defaults: {
      name: "Condition",
      stageType: "CONDITION",
      command: "",
      condition: "branch == 'main'",
      category: "control",
    },
  },
  {
    id: "deploy",
    category: "Deployment",
    label: "Deploy",
    description: "Publish release artifacts or trigger deployment scripts.",
    icon: Rocket,
    supported: true,
    defaults: {
      name: "Deploy",
      stageType: "DEPLOY",
      command: "./scripts/deploy.sh",
      category: "deploy",
    },
  },
];

interface NodeLibraryProps {
  readOnly?: boolean;
  onAddTemplate: (data: WorkflowNodeData) => void;
}

const CATEGORIES: NodeTemplate["category"][] = [
  "Source",
  "Execution",
  "Deployment",
  "Control",
];

// Render the categorized drag-and-drop / click-to-add stage library on the left side of the editor.
// Explicitly disables unsupported Control nodes instead of exposing fake executable blocks.
export function NodeLibrary({ readOnly = false, onAddTemplate }: NodeLibraryProps) {
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return NODE_LIBRARY_TEMPLATES;
    return NODE_LIBRARY_TEMPLATES.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <aside className="w-60 shrink-0 border-r border-border bg-surface flex flex-col h-full overflow-hidden">
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            Node Library
          </h2>
          {readOnly && (
            <span className="text-[10px] font-mono text-foreground-muted">Read-only</span>
          )}
        </div>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Filter nodes..."
          className="h-8 text-xs"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {CATEGORIES.map((category) => {
          const items = filtered.filter((t) => t.category === category);
          if (items.length === 0) return null;

          return (
            <div key={category} className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-foreground-muted px-1">
                {category}
              </p>
              <div className="space-y-1.5">
                {items.map((tpl) => {
                  const Icon = tpl.icon;
                  const disabled = !tpl.supported || readOnly;

                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={disabled}
                      draggable={!disabled}
                      title={tpl.unsupportedReason || tpl.description}
                      onDragStart={(e) => {
                        if (!tpl.defaults || disabled) return;
                        e.dataTransfer.setData(
                          "application/conduit-node",
                          JSON.stringify(tpl.defaults)
                        );
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => {
                        if (tpl.defaults && !disabled) {
                          onAddTemplate({ ...tpl.defaults });
                        }
                      }}
                      className={cn(
                        "w-full flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors",
                        disabled
                          ? "border-border-subtle bg-surface-elevated/40 opacity-55 cursor-not-allowed"
                          : "border-border bg-background/60 hover:bg-surface-hover hover:border-primary/40 cursor-grab active:cursor-grabbing"
                      )}
                    >
                      <div className="size-7 rounded-md bg-surface-elevated border border-border-subtle flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="h-3.5 w-3.5 text-primary" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-medium text-foreground truncate">
                            {tpl.label}
                          </span>
                          {!tpl.supported ? (
                            <span className="rounded bg-surface-elevated border border-border px-1 py-0.5 text-[9px] font-mono text-foreground-muted shrink-0">
                              Backend N/A
                            </span>
                          ) : !readOnly ? (
                            <Plus className="h-3 w-3 text-foreground-muted shrink-0" />
                          ) : null}
                        </div>
                        <p className="text-[11px] text-foreground-muted leading-snug mt-0.5">
                          {tpl.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
