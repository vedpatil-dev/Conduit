"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Edit3,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  deleteCredential,
  listCredentials,
  type CredentialSummary,
  type CredentialType,
} from "@/lib/credentials";
import { getCredentialEnvPreview } from "@/lib/pipeline-validation";
import { formatRelativeTime, formatShortDate } from "@/lib/format";
import { canManageCredentials } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CredentialTypeBadge } from "@/components/shared/StatusBadge";
import { CredentialDialog } from "@/components/credentials/CredentialDialog";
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

// Present sanitized credentials with edit/create modal, masked secret indicators, and RBAC-gated mutations.
// Never displays or caches plaintext secret values in the browser.
export default function CredentialsPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);
  const canManage = canManageCredentials(user?.role);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | CredentialType>("ALL");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCredential, setEditingCredential] = useState<CredentialSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CredentialSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: credentials = [],
    isLoading,
    error: queryError,
  } = useQuery({
    queryKey: ["credentials"],
    queryFn: listCredentials,
    refetchInterval: 10000,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return credentials.filter((cred) => {
      if (typeFilter !== "ALL" && cred.type !== typeFilter) return false;
      if (!q) return true;
      return (
        cred.name.toLowerCase().includes(q) ||
        (cred.description || "").toLowerCase().includes(q)
      );
    });
  }, [credentials, search, typeFilter]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteCredential(deleteTarget.id);
      toast({
        title: "Credential deleted",
        description: deleteTarget.name,
        variant: "success",
      });
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete credential");
    } finally {
      setIsDeleting(false);
    }
  };

  const displayError =
    error ||
    (queryError instanceof Error ? queryError.message : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credentials"
        description={`${credentials.length} encrypted credential${credentials.length === 1 ? "" : "s"} in workspace`}
        icon={KeyRound}
      >
        {canManage && (
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => {
              setEditingCredential(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Credential
          </Button>
        )}
      </PageHeader>

      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface px-4 py-3 text-xs text-foreground-secondary">
        <ShieldCheck className="h-4 w-4 text-status-success shrink-0 mt-0.5" />
        <p>
          Secret fields are encrypted at rest, sanitized in API responses, and automatically scrubbed from pipeline execution logs.
          {!canManage && " Your role has read-only visibility into credential names and types."}
        </p>
      </div>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search credentials by name or description..."
          containerClassName="w-full sm:max-w-sm"
        />

        <Select
          value={typeFilter}
          onValueChange={(v) => setTypeFilter(v as typeof typeFilter)}
        >
          <SelectTrigger className="h-9 w-48 text-xs">
            <SelectValue placeholder="All Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Types</SelectItem>
            <SelectItem value="USERNAME_PASSWORD">Username & Password</SelectItem>
            <SelectItem value="SECRET_TEXT">Secret Text</SelectItem>
            <SelectItem value="SSH_KEY">SSH Key</SelectItem>
            <SelectItem value="TOKEN">Token</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : credentials.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No credentials stored"
          description="Add tokens, SSH keys, or username/password pairs to inject them securely into pipeline stages."
          actionLabel={canManage ? "Add Credential" : undefined}
          onAction={
            canManage
              ? () => {
                  setEditingCredential(null);
                  setDialogOpen(true);
                }
              : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No matching credentials"
          description="Clear your search query or type filter to see stored credentials."
          secondaryAction={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setTypeFilter("ALL");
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
                <TableHead className="px-4 text-xs text-foreground-secondary">Credential</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary">Type</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden lg:table-cell">Env Variables</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden md:table-cell">Created</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden md:table-cell">Updated</TableHead>
                {canManage && (
                  <TableHead className="px-4 text-xs text-foreground-secondary text-right">Actions</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((cred) => {
                const envVars = getCredentialEnvPreview(cred.name, cred.type);
                return (
                  <TableRow key={cred.id}>
                    <TableCell className="px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {cred.name}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded bg-surface-elevated border border-border-subtle px-1.5 py-0.5 text-[10px] font-mono text-foreground-muted">
                            <Lock className="h-2.5 w-2.5" />
                            ••••••••
                          </span>
                        </div>
                        {cred.description && (
                          <p className="text-xs text-foreground-muted truncate max-w-[260px] mt-0.5">
                            {cred.description}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <CredentialTypeBadge type={cred.type} />
                    </TableCell>
                    <TableCell className="px-4 py-3 hidden lg:table-cell">
                      <code className="text-[11px] font-mono text-foreground-secondary">
                        {envVars.join(", ")}
                      </code>
                    </TableCell>
                    <TableCell className="px-4 py-3 text-xs font-mono text-foreground-muted hidden md:table-cell">
                      {formatShortDate(cred.createdAt)}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-xs font-mono text-foreground-muted hidden md:table-cell">
                      {formatRelativeTime(cred.updatedAt || cred.createdAt)}
                    </TableCell>
                    {canManage && (
                      <TableCell className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Edit ${cred.name}`}
                            onClick={() => {
                              setEditingCredential(cred);
                              setDialogOpen(true);
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${cred.name}`}
                            onClick={() => setDeleteTarget(cred)}
                            className="text-foreground-muted hover:text-status-error hover:bg-status-error/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <CredentialDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editingCredential={editingCredential}
        onSaved={(message) => {
          toast({ title: message, variant: "success" });
          queryClient.invalidateQueries({ queryKey: ["credentials"] });
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete credential"
        description={`Delete "${deleteTarget?.name}"? Any pipeline referencing this credential will no longer receive it during runs.`}
        confirmLabel="Delete Credential"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
