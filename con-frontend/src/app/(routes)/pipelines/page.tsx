"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  GitBranch,
  GitMerge,
  MoreHorizontal,
  PauseCircle,
  Play,
  Plus,
  Trash2,
  Workflow,
  Eye,
  CheckCircle2,
} from "lucide-react";
import {
  deletePipeline,
  listPipelines,
  updatePipeline,
  type DefinitionType,
  type Pipeline,
} from "@/lib/pipelines";
import { listRuns, triggerPipeline, type Run } from "@/lib/runs";
import { formatRelativeTime, formatRepoDisplay } from "@/lib/format";
import { canManagePipelines, canTriggerOrCancelRuns } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DefinitionTypeBadge,
  PipelineStatusBadge,
  RunStatusBadge,
} from "@/components/shared/StatusBadge";
import { DataTablePagination } from "@/components/shared/DataTablePagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const PAGE_SIZE = 10;

// Present a table-first pipeline directory with search, type/status filters, sorting, and last execution status.
// Gates create/edit/delete and trigger controls by backend RBAC roles.
export default function PipelinesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);

  const canManage = canManagePipelines(user?.role);
  const canRun = canTriggerOrCancelRuns(user?.role);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | DefinitionType>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | Pipeline["status"]>("ALL");
  const [sortBy, setSortBy] = useState<"updated" | "name" | "status">("updated");
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Pipeline | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const {
    data: pipelines = [],
    isLoading,
    error: queryError,
  } = useQuery({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
    refetchInterval: 5000,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ["runs"],
    queryFn: () => listRuns(),
    refetchInterval: 5000,
  });

  // Index the latest run per pipeline ID so each table row shows live last-execution status.
  // Runs arrive sorted descending by startedAt from RunService, so the first match per pipeline is latest.
  const latestRunByPipeline = useMemo(() => {
    const map = new Map<string, Run>();
    for (const run of runs) {
      if (!map.has(run.pipelineId)) {
        map.set(run.pipelineId, run);
      }
    }
    return map;
  }, [runs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = pipelines.filter((p) => {
      if (typeFilter !== "ALL" && p.definitionType !== typeFilter) return false;
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        (p.repoUrl || "").toLowerCase().includes(q) ||
        (p.branch || "").toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "status") return a.status.localeCompare(b.status);
      return (
        new Date(b.updatedAt || b.createdAt).getTime() -
        new Date(a.updatedAt || a.createdAt).getTime()
      );
    });
  }, [pipelines, search, typeFilter, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleTrigger = async (pipeline: Pipeline) => {
    setError(null);
    try {
      const run = await triggerPipeline(pipeline.id);
      toast({
        title: `Triggered ${pipeline.name}`,
        description: `Run #${run.id.slice(0, 8)} queued`,
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      router.push(`/pipelines/${pipeline.id}/runs/${run.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger pipeline");
    }
  };

  const handleToggleStatus = async (pipeline: Pipeline) => {
    const nextStatus = pipeline.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    setError(null);
    try {
      await updatePipeline(pipeline.id, { status: nextStatus });
      toast({
        title: `Pipeline ${nextStatus.toLowerCase()}`,
        description: `${pipeline.name} is now ${nextStatus}`,
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["pipelines"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pipeline status");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deletePipeline(deleteTarget.id);
      toast({
        title: "Pipeline deleted",
        description: deleteTarget.name,
        variant: "success",
      });
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["pipelines"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete pipeline");
    } finally {
      setIsDeleting(false);
    }
  };

  const displayError =
    error ||
    (queryError instanceof Error
      ? queryError.message
      : queryError
        ? "Failed to load pipelines"
        : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pipelines"
        description={`${pipelines.length} pipeline${pipelines.length === 1 ? "" : "s"} configured`}
        icon={GitMerge}
      >
        {canManage && (
          <Button size="sm" className="gap-1.5" onClick={() => router.push("/pipelines/new")}>
            <Plus className="h-3.5 w-3.5" />
            New Pipeline
          </Button>
        )}
      </PageHeader>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search pipelines by name, repo, or branch..."
          containerClassName="w-full md:max-w-sm"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={typeFilter}
            onValueChange={(v) => {
              setTypeFilter(v as typeof typeFilter);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Types</SelectItem>
              <SelectItem value="FREESTYLE">Freestyle</SelectItem>
              <SelectItem value="SCRIPT">Script</SelectItem>
              <SelectItem value="CONDUIT_FILE">ConduitFile</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v as typeof statusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="RUNNING">Running</SelectItem>
              <SelectItem value="PAUSED">Paused</SelectItem>
              <SelectItem value="DRAFT">Draft</SelectItem>
            </SelectContent>
          </Select>

          <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
            <SelectTrigger className="h-9 w-36 text-xs">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="updated">Sort: Updated</SelectItem>
              <SelectItem value="name">Sort: Name</SelectItem>
              <SelectItem value="status">Sort: Status</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : pipelines.length === 0 ? (
        <EmptyState
          icon={GitMerge}
          title="No pipelines yet"
          description="Create your first pipeline using Freestyle steps, an inline Script, or a ConduitFile."
          actionLabel={canManage ? "Create Pipeline" : undefined}
          onAction={canManage ? () => router.push("/pipelines/new") : undefined}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={GitMerge}
          title="No matching pipelines"
          description="Adjust your search query or active type/status filters."
          secondaryAction={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setTypeFilter("ALL");
                setStatusFilter("ALL");
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border border-border bg-surface overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-surface-elevated/60 hover:bg-surface-elevated/60">
                <TableHead className="px-4 text-xs text-foreground-secondary">Pipeline</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden md:table-cell">Type</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden lg:table-cell">Repository / Branch</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden sm:table-cell">Last Execution</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary">Status</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden xl:table-cell">Updated</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginated.map((pipeline) => {
                const lastRun = latestRunByPipeline.get(pipeline.id);
                return (
                  <TableRow
                    key={pipeline.id}
                    className="cursor-pointer"
                    onClick={() => router.push(`/pipelines/${pipeline.id}`)}
                  >
                    <TableCell className="px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">
                          {pipeline.name}
                        </p>
                        {pipeline.description && (
                          <p className="text-xs text-foreground-muted truncate max-w-[240px]">
                            {pipeline.description}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="px-4 py-3 hidden md:table-cell">
                      <DefinitionTypeBadge type={pipeline.definitionType} />
                    </TableCell>

                    <TableCell className="px-4 py-3 hidden lg:table-cell">
                      {pipeline.repoUrl ? (
                        <div className="flex items-center gap-1.5 text-xs font-mono text-foreground-secondary">
                          <GitBranch className="h-3.5 w-3.5 text-foreground-muted shrink-0" />
                          <span className="truncate max-w-[160px]">
                            {formatRepoDisplay(pipeline.repoUrl)}
                          </span>
                          {pipeline.branch && (
                            <span className="text-foreground-muted">/ {pipeline.branch}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs font-mono text-foreground-muted">
                          {pipeline.branch ? `branch: ${pipeline.branch}` : "workspace"}
                        </span>
                      )}
                    </TableCell>

                    <TableCell className="px-4 py-3 hidden sm:table-cell" onClick={(e) => e.stopPropagation()}>
                      {lastRun ? (
                        <Link
                          href={`/pipelines/${pipeline.id}/runs/${lastRun.id}`}
                          className="inline-flex items-center gap-2 hover:opacity-85 transition-opacity"
                        >
                          <RunStatusBadge status={lastRun.status} />
                          <span className="text-[11px] font-mono text-foreground-muted">
                            {formatRelativeTime(lastRun.startedAt)}
                          </span>
                        </Link>
                      ) : (
                        <span className="text-xs text-foreground-muted">No runs</span>
                      )}
                    </TableCell>

                    <TableCell className="px-4 py-3">
                      <PipelineStatusBadge status={pipeline.status} />
                    </TableCell>

                    <TableCell className="px-4 py-3 hidden xl:table-cell">
                      <span className="text-xs font-mono text-foreground-muted">
                        {formatRelativeTime(pipeline.updatedAt || pipeline.createdAt)}
                      </span>
                    </TableCell>

                    <TableCell className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        {canRun && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Run ${pipeline.name}`}
                            disabled={pipeline.status !== "ACTIVE"}
                            onClick={() => handleTrigger(pipeline)}
                            title={
                              pipeline.status === "ACTIVE"
                                ? "Trigger pipeline run"
                                : "Pipeline must be ACTIVE to run"
                            }
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label="Pipeline actions">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48 bg-surface border border-border">
                            <DropdownMenuItem
                              onClick={() => router.push(`/pipelines/${pipeline.id}`)}
                              className="cursor-pointer text-xs"
                            >
                              <Eye className="h-3.5 w-3.5 mr-2" />
                              View Details
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => router.push(`/pipelines/${pipeline.id}/editor`)}
                              className="cursor-pointer text-xs"
                            >
                              <Workflow className="h-3.5 w-3.5 mr-2" />
                              Visual Editor
                            </DropdownMenuItem>
                            {canRun && (
                              <DropdownMenuItem
                                onClick={() => handleTrigger(pipeline)}
                                disabled={pipeline.status !== "ACTIVE"}
                                className="cursor-pointer text-xs"
                              >
                                <Play className="h-3.5 w-3.5 mr-2" />
                                Run Pipeline
                              </DropdownMenuItem>
                            )}
                            {canManage && pipeline.status !== "RUNNING" && (
                              <DropdownMenuItem
                                onClick={() => handleToggleStatus(pipeline)}
                                className="cursor-pointer text-xs"
                              >
                                {pipeline.status === "ACTIVE" ? (
                                  <>
                                    <PauseCircle className="h-3.5 w-3.5 mr-2" />
                                    Pause Pipeline
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5 mr-2" />
                                    Activate Pipeline
                                  </>
                                )}
                              </DropdownMenuItem>
                            )}
                            {canManage && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() => setDeleteTarget(pipeline)}
                                  className="text-status-error focus:text-status-error cursor-pointer text-xs"
                                >
                                  <Trash2 className="h-3.5 w-3.5 mr-2" />
                                  Delete Pipeline
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <DataTablePagination
            page={safePage}
            pageSize={PAGE_SIZE}
            totalItems={filtered.length}
            onPageChange={setPage}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete pipeline"
        description={`Delete "${deleteTarget?.name}"? Its definition will be permanently removed.`}
        confirmLabel="Delete Pipeline"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
