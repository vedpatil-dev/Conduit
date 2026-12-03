"use client";

import React from "react";
import { Shield } from "lucide-react";
import { ROLE_DESCRIPTIONS, ROLES } from "@/lib/users";
import { RoleBadge } from "@/components/shared/StatusBadge";

// Display the complete five-role RBAC matrix including SERVICE_ACCOUNT so admins know exact access boundaries.
// Keeps authorization rules transparent without cluttering the member table.
export function RolePermissionsCard() {
  return (
    <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-primary" />
        <div>
          <h2 className="text-sm font-semibold text-foreground">Role Permissions</h2>
          <p className="text-xs text-foreground-muted">
            Enforced server-side across all API endpoints.
          </p>
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((role) => (
          <div
            key={role}
            className="rounded-lg border border-border-subtle bg-background/60 p-3 space-y-1.5"
          >
            <RoleBadge role={role} />
            <p className="text-xs text-foreground-secondary leading-relaxed">
              {ROLE_DESCRIPTIONS[role]}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
