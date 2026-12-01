"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  Clock,
  Code2,
  Container,
  Edit3,
  FileCode2,
  GitBranch,
  GitMerge,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Server,
  Terminal,
  Trash2,
  Webhook,
  Workflow,
} from "lucide-react";
import {
  deletePipeline,
  getPipeline,
  TRIGGER_LABELS,
  updatePipeline,
  type UpdatePipelineRequest,
} from "@/lib/pipelines";
import { listRuns, triggerPipeline } from "@/lib/runs";
import { listCredentials } from "@/lib/credentials";
import { getCredentialEnvPreview } from "@/lib/pipeline-validation";
import { formatDateTime, formatDuration, formatShortDate } from "@/lib/format";
import { canManagePipelines, canTriggerOrCancelRuns } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DefinitionTypeBadge,
  PipelineStatusBadge,
  RunStatusBadge,
} from "@/components/shared/StatusBadge";
import { ExecutionGraph } from "@/components/executions/ExecutionGraph";
import { PipelineForm } from "@/components/pipelines/PipelineForm";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// Present modular pipeline inspection, execution preview, editing, and visual editor navigation.
// Uses PipelineForm for edits so saved visual stages and credentials remain intact.
export default function PipelineDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);

  const canManage = canManagePipelines(user?.role);
  const canRun = canTriggerOrCancelRuns(user?.role);

  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTriggering, setIsTriggering] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: pipeline = null,
    isLoading,
    error: pipelineError,
  } = useQuery({
    queryKey: ["pipeline", id],
    queryFn: () => getPipeline(id),
  });

  const { data: credentials = [] } = useQuery({
    queryKey: ["credentials"],
    queryFn: listCredentials,
  });

  const { data: recentRuns = [] } = useQuery({
    queryKey: ["runs", id],
    queryFn: () => listRuns(id),
    refetchInterval: 5000,
  });

  const handleTrigger = async () => {
    setIsTriggering(true);
    setError(null);
    try {
      const run = await triggerPipeline(id);
      toast({
        title: "Execution started",
        description: `Run #${run.id.slice(0, 8)}`,
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["runs", id] });
      queryClient.invalidateQueries({ queryKey: ["pipeline", id] });
      router.push(`/pipelines/${id}/runs/${run.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger pipeline");
    } finally {
      setIsTriggering(false);
    }
  };

  const handleSave = async (payload: UpdatePipelineRequest) => {
    setIsSaving(true);
    setError(null);
    try {
      await updatePipeline(id, payload);
      await queryClient.invalidateQueries({ queryKey: ["pipeline", id] });
      await queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      setIsEditing(false);
      toast({
        title: "Pipeline updated",
        description: payload.name || pipeline?.name,
        variant: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pipeline");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    setError(null);
    try {
      await deletePipeline(id);
      await queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      toast({ title: "Pipeline deleted", variant: "success" });
      router.push("/pipelines");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete pipeline");
      setIsDeleting(false);
    }
  };

  const triggerIcon = (trigger: string) => {
    if (trigger === "WEBHOOK") return <Webhook className="h-3.5 w-3.5 text-foreground-muted" />;
    if (trigger === "CRON") return <Clock className="h-3.5 w-3.5 text-foreground-muted" />;
    return <Play className="h-3.5 w-3.5 text-foreground-muted" />;
  };

  const displayError =
    error ||
    (pipelineError instanceof Error ? pipelineError.message : null);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-full rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Skeleton className="h-64 w-full rounded-lg" />
          <Skeleton className="h-64 w-full lg:col-span-2 rounded-lg" />
        </div>
      </div>
    );
  }

  if (!pipeline) {
    return (
      <EmptyState
        icon={GitMerge}
        title="Pipeline not found"
        description={displayError || "This pipeline does not exist or has been deleted."}
        actionLabel="Back to Pipelines"
        onAction={() => router.push("/pipelines")}
      />
    );
  }

  const boundCredentials = credentials.filter((c) =>
    pipeline.credentialIds?.includes(c.id)
  );
  const gitCred = credentials.find((c) => c.id === pipeline.gitCredentialId);
  const dockerCred = credentials.find((c) => c.id === pipeline.dockerCredentialId);

  return (
    <div className="space-y-6">
      <PageHeader
        title={pipeline.name}
        icon={GitMerge}
        onBack={() => router.push("/pipelines")}
        description={
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <DefinitionTypeBadge type={pipeline.definitionType} />
            <PipelineStatusBadge status={pipeline.status} />
            {pipeline.description && (
              <span className="text-foreground-secondary">{pipeline.description}</span>
            )}
          </div>
        }
      >
        {!isEditing && (
          <>
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={`/pipelines/${id}/editor`}>
                <Workflow className="h-3.5 w-3.5" />
                Visual Editor
              </Link>
            </Button>
            {canRun && (
              <Button
                size="sm"
                className="gap-1.5"
                onClick={handleTrigger}
                disabled={isTriggering || pipeline.status !== "ACTIVE"}
              >
                {isTriggering ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {isTriggering ? "Starting..." : "Run Pipeline"}
              </Button>
            )}
            {canManage && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setIsEditing(true)}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              </>
            )}
          </>
        )}
      </PageHeader>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      {isEditing ? (
        <PipelineForm
          mode="edit"
          credentials={credentials}
          initialValues={{
            name: pipeline.name,
            description: pipeline.description,
            repoUrl: pipeline.repoUrl,
            branch: pipeline.branch,
            definitionType: pipeline.definitionType,
            conduitFilePath: pipeline.conduitFilePath,
            script: pipeline.script,
            buildSteps: pipeline.buildSteps,
            stages: pipeline.stages,
            trigger: pipeline.trigger,
            cronExpression: pipeline.cronExpression,
            status: pipeline.status === "RUNNING" ? "ACTIVE" : pipeline.status,
            credentialIds: pipeline.credentialIds,
            gitCredentialId: pipeline.gitCredentialId,
            dockerImage: pipeline.dockerImage,
            dockerRegistry: pipeline.dockerRegistry,
            dockerCredentialId: pipeline.dockerCredentialId,
            dockerPlatform: pipeline.dockerPlatform,
            executionMode: pipeline.executionMode,
            agentId: pipeline.agentId,
            agentLabels: pipeline.agentLabels,
          }}
          submitLabel="Save Changes"
          isSubmitting={isSaving}
          serverError={error}
          onClearServerError={() => setError(null)}
          onCancel={() => setIsEditing(false)}
          onSubmit={handleSave}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Metadata Sidebar */}
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                Configuration
              </h2>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-[11px] font-medium text-foreground-muted">Trigger</dt>
                  <dd className="flex items-center gap-1.5 text-xs text-foreground mt-1">
                    {triggerIcon(pipeline.trigger)}
                    <span>{TRIGGER_LABELS[pipeline.trigger] || pipeline.trigger}</span>
                    {pipeline.trigger === "CRON" && pipeline.cronExpression && (
                      <code className="ml-1 rounded bg-surface-elevated px-1.5 py-0.5 text-[11px] font-mono">
                        {pipeline.cronExpression}
                      </code>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium text-foreground-muted">Repository</dt>
                  <dd className="mt-1 space-y-0.5">
                    {pipeline.repoUrl ? (
                      <div className="flex items-center gap-1.5 text-xs font-mono text-foreground break-all">
                        <GitBranch className="h-3.5 w-3.5 text-foreground-muted shrink-0" />
                        <span>{pipeline.repoUrl}</span>
                      </div>
                    ) : (
                      <span className="text-xs text-foreground-muted">Local workspace only</span>
                    )}
                    <p className="text-xs font-mono text-foreground-secondary">
                      Branch: {pipeline.branch || "main"}
                    </p>
                    {gitCred && (
                      <p className="text-[11px] font-mono text-foreground-muted mt-0.5">
                        Git auth: {gitCred.name}
                      </p>
                    )}
                  </dd>
                </div>

                {(pipeline.dockerImage || pipeline.dockerRegistry || pipeline.dockerPlatform || dockerCred) && (
                  <div>
                    <dt className="text-[11px] font-medium text-foreground-muted">Docker Runtime</dt>
                    <dd className="mt-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-mono text-foreground">
                        <Container className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span>{pipeline.dockerImage || "Host shell"}</span>
                      </div>
                      {pipeline.dockerPlatform && (
                        <p className="text-[11px] font-mono text-foreground-secondary">
                          Platform: {pipeline.dockerPlatform}
                        </p>
                      )}
                      {pipeline.dockerRegistry && (
                        <p className="text-[11px] font-mono text-foreground-secondary">
                          Registry: {pipeline.dockerRegistry}
                        </p>
                      )}
                      {dockerCred && (
                        <p className="text-[11px] font-mono text-foreground-muted">
                          Auth: {dockerCred.name}
                        </p>
                      )}
                    </dd>
                  </div>
                )}

                <div>
                  <dt className="text-[11px] font-medium text-foreground-muted">Execution Target</dt>
                  <dd className="mt-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-mono text-foreground">
                      <Server className="h-3.5 w-3.5 text-foreground-muted shrink-0" />
                      <span>
                        {pipeline.executionMode === "AGENT"
                          ? pipeline.agentId
                            ? `Agent ${pipeline.agentId.slice(0, 8)}`
                            : "Remote Agent"
                          : "Local Runner"}
                      </span>
                    </div>
                    {pipeline.executionMode === "AGENT" &&
                      pipeline.agentLabels &&
                      pipeline.agentLabels.length > 0 && (
                        <p className="text-[11px] font-mono text-foreground-muted">
                          Labels: {pipeline.agentLabels.join(", ")}
                        </p>
                      )}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium text-foreground-muted">Created</dt>
                  <dd className="flex items-center gap-1.5 text-xs font-mono text-foreground-secondary mt-1">
                    <Calendar className="h-3.5 w-3.5 text-foreground-muted" />
                    {formatShortDate(pipeline.createdAt)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5" />
                  Bound Credentials
                </h2>
                <span className="text-[11px] font-mono text-foreground-muted">
                  {boundCredentials.length}
                </span>
              </div>
              {boundCredentials.length === 0 ? (
                <p className="text-xs text-foreground-muted">
                  No credentials attached to this pipeline.
                </p>
              ) : (
                <div className="space-y-2">
                  {boundCredentials.map((cred) => (
                    <div
                      key={cred.id}
                      className="rounded-lg border border-border bg-background/60 px-3 py-2 space-y-0.5"
                    >
                      <p className="text-xs font-medium text-foreground truncate">
                        {cred.name}
                      </p>
                      <p className="text-[11px] font-mono text-foreground-muted truncate">
                        {getCredentialEnvPreview(cred.name, cred.type).join(", ")}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Main Pane */}
          <div className="lg:col-span-2 space-y-6">
            {/* Interactive Graph Preview */}
            <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Layers className="h-4 w-4 text-primary" />
                  Workflow Topology
                </h2>
                <Link
                  href={`/pipelines/${id}/editor`}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Open in Visual Editor →
                </Link>
              </div>
              <ExecutionGraph pipeline={pipeline} />
            </div>

            {/* Definition Detail */}
            {pipeline.definitionType === "CONDUIT_FILE" && (
              <div className="rounded-xl border border-border bg-surface p-5 space-y-2">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-foreground-muted" />
                  ConduitFile Path
                </h2>
                <code className="block rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono text-foreground">
                  {pipeline.conduitFilePath || "ConduitFile"}
                </code>
              </div>
            )}

            {pipeline.definitionType === "SCRIPT" && (
              <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-foreground-muted" />
                  Pipeline Script
                </h2>
                <pre className="rounded-lg border border-border bg-background p-4 text-xs font-mono text-foreground overflow-x-auto max-h-80">
                  {pipeline.script || "// No script defined"}
                </pre>
              </div>
            )}

            {pipeline.definitionType === "FREESTYLE" && (
              <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-foreground-muted" />
                  Configured Steps ({pipeline.stages?.length || pipeline.buildSteps?.length || 0})
                </h2>
                {pipeline.stages && pipeline.stages.length > 0 ? (
                  <div className="space-y-2">
                    {[...pipeline.stages]
                      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                      .map((stage, idx) => (
                        <div
                          key={stage.id || idx}
                          className="flex items-center gap-3 rounded-lg border border-border bg-background/60 px-3.5 py-2.5"
                        >
                          <span className="inline-flex items-center justify-center size-6 rounded bg-surface-elevated border border-border text-xs font-mono text-foreground-muted shrink-0">
                            {idx + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-foreground truncate">
                              {stage.name}
                            </p>
                            <p className="text-[11px] font-mono text-foreground-muted truncate mt-0.5">
                              $ {stage.command}
                            </p>
                          </div>
                          <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-[10px] font-mono text-foreground-secondary shrink-0">
                            {stage.type}
                          </span>
                        </div>
                      ))}
                  </div>
                ) : pipeline.buildSteps && pipeline.buildSteps.length > 0 ? (
                  <div className="space-y-2">
                    {[...pipeline.buildSteps]
                      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                      .map((step, idx) => (
                        <div
                          key={step.id || idx}
                          className="flex items-center gap-3 rounded-lg border border-border bg-background/60 px-3.5 py-2.5"
                        >
                          <span className="inline-flex items-center justify-center size-6 rounded bg-surface-elevated border border-border text-xs font-mono text-foreground-muted shrink-0">
                            {idx + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-foreground truncate">
                              {step.name || `Step ${idx + 1}`}
                            </p>
                            <p className="text-[11px] font-mono text-foreground-muted truncate mt-0.5">
                              $ {step.command}
                            </p>
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className="text-xs text-foreground-muted">
                    No build steps defined yet. Add steps in Edit mode or in the Visual Editor.
                  </p>
                )}
              </div>
            )}

            {/* Recent Runs */}
            <div className="rounded-xl border border-border bg-surface overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">
                  Recent Executions
                </h2>
                <span className="text-xs font-mono text-foreground-muted">
                  {recentRuns.length} run{recentRuns.length === 1 ? "" : "s"}
                </span>
              </div>

              {recentRuns.length === 0 ? (
                <div className="py-10 text-center text-xs text-foreground-muted">
                  No executions recorded for this pipeline yet.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-surface-elevated/60 hover:bg-surface-elevated/60">
                      <TableHead className="px-4 text-xs text-foreground-secondary">Run ID</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary">Status</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary hidden sm:table-cell">Started</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary text-right">Duration</TableHead>
                      <TableHead className="px-4 text-xs text-foreground-secondary text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentRuns.slice(0, 10).map((run) => (
                      <TableRow
                        key={run.id}
                        className="cursor-pointer"
                        onClick={() => router.push(`/pipelines/${id}/runs/${run.id}`)}
                      >
                        <TableCell className="px-4 py-2.5 font-mono text-xs text-foreground">
                          #{run.id.slice(0, 8)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5">
                          <RunStatusBadge status={run.status} />
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-xs font-mono text-foreground-muted hidden sm:table-cell">
                          {formatDateTime(run.startedAt)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right text-xs font-mono text-foreground-secondary tabular-nums">
                          {formatDuration(run.durationMs)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right">
                          <Link
                            href={`/pipelines/${id}/runs/${run.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            View Run →
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete pipeline"
        description={`Delete "${pipeline.name}"? This action cannot be undone.`}
        confirmLabel="Delete Pipeline"
        isLoading={isDeleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
