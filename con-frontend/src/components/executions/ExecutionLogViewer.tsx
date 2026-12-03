"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  Copy,
  Download,
  Pause,
  Play,
  Terminal,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { StageResult } from "@/lib/runs";
import type { SseConnectionState } from "@/lib/sse-reconnect";
import { useAppearance } from "@/store/useAppearance";
import { useToastStore } from "@/store/useToast";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { cn } from "@/lib/utils";

interface ExecutionLogViewerProps {
  runId: string;
  stages: StageResult[];
  selectedStageId: string | null;
  onSelectStage: (stageId: string | null) => void;
  sseState: SseConnectionState;
}

type FlatLogRow =
  | {
      kind: "header";
      key: string;
      stageId: string;
      stageName: string;
      status: StageResult["status"];
    }
  | {
      kind: "line";
      key: string;
      stageId: string;
      lineNumber: number;
      text: string;
    };

const OVERSCAN_ROWS = 20;

function renderHighlightedText(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQuery, cursor);
  let partKey = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(text.slice(cursor, matchIdx));
    }
    parts.push(
      <mark
        key={partKey++}
        className="rounded-xs bg-status-warning/35 text-foreground px-0.5"
      >
        {text.slice(matchIdx, matchIdx + query.length)}
      </mark>
    );
    cursor = matchIdx + query.length;
    matchIdx = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

function getLogLineTone(line: string): string {
  if (line.includes("[ERROR]")) return "text-red-400 font-medium";
  if (line.includes("[SUCCESS]")) return "text-emerald-400 font-medium";
  if (line.includes("[CANCELLED]")) return "text-amber-300 font-medium";
  if (line.includes("[SKIPPED]")) return "text-zinc-500 italic";
  if (line.includes("[INFO]")) return "text-sky-300";
  if (line.startsWith("> ")) return "text-indigo-300 font-medium";
  return "text-zinc-300";
}

function ConnectionPill({ state }: { state: SseConnectionState }) {
  const spec = {
    idle: {
      label: "Idle",
      dot: "bg-zinc-400",
      cls: "text-zinc-400 border-zinc-700 bg-zinc-900",
      icon: Wifi,
    },
    connecting: {
      label: "Connecting",
      dot: "bg-blue-400 animate-pulse",
      cls: "text-blue-300 border-blue-800 bg-blue-950/60",
      icon: Wifi,
    },
    connected: {
      label: "Live Stream",
      dot: "bg-emerald-400 animate-pulse",
      cls: "text-emerald-300 border-emerald-800 bg-emerald-950/60",
      icon: Wifi,
    },
    reconnecting: {
      label: "Reconnecting",
      dot: "bg-amber-400 animate-pulse",
      cls: "text-amber-300 border-amber-800 bg-amber-950/60",
      icon: Wifi,
    },
    disconnected: {
      label: "Disconnected",
      dot: "bg-red-400",
      cls: "text-red-300 border-red-800 bg-red-950/60",
      icon: WifiOff,
    },
    completed: {
      label: "Completed",
      dot: "bg-zinc-400",
      cls: "text-zinc-300 border-zinc-700 bg-zinc-900",
      icon: Check,
    },
  }[state];

  const Icon = spec.icon;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-mono shrink-0",
        spec.cls
      )}
    >
      <span className={cn("size-1.5 rounded-full", spec.dot)} />
      <Icon className="h-3 w-3" />
      <span>{spec.label}</span>
    </span>
  );
}

// Virtualize stage headers and log lines by fixed row height so massive build outputs stay smooth at 60fps.
// Preserves search filtering, stage filtering, clipboard copy, .log download, and smart auto-scroll pause/resume.
export function ExecutionLogViewer({
  runId,
  stages,
  selectedStageId,
  onSelectStage,
  sseState,
}: ExecutionLogViewerProps) {
  const compactLogs = useAppearance((s) => s.compactLogs);
  const toast = useToastStore((s) => s.toast);

  const [search, setSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(460);

  const viewportRef = useRef<HTMLDivElement>(null);
  const rowHeight = compactLogs ? 20 : 24;

  const visibleStages = useMemo(() => {
    if (!selectedStageId) return stages;
    return stages.filter((s) => s.stageId === selectedStageId);
  }, [stages, selectedStageId]);

  const trimmedQuery = search.trim();

  const rows = useMemo<FlatLogRow[]>(() => {
    const result: FlatLogRow[] = [];
    const qLower = trimmedQuery.toLowerCase();
    let globalLine = 1;

    for (const stage of visibleStages) {
      const stageLogs = stage.logs || [];
      const matchingLogs = qLower
        ? stageLogs.filter((line) => line.toLowerCase().includes(qLower))
        : stageLogs;

      if (qLower && matchingLogs.length === 0) {
        continue;
      }

      result.push({
        kind: "header",
        key: `hdr-${stage.stageId}`,
        stageId: stage.stageId,
        stageName: stage.stageName,
        status: stage.status,
      });

      for (let i = 0; i < matchingLogs.length; i += 1) {
        result.push({
          kind: "line",
          key: `ln-${stage.stageId}-${i}`,
          stageId: stage.stageId,
          lineNumber: globalLine++,
          text: matchingLogs[i],
        });
      }
    }
    return result;
  }, [visibleStages, trimmedQuery]);

  const matchCount = useMemo(() => {
    if (!trimmedQuery) return 0;
    return rows.filter((r) => r.kind === "line").length;
  }, [rows, trimmedQuery]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setViewportHeight(entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Scroll smoothly to the bottom whenever new rows stream in while auto-scroll is enabled.
  // Avoids fighting user manual scrolling once autoScroll has been paused by upward wheel/drag input.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !autoScroll) return;
    el.scrollTop = el.scrollHeight;
  }, [rows.length, autoScroll]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 60 && autoScroll) {
      setAutoScroll(false);
    } else if (distanceFromBottom <= 24 && !autoScroll) {
      setAutoScroll(true);
    }
  };

  const jumpToBottom = () => {
    const el = viewportRef.current;
    if (!el) return;
    setAutoScroll(true);
    el.scrollTop = el.scrollHeight;
  };

  const buildPlainLogText = () =>
    visibleStages
      .map((s) => [`=== ${s.stageName} (${s.status}) ===`, ...(s.logs || [])].join("\n"))
      .join("\n\n");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainLogText());
      setCopied(true);
      toast({ title: "Logs copied to clipboard", variant: "success" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Clipboard access failed", variant: "error" });
    }
  };

  const handleDownload = () => {
    const blob = new Blob([buildPlainLogText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `conduit-run-${runId.slice(0, 8)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalHeight = rows.length * rowHeight;
  const visibleCount = Math.ceil(viewportHeight / rowHeight);
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS);
  const endIndex = Math.min(rows.length, startIndex + visibleCount + OVERSCAN_ROWS * 2);
  const visibleRows = rows.slice(startIndex, endIndex);

  return (
    <div className="rounded-xl border border-border bg-[#0B0B0E] text-zinc-200 overflow-hidden flex flex-col shadow-xs">
      {/* Terminal Header Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 px-4 py-2.5 border-b border-zinc-800 bg-[#121217]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 mr-1">
            <Terminal className="h-4 w-4 text-zinc-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Live Logs
            </span>
          </div>
          <ConnectionPill state={sseState} />

          <div className="flex items-center gap-1 overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => onSelectStage(null)}
              className={cn(
                "px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer shrink-0",
                selectedStageId === null
                  ? "bg-primary text-primary-foreground"
                  : "bg-zinc-800/80 text-zinc-400 hover:text-zinc-200"
              )}
            >
              All ({stages.length})
            </button>
            {stages.map((s) => (
              <button
                key={s.stageId}
                type="button"
                onClick={() =>
                  onSelectStage(selectedStageId === s.stageId ? null : s.stageId)
                }
                className={cn(
                  "px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer shrink-0 max-w-[140px] truncate",
                  selectedStageId === s.stageId
                    ? "bg-primary text-primary-foreground"
                    : "bg-zinc-800/80 text-zinc-400 hover:text-zinc-200"
                )}
              >
                {s.stageName}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Filter logs..."
            containerClassName="w-44 sm:w-52"
            className="h-7 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500"
          />
          {trimmedQuery && (
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
              {matchCount} match{matchCount === 1 ? "" : "es"}
            </span>
          )}

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              if (autoScroll) setAutoScroll(false);
              else jumpToBottom();
            }}
            className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1"
          >
            {autoScroll ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {autoScroll ? "Pause" : "Follow"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={handleCopy}
            className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            Copy
          </Button>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={handleDownload}
            className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1"
          >
            <Download className="h-3 w-3" />
            .log
          </Button>
        </div>
      </div>

      {/* Virtualized Log Viewport */}
      <div className="relative">
        <div
          ref={viewportRef}
          onScroll={handleScroll}
          className="h-[460px] overflow-y-auto font-mono text-xs select-text"
        >
          {rows.length === 0 ? (
            <div className="flex h-full items-center justify-center text-zinc-500 italic px-4">
              {trimmedQuery
                ? `No log lines matched "${trimmedQuery}".`
                : "Waiting for execution log output..."}
            </div>
          ) : (
            <div style={{ height: totalHeight, position: "relative" }}>
              {visibleRows.map((row, offset) => {
                const top = (startIndex + offset) * rowHeight;

                if (row.kind === "header") {
                  return (
                    <div
                      key={row.key}
                      style={{ top, height: rowHeight }}
                      className="absolute left-0 right-0 px-4 flex items-center gap-2 bg-zinc-900/90 border-y border-zinc-800/80 text-[11px] font-semibold text-indigo-300"
                    >
                      <span>❯</span>
                      <span className="truncate">{row.stageName}</span>
                      <span className="ml-auto text-[10px] uppercase tracking-wider text-zinc-400">
                        {row.status}
                      </span>
                    </div>
                  );
                }

                return (
                  <div
                    key={row.key}
                    style={{ top, height: rowHeight }}
                    className="absolute left-0 right-0 px-4 flex items-center gap-3 hover:bg-zinc-900/60"
                  >
                    <span className="w-10 text-right text-[11px] text-zinc-600 select-none shrink-0 tabular-nums">
                      {row.lineNumber}
                    </span>
                    <span
                      className={cn(
                        "flex-1 truncate whitespace-pre",
                        getLogLineTone(row.text)
                      )}
                      title={row.text}
                    >
                      {renderHighlightedText(row.text, trimmedQuery)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!autoScroll && rows.length > 0 && (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute bottom-3 right-4 inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 text-[11px] font-medium text-zinc-200 shadow-lg hover:bg-zinc-800 cursor-pointer"
          >
            <ArrowDown className="h-3 w-3" />
            Resume live tail
          </button>
        )}
      </div>
    </div>
  );
}
