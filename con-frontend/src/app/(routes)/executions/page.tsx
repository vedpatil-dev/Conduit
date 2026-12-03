"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, GitBranch, RotateCw, StopCircle } from "lucide-react";
import { cancelRun, listRuns, type Run, type RunStatus } from "@/lib/runs";
import { listPipelines } from "@/lib/pipelines";
import { formatDuration, formatRelativeTime } from "@/lib/format";
import { canTriggerOrCancelRuns } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { RunStatusBadge } from "@/components/shared/StatusBadge";
import { DataTablePagination } from "@/components/shared/DataTablePagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const PAGE_SIZE = 15;

// Provide a dedicated Executions workspace view backed by GET /api/runs with live polling, filters, and cancellation.
// Gives operators a unified cross-pipeline run log without fabricating unavailable backend views.
export default function ExecutionsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);
  const canCancel = canTriggerOrCancelRuns(user?.role);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | RunStatus>("ALL");
  const [pipelineFilter, setPipelineFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const {
    data: runs = [],
    isLoading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: ["runs"],
    queryFn: () => listRuns(),
    refetchInterval: 5000,
  });

  const { data: pipelines = [] } = useQuery({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((run) => {
      if (statusFilter !== "ALL" && run.status !== statusFilter) return false;
      if (pipelineFilter !== "ALL" && run.pipelineId !== pipelineFilter) return false;
      if (!q) return true;
      return (
        run.pipelineName.toLowerCase().includes(q) ||
        run.id.toLowerCase().includes(q) ||
        (run.branch || "").toLowerCase().includes(q)
      );
    });
  }, [runs, search, statusFilter, pipelineFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleCancel = async (run: Run) => {
    setError(null);
    try {
      await cancelRun(run.id);
      toast({
        title: "Execution cancelled",
        description: `${run.pipelineName} #${run.id.slice(0, 8)}`,
        variant: "warning",
      });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel execution");
    }
  };

  const displayError =
    error ||
    (queryError instanceof Error ? queryError.message : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executions"
        description={`${runs.length} recorded run${runs.length === 1 ? "" : "s"} across workspace pipelines`}
        icon={Activity}
      >
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => refetch()}>
          <RotateCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </PageHeader>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search by pipeline, run ID, or branch..."
          containerClassName="w-full md:max-w-sm"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={pipelineFilter}
            onValueChange={(v) => {
              setPipelineFilter(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-9 w-44 text-xs">
              <SelectValue placeholder="All Pipelines" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Pipelines</SelectItem>
              {pipelines.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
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
              <SelectItem value="RUNNING">Running</SelectItem>
              <SelectItem value="QUEUED">Queued</SelectItem>
              <SelectItem value="PASSED">Passed</SelectItem>
              <SelectItem value="FAILED">Failed</SelectItem>
              <SelectItem value="CANCELLED">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet"
          description="Trigger a pipeline from the Pipelines view to inspect live stage progress and logs here."
          actionLabel="View Pipelines"
          onAction={() => router.push("/pipelines")}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No matching executions"
          description="Try clearing your search query or switching status filters."
          secondaryAction={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setStatusFilter("ALL");
                setPipelineFilter("ALL");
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
                <TableHead className="px-4 text-xs text-foreground-secondary">Run ID</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden md:table-cell">Branch</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden lg:table-cell">Trigger</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary">Status</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary text-right">Duration</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary text-right hidden sm:table-cell">Started</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginated.map((run) => {
                const isActive = run.status === "RUNNING" || run.status === "QUEUED";
                return (
                  <TableRow
                    key={run.id}
                    className="cursor-pointer"
                    onClick={() => router.push(`/pipelines/${run.pipelineId}/runs/${run.id}`)}
                  >
                    <TableCell className="px-4 py-2.5 font-medium text-foreground">
                      {run.pipelineName}
                    </TableCell>
                    <TableCell className="px-4 py-2.5 font-mono text-xs text-foreground-muted">
                      #{run.id.slice(0, 8)}
                    </TableCell>
                    <TableCell className="px-4 py-2.5 hidden md:table-cell">
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground-secondary">
                        <GitBranch className="h-3 w-3 text-foreground-muted" />
                        {run.branch || "main"}
                      </span>
                    </TableCell>
                    <TableCell className="px-4 py-2.5 text-xs font-mono text-foreground-muted hidden lg:table-cell">
                      {run.trigger || "MANUAL"}
                    </TableCell>
                    <TableCell className="px-4 py-2.5">
                      <RunStatusBadge status={run.status} />
                    </TableCell>
                    <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-foreground-secondary tabular-nums">
                      {formatDuration(run.durationMs)}
                    </TableCell>
                    <TableCell className="px-4 py-2.5 text-right font-mono text-xs text-foreground-muted hidden sm:table-cell">
                      {formatRelativeTime(run.startedAt)}
                    </TableCell>
                    <TableCell
                      className="px-4 py-2.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-2">
                        {canCancel && isActive && (
                          <Button
                            variant="destructive"
                            size="xs"
                            className="gap-1"
                            onClick={() => handleCancel(run)}
                          >
                            <StopCircle className="h-3 w-3" />
                            Cancel
                          </Button>
                        )}
                        <Link
                          href={`/pipelines/${run.pipelineId}/runs/${run.id}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Open
                        </Link>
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
    </div>
  );
}
