"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listPipelines,
  deletePipeline,
  updatePipeline,
  type Pipeline,
  STATUS_COLORS,
  TRIGGER_LABELS,
  DEFINITION_LABELS,
  DEFINITION_COLORS,
} from "@/lib/pipelines";
import { triggerPipeline } from "@/lib/runs";
import {
  GitMerge,
  Plus,
  Trash2,
  Check,
  AlertTriangle,
  X,
  GitBranch,
  Clock,
  Webhook,
  Play,
  MoreHorizontal,
  Circle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/ui/page-header";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";

export default function PipelinesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const { data: pipelines = [], isLoading, error: queryError } = useQuery({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
    refetchInterval: 2000, // Background polling every 2s
  });

  const displayError = error || (queryError instanceof Error ? queryError.message : queryError ? "Failed to load pipelines" : null);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  const handleTrigger = async (pipelineId: string) => {
    try {
      await triggerPipeline(pipelineId);
      showSuccess("Pipeline triggered — view details to track progress");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger pipeline");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deletePipeline(id);
      setDeleteConfirm(null);
      showSuccess("Pipeline deleted successfully");
      queryClient.invalidateQueries({ queryKey: ["pipelines"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete pipeline");
    }
  };



  const triggerIcon = (trigger: string) => {
    switch (trigger) {
      case "WEBHOOK": return <Webhook className="h-3.5 w-3.5" />;
      case "CRON": return <Clock className="h-3.5 w-3.5" />;
      default: return <Play className="h-3.5 w-3.5" />;
    }
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pipelines"
        description={`${pipelines.length} pipeline${pipelines.length !== 1 ? "s" : ""} configured`}
        icon={GitMerge}
      >
        <Button className="gap-2" onClick={() => router.push("/pipelines/new")}>
          <Plus className="h-4 w-4" />
          New Pipeline
        </Button>
      </PageHeader>

      <FeedbackAlert message={successMsg} type="success" />
      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      {/* Pipelines table */}
      {isLoading ? (
        <div className="flex items-center justify-center h-40 text-muted-foreground">Loading...</div>
      ) : pipelines.length === 0 ? (
        <EmptyState
          icon={GitMerge}
          title="No pipelines yet"
          description="Create your first CI/CD pipeline — choose from ConduitFile, Script, or Freestyle."
          actionLabel="Create Pipeline"
          onAction={() => router.push("/pipelines/new")}
        />
      ) : (
        <div className="border rounded-xl overflow-hidden bg-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="px-4 py-3">Pipeline</TableHead>
                <TableHead className="px-4 py-3 hidden md:table-cell">Definition</TableHead>
                <TableHead className="px-4 py-3 hidden lg:table-cell">Repository</TableHead>
                <TableHead className="px-4 py-3 hidden lg:table-cell">Trigger</TableHead>
                <TableHead className="px-4 py-3">Status</TableHead>
                <TableHead className="px-4 py-3 hidden md:table-cell">Created</TableHead>
                <TableHead className="px-4 py-3 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pipelines.map((pipeline) => (
                <TableRow
                  key={pipeline.id}
                  className="cursor-pointer"
                  onClick={() => router.push(`/pipelines/${pipeline.id}`)}
                >
                  {/* Name */}
                  <TableCell className="px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">{pipeline.name}</p>
                      {pipeline.description && (
                        <p className="text-xs text-muted-foreground truncate max-w-[200px]">{pipeline.description}</p>
                      )}
                    </div>
                  </TableCell>

                  {/* Definition type */}
                  <TableCell className="px-4 py-3 hidden md:table-cell">
                    <Badge variant="outline" className={DEFINITION_COLORS[pipeline.definitionType] || ""}>
                      {DEFINITION_LABELS[pipeline.definitionType] || pipeline.definitionType}
                    </Badge>
                  </TableCell>

                  {/* Repo */}
                  <TableCell className="px-4 py-3 hidden lg:table-cell">
                    {pipeline.repoUrl ? (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <GitBranch className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate max-w-[160px]">
                          {pipeline.repoUrl.replace(/^https?:\/\/(github\.com|gitlab\.com)\//, "")}
                        </span>
                        {pipeline.branch && (
                          <span className="text-foreground/70 font-medium">/ {pipeline.branch}</span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>

                  {/* Trigger */}
                  <TableCell className="px-4 py-3 hidden lg:table-cell">
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      {triggerIcon(pipeline.trigger)}
                      {TRIGGER_LABELS[pipeline.trigger] || pipeline.trigger}
                    </span>
                  </TableCell>

                  {/* Status */}
                  <TableCell className="px-4 py-3">
                    <Badge variant="outline" className={STATUS_COLORS[pipeline.status] || ""}>
                      {pipeline.status}
                    </Badge>
                  </TableCell>

                  {/* Created */}
                  <TableCell className="px-4 py-3 hidden md:table-cell">
                    <span className="text-xs text-muted-foreground">{formatDate(pipeline.createdAt)}</span>
                  </TableCell>

                  {/* Actions */}
                  <TableCell className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    {deleteConfirm === pipeline.id ? (
                      <div className="inline-flex items-center gap-2">
                        <span className="text-xs text-destructive">Delete?</span>
                        <Button size="sm" variant="destructive" className="h-7 text-xs px-2" onClick={() => handleDelete(pipeline.id)}>Yes</Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs px-2" onClick={() => setDeleteConfirm(null)}>No</Button>
                      </div>
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8 p-0">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => router.push(`/pipelines/${pipeline.id}`)}>
                            <Circle className="h-3.5 w-3.5 mr-2" /> View Details
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => handleTrigger(pipeline.id)}
                            disabled={pipeline.status !== "ACTIVE"}
                          >
                            <Play className="h-3.5 w-3.5 mr-2" /> Run Pipeline
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleteConfirm(pipeline.id)}>
                            <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
