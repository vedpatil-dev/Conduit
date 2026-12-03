"use client";

import React from "react";
import {
  Ban,
  CheckCircle2,
  Clock,
  Code2,
  FileCode2,
  Key,
  KeyRound,
  Loader2,
  PauseCircle,
  PenLine,
  Play,
  Shield,
  Terminal,
  UserCheck,
  XCircle,
} from "lucide-react";
import type { DefinitionType, Pipeline } from "@/lib/pipelines";
import type { RunStatus } from "@/lib/runs";
import type { CredentialType } from "@/lib/credentials";
import type { UserRole } from "@/lib/permissions";
import { cn } from "@/lib/utils";

interface BadgeSpec {
  label: string;
  className: string;
  icon: React.ComponentType<{ className?: string }>;
  spin?: boolean;
}

const RUN_SPECS: Record<RunStatus, BadgeSpec> = {
  QUEUED: {
    label: "Queued",
    className: "text-status-pending bg-status-pending/10 border-status-pending/25",
    icon: Clock,
  },
  RUNNING: {
    label: "Running",
    className: "text-status-running bg-status-running/10 border-status-running/25",
    icon: Loader2,
    spin: true,
  },
  PASSED: {
    label: "Passed",
    className: "text-status-success bg-status-success/10 border-status-success/25",
    icon: CheckCircle2,
  },
  FAILED: {
    label: "Failed",
    className: "text-status-error bg-status-error/10 border-status-error/25",
    icon: XCircle,
  },
  CANCELLED: {
    label: "Cancelled",
    className: "text-status-skipped bg-status-skipped/10 border-status-skipped/25",
    icon: Ban,
  },
};

const PIPELINE_SPECS: Record<Pipeline["status"], BadgeSpec> = {
  ACTIVE: {
    label: "Active",
    className: "text-status-success bg-status-success/10 border-status-success/25",
    icon: CheckCircle2,
  },
  PAUSED: {
    label: "Paused",
    className: "text-status-warning bg-status-warning/10 border-status-warning/25",
    icon: PauseCircle,
  },
  DRAFT: {
    label: "Draft",
    className: "text-status-skipped bg-status-skipped/10 border-status-skipped/25",
    icon: PenLine,
  },
  RUNNING: {
    label: "Running",
    className: "text-status-running bg-status-running/10 border-status-running/25",
    icon: Play,
  },
};

const DEFINITION_SPECS: Record<DefinitionType, BadgeSpec> = {
  CONDUIT_FILE: {
    label: "ConduitFile",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: FileCode2,
  },
  SCRIPT: {
    label: "Script",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: Code2,
  },
  FREESTYLE: {
    label: "Freestyle",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: Terminal,
  },
};

const CREDENTIAL_SPECS: Record<CredentialType, BadgeSpec> = {
  USERNAME_PASSWORD: {
    label: "Username & Password",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: UserCheck,
  },
  SECRET_TEXT: {
    label: "Secret Text",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: KeyRound,
  },
  SSH_KEY: {
    label: "SSH Key",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: Key,
  },
  TOKEN: {
    label: "Token",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: Shield,
  },
};

const ROLE_SPECS: Record<UserRole, BadgeSpec> = {
  ADMIN: {
    label: "Admin",
    className: "text-status-error bg-status-error/10 border-status-error/25",
    icon: Shield,
  },
  MANAGER: {
    label: "Manager",
    className: "text-status-running bg-status-running/10 border-status-running/25",
    icon: Shield,
  },
  DEVELOPER: {
    label: "Developer",
    className: "text-status-success bg-status-success/10 border-status-success/25",
    icon: Code2,
  },
  VIEWER: {
    label: "Viewer",
    className: "text-foreground-secondary bg-surface-elevated border-border",
    icon: UserCheck,
  },
  SERVICE_ACCOUNT: {
    label: "Service Account",
    className: "text-status-warning bg-status-warning/10 border-status-warning/25",
    icon: Terminal,
  },
};

function RenderStatusBadge({ spec, className }: { spec: BadgeSpec; className?: string }) {
  const Icon = spec.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap leading-tight",
        spec.className,
        className
      )}
    >
      <Icon className={cn("h-3 w-3 shrink-0", spec.spin && "animate-spin")} />
      <span>{spec.label}</span>
    </span>
  );
}

// Always pair status icons with clear text labels so status is never conveyed through color alone.
// Standardizes status styling across Dashboard, Pipelines, Executions, Credentials, and Team pages.
export function RunStatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  return <RenderStatusBadge spec={RUN_SPECS[status] || RUN_SPECS.QUEUED} className={className} />;
}

export function PipelineStatusBadge({
  status,
  className,
}: {
  status: Pipeline["status"];
  className?: string;
}) {
  return (
    <RenderStatusBadge spec={PIPELINE_SPECS[status] || PIPELINE_SPECS.DRAFT} className={className} />
  );
}

export function DefinitionTypeBadge({
  type,
  className,
}: {
  type: DefinitionType;
  className?: string;
}) {
  return (
    <RenderStatusBadge
      spec={DEFINITION_SPECS[type] || DEFINITION_SPECS.FREESTYLE}
      className={className}
    />
  );
}

export function CredentialTypeBadge({
  type,
  className,
}: {
  type: CredentialType;
  className?: string;
}) {
  return (
    <RenderStatusBadge
      spec={CREDENTIAL_SPECS[type] || CREDENTIAL_SPECS.SECRET_TEXT}
      className={className}
    />
  );
}

export function RoleBadge({ role, className }: { role: UserRole; className?: string }) {
  return <RenderStatusBadge spec={ROLE_SPECS[role] || ROLE_SPECS.VIEWER} className={className} />;
}
