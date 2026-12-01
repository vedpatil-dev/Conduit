"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Shield, Trash2, UserPlus, Users } from "lucide-react";
import {
  deleteUser,
  listUsers,
  ROLES,
  updateUserRole,
  type UserProfile,
} from "@/lib/users";
import { formatShortDate } from "@/lib/format";
import { canManageTeam, canViewTeam, type UserRole } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RoleBadge } from "@/components/shared/StatusBadge";
import { CreateUserDialog } from "@/components/team/CreateUserDialog";
import { RolePermissionsCard } from "@/components/team/RolePermissionsCard";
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

// Render the Team directory with React Query caching, search, role filtering, and ADMIN-only member mutations.
// Respects backend authorization by skipping GET /api/users when the signed-in role lacks view permission.
export default function TeamPage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);

  const canView = canViewTeam(currentUser?.role);
  const isAdmin = canManageTeam(currentUser?.role);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"ALL" | UserRole>("ALL");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: users = [],
    isLoading,
    error: queryError,
  } = useQuery({
    queryKey: ["users"],
    queryFn: listUsers,
    enabled: canView,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== "ALL" && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        (u.email || "").toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const handleRoleChange = async (member: UserProfile, newRole: string) => {
    setError(null);
    try {
      await updateUserRole(member.id, newRole);
      toast({
        title: "Role updated",
        description: `${member.username} → ${newRole}`,
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["users"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteUser(deleteTarget.id);
      toast({
        title: "Member removed",
        description: deleteTarget.username,
        variant: "success",
      });
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["users"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    } finally {
      setIsDeleting(false);
    }
  };

  if (!canView) {
    return (
      <EmptyState
        icon={Shield}
        title="Access Restricted"
        description="Only Admins and Managers can view workspace team members."
      />
    );
  }

  const displayError =
    error ||
    (queryError instanceof Error ? queryError.message : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team"
        description={`${users.length} account${users.length === 1 ? "" : "s"} in your workspace`}
        icon={Users}
      >
        {isAdmin && (
          <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
            <UserPlus className="h-3.5 w-3.5" />
            Add Member
          </Button>
        )}
      </PageHeader>

      <FeedbackAlert message={displayError} type="error" onClose={() => setError(null)} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search members by username or email..."
          containerClassName="w-full sm:max-w-sm"
        />

        <Select
          value={roleFilter}
          onValueChange={(v) => setRoleFilter(v as typeof roleFilter)}
        >
          <SelectTrigger className="h-9 w-44 text-xs">
            <SelectValue placeholder="All Roles" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Roles</SelectItem>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No matching team members"
          description="Try adjusting your search or role filter."
        />
      ) : (
        <div className="rounded-lg border border-border bg-surface overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-surface-elevated/60 hover:bg-surface-elevated/60">
                <TableHead className="px-4 text-xs text-foreground-secondary">User</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden sm:table-cell">Email</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary">Role</TableHead>
                <TableHead className="px-4 text-xs text-foreground-secondary hidden md:table-cell">Created</TableHead>
                {isAdmin && (
                  <TableHead className="px-4 text-xs text-foreground-secondary text-right">Actions</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((member) => {
                const isSelf = member.id === currentUser?.id;
                return (
                  <TableRow key={member.id}>
                    <TableCell className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="size-8 rounded-lg bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-xs font-semibold shrink-0">
                          {member.username.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">
                            {member.username}
                            {isSelf && (
                              <span className="ml-2 text-[10px] font-mono uppercase tracking-wider text-foreground-muted">
                                (you)
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-foreground-muted sm:hidden truncate">
                            {member.email || "—"}
                          </p>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="px-4 py-3 hidden sm:table-cell">
                      <span className="text-xs text-foreground-secondary">
                        {member.email || "—"}
                      </span>
                    </TableCell>

                    <TableCell className="px-4 py-3">
                      {isAdmin && !isSelf ? (
                        <Select
                          value={member.role}
                          onValueChange={(val) => handleRoleChange(member, val)}
                        >
                          <SelectTrigger className="h-8 w-40 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ROLES.map((role) => (
                              <SelectItem key={role} value={role} className="text-xs">
                                {role}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <RoleBadge role={member.role} />
                      )}
                    </TableCell>

                    <TableCell className="px-4 py-3 text-xs font-mono text-foreground-muted hidden md:table-cell">
                      {formatShortDate(member.createdAt)}
                    </TableCell>

                    {isAdmin && (
                      <TableCell className="px-4 py-3 text-right">
                        {!isSelf && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${member.username}`}
                            onClick={() => setDeleteTarget(member)}
                            className="text-foreground-muted hover:text-status-error hover:bg-status-error/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <RolePermissionsCard />

      <CreateUserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => {
          toast({ title: "Team member created", variant: "success" });
          queryClient.invalidateQueries({ queryKey: ["users"] });
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete user account"
        description={`Remove "${deleteTarget?.username}" from the workspace? Their active refresh sessions will no longer work.`}
        confirmLabel="Delete Account"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
