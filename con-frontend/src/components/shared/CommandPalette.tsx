"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  Activity,
  GitMerge,
  KeyRound,
  LayoutDashboard,
  Moon,
  Plus,
  Search,
  Server,
  Settings,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAuthStore } from "@/store/index";
import { canManagePipelines, canViewTeam } from "@/lib/permissions";
import type { Pipeline } from "@/lib/pipelines";
import { cn } from "@/lib/utils";

interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// Provide a Cmd/Ctrl+K command palette for instant navigation across routes, cached pipelines, and theme actions.
// Uses React Query cache data when available so searching never triggers redundant background API requests.
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { resolvedTheme, setTheme } = useTheme();
  const user = useAuthStore((s) => s.user);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const cachedPipelines = open
      ? queryClient.getQueryData<Pipeline[]>(["pipelines"]) || []
      : [];
    const go = (path: string) => () => {
      onOpenChange(false);
      router.push(path);
    };

    const items: PaletteCommand[] = [
      { id: "nav-overview", group: "Navigate", label: "Overview", subtitle: "/dashboard", icon: LayoutDashboard, onSelect: go("/dashboard") },
      { id: "nav-pipelines", group: "Navigate", label: "Pipelines", subtitle: "/pipelines", icon: GitMerge, onSelect: go("/pipelines") },
      { id: "nav-executions", group: "Navigate", label: "Executions", subtitle: "/executions", icon: Activity, onSelect: go("/executions") },
      { id: "nav-agents", group: "Navigate", label: "Agents", subtitle: "/agents", icon: Server, onSelect: go("/agents") },
      { id: "nav-credentials", group: "Navigate", label: "Credentials", subtitle: "/credentials", icon: KeyRound, onSelect: go("/credentials") },
    ];

    if (canViewTeam(user?.role)) {
      items.push({ id: "nav-team", group: "Navigate", label: "Team", subtitle: "/team", icon: Users, onSelect: go("/team") });
    }

    items.push({ id: "nav-settings", group: "Navigate", label: "Settings", subtitle: "/settings", icon: Settings, onSelect: go("/settings") });

    if (canManagePipelines(user?.role)) {
      items.push({
        id: "action-new-pipeline",
        group: "Actions",
        label: "Create New Pipeline",
        subtitle: "Freestyle, Script, or ConduitFile",
        icon: Plus,
        onSelect: go("/pipelines/new"),
      });
    }

    items.push({
      id: "action-toggle-theme",
      group: "Actions",
      label: resolvedTheme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme",
      subtitle: "Toggle interface theme",
      icon: resolvedTheme === "dark" ? Sun : Moon,
      onSelect: () => {
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        onOpenChange(false);
      },
    });

    for (const p of cachedPipelines.slice(0, 8)) {
      items.push({
        id: `pipe-${p.id}`,
        group: "Pipelines",
        label: p.name,
        subtitle: p.branch ? `branch: ${p.branch}` : p.definitionType,
        icon: GitMerge,
        onSelect: go(`/pipelines/${p.id}`),
      });
      items.push({
        id: `pipe-edit-${p.id}`,
        group: "Workflow Editor",
        label: `Open Visual Editor: ${p.name}`,
        subtitle: `${p.stages?.length || p.buildSteps?.length || 0} stages`,
        icon: Workflow,
        onSelect: go(`/pipelines/${p.id}/editor`),
      });
    }

    return items;
  }, [open, queryClient, onOpenChange, resolvedTheme, router, setTheme, user?.role]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        (c.subtitle && c.subtitle.toLowerCase().includes(q))
    );
  }, [commands, query]);

  const boundedIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setQuery("");
      setActiveIndex(0);
    }
    onOpenChange(nextOpen);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter" && filtered[boundedIndex]) {
      e.preventDefault();
      filtered[boundedIndex].onSelect();
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="p-0 overflow-hidden sm:max-w-lg bg-surface border border-border shadow-2xl gap-0"
      >
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 h-11">
          <Search className="h-4 w-4 text-foreground-muted shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Jump to pipeline, page, or action..."
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-foreground-muted outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] font-mono text-foreground-muted">
            ESC
          </kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-foreground-muted">
              No matching commands or pipelines.
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const Icon = cmd.icon;
              const isSelected = idx === boundedIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={cmd.onSelect}
                  className={cn(
                    "w-full flex items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors cursor-pointer",
                    isSelected
                      ? "bg-accent-soft text-foreground"
                      : "text-foreground-secondary hover:bg-surface-hover"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      isSelected ? "text-primary" : "text-foreground-muted"
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground truncate">{cmd.label}</p>
                    {cmd.subtitle && (
                      <p className="text-[11px] text-foreground-muted font-mono truncate">
                        {cmd.subtitle}
                      </p>
                    )}
                  </div>
                  <span className="text-[10px] font-medium uppercase tracking-wider text-foreground-muted shrink-0">
                    {cmd.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
