"use client";

import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Container,
  Cpu,
  FileCode2,
  KeyRound,
  Loader2,
  Plus,
  Save,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  DOCKER_PLATFORM_PRESETS,
  type BuildStep,
  type CreatePipelineRequest,
  type DefinitionType,
  type ExecutionMode,
  type Stage,
} from "@/lib/pipelines";
import { listAgents } from "@/lib/agents";
import type { CredentialSummary } from "@/lib/credentials";
import {
  getCredentialEnvPreview,
  validatePipelineForm,
} from "@/lib/pipeline-validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const DEFINITION_OPTIONS: {
  value: DefinitionType;
  label: string;
  desc: string;
  icon: typeof FileCode2;
}[] = [
  {
    value: "FREESTYLE",
    label: "Freestyle",
    desc: "Ordered shell steps and visual workflow stages.",
    icon: Terminal,
  },
  {
    value: "SCRIPT",
    label: "Script",
    desc: "Inline pipeline script with declarative stage blocks.",
    icon: Code2,
  },
  {
    value: "CONDUIT_FILE",
    label: "ConduitFile",
    desc: "Read pipeline configuration from a file in your repository.",
    icon: FileCode2,
  },
];

const DEFAULT_SCRIPT_TEMPLATE = `pipeline {
  agent any
  stages {
    stage('Build') {
      steps {
        sh 'echo "Building application..."'
      }
    }
    stage('Test') {
      steps {
        sh 'echo "Running test suite..."'
      }
    }
  }
}`;

export interface PipelineFormInitialValues {
  name?: string;
  description?: string;
  repoUrl?: string;
  branch?: string;
  definitionType?: DefinitionType;
  conduitFilePath?: string;
  script?: string;
  buildSteps?: BuildStep[];
  stages?: Stage[];
  trigger?: "MANUAL" | "WEBHOOK" | "CRON";
  cronExpression?: string;
  status?: "ACTIVE" | "PAUSED" | "DRAFT";
  credentialIds?: string[];
  gitCredentialId?: string | null;
  dockerImage?: string | null;
  dockerRegistry?: string | null;
  dockerCredentialId?: string | null;
  dockerPlatform?: string | null;
  executionMode?: ExecutionMode;
  agentId?: string | null;
  agentLabels?: string[];
}

const NO_CREDENTIAL_VALUE = "__none__";
const AUTO_PLATFORM_VALUE = "__auto__";
const ANY_AGENT_VALUE = "__any__";

interface PipelineFormProps {
  mode: "create" | "edit";
  initialValues?: PipelineFormInitialValues;
  credentials: CredentialSummary[];
  submitLabel: string;
  isSubmitting?: boolean;
  serverError?: string | null;
  onClearServerError?: () => void;
  onCancel: () => void;
  onSubmit: (
    payload: CreatePipelineRequest & { status?: "ACTIVE" | "PAUSED" | "DRAFT" }
  ) => Promise<void> | void;
}

// Provide a shared progressive-disclosure pipeline form for creation and metadata editing.
// Validates inputs against backend rules and preserves existing stages when editing metadata.
export function PipelineForm({
  mode,
  initialValues,
  credentials,
  submitLabel,
  isSubmitting = false,
  serverError = null,
  onClearServerError,
  onCancel,
  onSubmit,
}: PipelineFormProps) {
  const [name, setName] = useState(initialValues?.name ?? "");
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [definitionType, setDefinitionType] = useState<DefinitionType>(
    initialValues?.definitionType ?? "FREESTYLE"
  );
  const [repoUrl, setRepoUrl] = useState(initialValues?.repoUrl ?? "");
  const [branch, setBranch] = useState(initialValues?.branch ?? "main");
  const [conduitFilePath, setConduitFilePath] = useState(
    initialValues?.conduitFilePath || "ConduitFile"
  );
  const [script, setScript] = useState(
    initialValues?.script !== undefined
      ? initialValues.script
      : DEFAULT_SCRIPT_TEMPLATE
  );
  const [buildSteps, setBuildSteps] = useState<BuildStep[]>(
    initialValues?.buildSteps && initialValues.buildSteps.length > 0
      ? initialValues.buildSteps.map((s) => ({ ...s }))
      : [{ name: "Build", command: "" }]
  );
  const [trigger, setTrigger] = useState<"MANUAL" | "WEBHOOK" | "CRON">(
    initialValues?.trigger ?? "MANUAL"
  );
  const [cronExpression, setCronExpression] = useState(
    initialValues?.cronExpression ?? ""
  );
  const [status, setStatus] = useState<"ACTIVE" | "PAUSED" | "DRAFT">(
    initialValues?.status ?? "ACTIVE"
  );
  const [selectedCredentialIds, setSelectedCredentialIds] = useState<string[]>(
    initialValues?.credentialIds ?? []
  );
  const [gitCredentialId, setGitCredentialId] = useState<string>(
    initialValues?.gitCredentialId || ""
  );
  const [dockerImage, setDockerImage] = useState<string>(
    initialValues?.dockerImage || ""
  );
  const [dockerRegistry, setDockerRegistry] = useState<string>(
    initialValues?.dockerRegistry || ""
  );
  const [dockerCredentialId, setDockerCredentialId] = useState<string>(
    initialValues?.dockerCredentialId || ""
  );
  const [dockerPlatform, setDockerPlatform] = useState<string>(
    initialValues?.dockerPlatform || ""
  );
  const [executionMode, setExecutionMode] = useState<ExecutionMode>(
    initialValues?.executionMode ?? "LOCAL"
  );
  const [agentId, setAgentId] = useState<string>(initialValues?.agentId || "");
  const [agentLabelsInput, setAgentLabelsInput] = useState<string>(
    (initialValues?.agentLabels || []).join(", ")
  );
  const [showAdvancedSource, setShowAdvancedSource] = useState(
    Boolean(
      initialValues?.repoUrl ||
        initialValues?.gitCredentialId ||
        initialValues?.trigger === "CRON"
    )
  );
  const [showDockerConfig, setShowDockerConfig] = useState(
    Boolean(
      initialValues?.dockerImage ||
        initialValues?.dockerRegistry ||
        initialValues?.dockerCredentialId ||
        initialValues?.dockerPlatform
    )
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Query registered agents when configuring remote execution targets so operators can pick specific runners or labels.
  // Keeps agent selection synced without adding extra props across create and edit callers.
  const { data: agents = [] } = useQuery({
    queryKey: ["agents"],
    queryFn: listAgents,
  });

  const knownAgentLabels = useMemo(() => {
    const set = new Set<string>(["linux", "amd64", "arm64", "docker"]);
    for (const ag of agents) {
      for (const lbl of ag.labels || []) set.add(lbl);
      if (ag.os) set.add(ag.os);
      if (ag.arch) set.add(ag.arch);
    }
    return Array.from(set).slice(0, 12);
  }, [agents]);

  const addBuildStep = () => {
    setBuildSteps((prev) => [...prev, { name: "", command: "" }]);
  };

  const removeBuildStep = (index: number) => {
    setBuildSteps((prev) => prev.filter((_, i) => i !== index));
  };

  const moveBuildStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= buildSteps.length) return;
    setBuildSteps((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const updateBuildStep = (
    index: number,
    field: keyof BuildStep,
    value: string
  ) => {
    setBuildSteps((prev) =>
      prev.map((step, i) => (i === index ? { ...step, [field]: value } : step))
    );
  };

  const toggleCredential = (id: string) => {
    setSelectedCredentialIds((prev) =>
      prev.includes(id) ? prev.filter((cid) => cid !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validatePipelineForm({
      name,
      definitionType,
      repoUrl,
      branch,
      conduitFilePath,
      script,
      buildSteps,
      trigger,
      cronExpression,
      dockerImage,
      dockerRegistry,
      dockerPlatform,
    });
    setFieldErrors(validation.fieldErrors);
    if (!validation.valid) {
      return;
    }

    const cleanSteps = buildSteps
      .filter((s) => s.command.trim())
      .map((s, idx) => ({
        id: s.id,
        name: s.name.trim() || `Step ${idx + 1}`,
        command: s.command.trim(),
        order: idx,
      }));

    const normalizedAgentLabels = agentLabelsInput
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    await onSubmit({
      name: name.trim(),
      description: description.trim(),
      repoUrl: repoUrl.trim(),
      branch: branch.trim() || "main",
      definitionType,
      conduitFilePath:
        definitionType === "CONDUIT_FILE"
          ? conduitFilePath.trim() || "ConduitFile"
          : undefined,
      script: definitionType === "SCRIPT" ? script : undefined,
      buildSteps: definitionType === "FREESTYLE" ? cleanSteps : undefined,
      stages: initialValues?.stages,
      trigger,
      cronExpression: trigger === "CRON" ? cronExpression.trim() : undefined,
      credentialIds: selectedCredentialIds,
      gitCredentialId: gitCredentialId || "",
      dockerImage: dockerImage.trim(),
      dockerRegistry: dockerRegistry.trim(),
      dockerCredentialId: dockerCredentialId || "",
      dockerPlatform: dockerPlatform.trim(),
      executionMode,
      agentId: executionMode === "AGENT" ? agentId : "",
      agentLabels: executionMode === "AGENT" && !agentId ? normalizedAgentLabels : [],
      ...(mode === "edit" ? { status } : {}),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl">
      <FeedbackAlert
        message={serverError}
        type="error"
        onClose={onClearServerError}
      />

      {/* General Metadata */}
      <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              General Configuration
            </h2>
            <p className="text-xs text-foreground-muted mt-0.5">
              Identify the pipeline and how it is triggered.
            </p>
          </div>
          {mode === "edit" && (
            <div className="w-36">
              <Select
                value={status}
                onValueChange={(v) => setStatus(v as typeof status)}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ACTIVE">Active</SelectItem>
                  <SelectItem value="PAUSED">Paused</SelectItem>
                  <SelectItem value="DRAFT">Draft</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              Pipeline Name *
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. core-api-ci"
              aria-invalid={Boolean(fieldErrors.name)}
            />
            {fieldErrors.name && (
              <p className="text-xs text-status-error">{fieldErrors.name}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              Description
            </label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Build, test, and package service"
            />
          </div>
        </div>

        {mode === "create" && (
          <div className="space-y-2 pt-1">
            <label className="text-xs font-medium text-foreground">
              Pipeline Type
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {DEFINITION_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const selected = definitionType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDefinitionType(opt.value)}
                    className={cn(
                      "flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
                      selected
                        ? "border-primary bg-accent-soft"
                        : "border-border bg-background/50 hover:bg-surface-hover"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 mb-2",
                        selected ? "text-primary" : "text-foreground-muted"
                      )}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      {opt.label}
                    </span>
                    <span className="text-[11px] text-foreground-secondary mt-0.5 leading-snug">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Definition Specific */}
      {definitionType === "FREESTYLE" && (
        <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Build Steps
              </h2>
              <p className="text-xs text-foreground-muted mt-0.5">
                Commands execute sequentially inside the pipeline workspace.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={addBuildStep}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Step
            </Button>
          </div>

          {buildSteps.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-foreground-muted">
              No build steps configured. Add at least one shell step or define stages in the visual editor.
            </div>
          ) : (
            <div className="space-y-2.5">
              {buildSteps.map((step, index) => (
                <div
                  key={step.id || index}
                  className="flex flex-col sm:flex-row sm:items-end gap-2.5 rounded-lg border border-border bg-background/50 p-3"
                >
                  <div className="flex items-center gap-1.5 sm:pb-1.5 shrink-0">
                    <span className="inline-flex items-center justify-center size-6 rounded bg-surface-elevated border border-border text-[11px] font-mono text-foreground-muted">
                      {index + 1}
                    </span>
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => moveBuildStep(index, -1)}
                      aria-label="Move step up"
                      className="p-1 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === buildSteps.length - 1}
                      onClick={() => moveBuildStep(index, 1)}
                      aria-label="Move step down"
                      className="p-1 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-3 flex-1">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-foreground-secondary">
                        Step Name
                      </label>
                      <Input
                        value={step.name}
                        onChange={(e) =>
                          updateBuildStep(index, "name", e.target.value)
                        }
                        placeholder="e.g. Test"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-[11px] font-medium text-foreground-secondary">
                        Shell Command
                      </label>
                      <Input
                        value={step.command}
                        onChange={(e) =>
                          updateBuildStep(index, "command", e.target.value)
                        }
                        placeholder="pnpm test"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeBuildStep(index)}
                    aria-label="Remove step"
                    className="p-1.5 rounded-md text-foreground-muted hover:text-status-error hover:bg-status-error/10 transition-colors shrink-0 self-end sm:mb-0.5 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {definitionType === "SCRIPT" && (
        <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Pipeline Script
              </h2>
              <p className="text-xs text-foreground-muted mt-0.5">
                Supports declarative <code className="px-1 py-0.5 rounded bg-surface-elevated">stage(&apos;Name&apos;) &#123; steps &#123; sh &apos;...&apos; &#125; &#125;</code> blocks or line-by-line commands.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setScript(DEFAULT_SCRIPT_TEMPLATE)}
            >
              Reset Template
            </Button>
          </div>
          <textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={14}
            spellCheck={false}
            aria-invalid={Boolean(fieldErrors.script)}
            className="w-full rounded-lg border border-border bg-background px-3.5 py-3 text-xs font-mono leading-relaxed text-foreground resize-y focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
          />
          {fieldErrors.script && (
            <p className="text-xs text-status-error">{fieldErrors.script}</p>
          )}
        </section>
      )}

      {definitionType === "CONDUIT_FILE" && (
        <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              ConduitFile Configuration
            </h2>
            <p className="text-xs text-foreground-muted mt-0.5">
              Relative path inside the checked-out repository workspace.
            </p>
          </div>
          <div className="space-y-1.5 max-w-md">
            <label className="text-xs font-medium text-foreground">
              ConduitFile Path
            </label>
            <Input
              value={conduitFilePath}
              onChange={(e) => setConduitFilePath(e.target.value)}
              placeholder="ConduitFile"
              className="font-mono text-xs"
              aria-invalid={Boolean(fieldErrors.conduitFilePath)}
            />
            {fieldErrors.conduitFilePath && (
              <p className="text-xs text-status-error">
                {fieldErrors.conduitFilePath}
              </p>
            )}
          </div>
        </section>
      )}

      {/* Source & Trigger (Progressive Disclosure) */}
      <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Source & Trigger
            </h2>
            <p className="text-xs text-foreground-muted mt-0.5">
              Optional Git repository checkout and execution trigger settings.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAdvancedSource((v) => !v)}
          >
            {showAdvancedSource ? "Hide options" : "Configure Git & Trigger"}
          </Button>
        </div>

        {(showAdvancedSource ||
          definitionType === "CONDUIT_FILE" ||
          Boolean(fieldErrors.repoUrl || fieldErrors.branch || fieldErrors.cronExpression)) && (
          <div className="grid gap-4 sm:grid-cols-2 pt-1">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-medium text-foreground">
                Repository URL
              </label>
              <Input
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/org/service.git"
                className="font-mono text-xs"
                aria-invalid={Boolean(fieldErrors.repoUrl)}
              />
              {fieldErrors.repoUrl && (
                <p className="text-xs text-status-error">
                  {fieldErrors.repoUrl}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Branch
              </label>
              <Input
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="font-mono text-xs"
                aria-invalid={Boolean(fieldErrors.branch)}
              />
              {fieldErrors.branch && (
                <p className="text-xs text-status-error">{fieldErrors.branch}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Trigger
              </label>
              <Select
                value={trigger}
                onValueChange={(v) => setTrigger(v as typeof trigger)}
              >
                <SelectTrigger className="h-9 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MANUAL">Manual</SelectItem>
                  <SelectItem value="WEBHOOK">Webhook</SelectItem>
                  <SelectItem value="CRON">Cron</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {trigger === "CRON" && (
              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-xs font-medium text-foreground">
                  Cron Expression
                </label>
                <Input
                  value={cronExpression}
                  onChange={(e) => setCronExpression(e.target.value)}
                  placeholder="0 2 * * *"
                  className="font-mono text-xs"
                  aria-invalid={Boolean(fieldErrors.cronExpression)}
                />
                {fieldErrors.cronExpression && (
                  <p className="text-xs text-status-error">
                    {fieldErrors.cronExpression}
                  </p>
                )}
              </div>
            )}

            {/* Allow binding an explicit Git credential for HTTPS askpass or SSH key checkout. */}
            {/* Keeps private repository auth separate from general build step environment variables. */}
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-medium text-foreground">
                Git Authentication Credential
              </label>
              <Select
                value={gitCredentialId || NO_CREDENTIAL_VALUE}
                onValueChange={(v) =>
                  setGitCredentialId(v === NO_CREDENTIAL_VALUE ? "" : v)
                }
              >
                <SelectTrigger className="h-9 w-full">
                  <SelectValue placeholder="None (Public repository)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_CREDENTIAL_VALUE}>
                    None (Public repository)
                  </SelectItem>
                  {credentials.map((cred) => (
                    <SelectItem key={cred.id} value={cred.id}>
                      {cred.name} ({cred.type.replace("_", " ")})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-foreground-muted">
                Use Token or Username/Password for HTTPS repos, or SSH Key for <code className="font-mono">git@</code> / <code className="font-mono">ssh://</code> URLs.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Docker Runtime & Registry */}
      <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Container className="h-4 w-4 text-foreground-muted" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Docker Runtime & Registry
              </h2>
              <p className="text-xs text-foreground-muted mt-0.5">
                Optional container image for shell stages and registry authentication.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowDockerConfig((v) => !v)}
          >
            {showDockerConfig ? "Hide options" : "Configure Docker"}
          </Button>
        </div>

        {(showDockerConfig ||
          Boolean(fieldErrors.dockerImage || fieldErrors.dockerRegistry || fieldErrors.dockerPlatform)) && (
          <div className="space-y-4 pt-1">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Container Image
                </label>
                <Input
                  value={dockerImage}
                  onChange={(e) => setDockerImage(e.target.value)}
                  placeholder="e.g. rust:1.83-slim or gcc:14"
                  className="font-mono text-xs"
                  aria-invalid={Boolean(fieldErrors.dockerImage)}
                />
                {fieldErrors.dockerImage && (
                  <p className="text-xs text-status-error">
                    {fieldErrors.dockerImage}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Target Architecture (Platform)
                </label>
                <Select
                  value={dockerPlatform || AUTO_PLATFORM_VALUE}
                  onValueChange={(v) =>
                    setDockerPlatform(v === AUTO_PLATFORM_VALUE ? "" : v)
                  }
                >
                  <SelectTrigger className="h-9 w-full font-mono text-xs">
                    <SelectValue placeholder="Auto (Native daemon architecture)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={AUTO_PLATFORM_VALUE}>
                      Auto (Native daemon arch)
                    </SelectItem>
                    {DOCKER_PLATFORM_PRESETS.map((preset) => (
                      <SelectItem
                        key={preset.value}
                        value={preset.value}
                        className="font-mono text-xs"
                      >
                        {preset.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.dockerPlatform && (
                  <p className="text-xs text-status-error">
                    {fieldErrors.dockerPlatform}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Registry Host
                </label>
                <Input
                  value={dockerRegistry}
                  onChange={(e) => setDockerRegistry(e.target.value)}
                  placeholder="e.g. ghcr.io (blank = Docker Hub)"
                  className="font-mono text-xs"
                  aria-invalid={Boolean(fieldErrors.dockerRegistry)}
                />
                {fieldErrors.dockerRegistry && (
                  <p className="text-xs text-status-error">
                    {fieldErrors.dockerRegistry}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Registry Credential
                </label>
                <Select
                  value={dockerCredentialId || NO_CREDENTIAL_VALUE}
                  onValueChange={(v) =>
                    setDockerCredentialId(v === NO_CREDENTIAL_VALUE ? "" : v)
                  }
                >
                  <SelectTrigger className="h-9 w-full">
                    <SelectValue placeholder="None (Unauthenticated / Public images)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CREDENTIAL_VALUE}>
                      None (Unauthenticated)
                    </SelectItem>
                    {credentials
                      .filter((c) => c.type !== "SSH_KEY")
                      .map((cred) => (
                        <SelectItem key={cred.id} value={cred.id}>
                          {cred.name} ({cred.type.replace("_", " ")})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-elevated/60 px-3 py-2 text-[11px] text-foreground-secondary">
              <ShieldCheck className="h-4 w-4 text-status-success shrink-0 mt-0.5" />
              <span>
                Registry login uses an isolated per-run <code className="font-mono">DOCKER_CONFIG</code> via <code className="font-mono">--password-stdin</code>, forwards bound credentials by variable name (<code className="font-mono">-e</code>), and supports multi-arch images via <code className="font-mono">--platform</code>.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Execution Target (Local vs Remote Build Agent) */}
      {/* Let pipelines opt into external OS/architecture build agents by specific runner ID or capability labels. */}
      {/* Preserves immediate controller execution as the zero-config default when LOCAL is selected. */}
      <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-foreground-muted" />
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Execution Target
            </h2>
            <p className="text-xs text-foreground-muted mt-0.5">
              Choose whether runs execute on Conduit&apos;s controller runner or dispatch to a remote build agent.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setExecutionMode("LOCAL")}
            className={cn(
              "flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
              executionMode === "LOCAL"
                ? "border-primary bg-accent-soft"
                : "border-border bg-background/50 hover:bg-surface-hover"
            )}
          >
            <div className="flex items-center gap-2">
              <Cpu
                className={cn(
                  "h-4 w-4",
                  executionMode === "LOCAL" ? "text-primary" : "text-foreground-muted"
                )}
              />
              <span className="text-xs font-semibold text-foreground">
                Local Runner (+ Multi-Arch Docker)
              </span>
            </div>
            <span className="text-[11px] text-foreground-secondary mt-1 leading-snug">
              Executes on the Conduit backend or inside isolated multi-arch Docker containers.
            </span>
          </button>

          <button
            type="button"
            onClick={() => setExecutionMode("AGENT")}
            className={cn(
              "flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
              executionMode === "AGENT"
                ? "border-primary bg-accent-soft"
                : "border-border bg-background/50 hover:bg-surface-hover"
            )}
          >
            <div className="flex items-center gap-2">
              <Server
                className={cn(
                  "h-4 w-4",
                  executionMode === "AGENT" ? "text-primary" : "text-foreground-muted"
                )}
              />
              <span className="text-xs font-semibold text-foreground">
                Remote Build Agent
              </span>
            </div>
            <span className="text-[11px] text-foreground-secondary mt-1 leading-snug">
              Dispatches to external Linux, macOS, Windows, ARM64, or GPU worker hosts.
            </span>
          </button>
        </div>

        {executionMode === "AGENT" && (
          <div className="grid gap-4 sm:grid-cols-2 pt-1">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Target Agent
              </label>
              <Select
                value={agentId || ANY_AGENT_VALUE}
                onValueChange={(v) => setAgentId(v === ANY_AGENT_VALUE ? "" : v)}
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue placeholder="Any matching agent" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY_AGENT_VALUE}>
                    Any matching agent (match labels)
                  </SelectItem>
                  {agents.map((ag) => (
                    <SelectItem key={ag.id} value={ag.id}>
                      {ag.name} ({ag.os && ag.arch ? `${ag.os}/${ag.arch}` : ag.status})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {!agentId && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Required Labels (comma-separated)
                </label>
                <Input
                  value={agentLabelsInput}
                  onChange={(e) => setAgentLabelsInput(e.target.value)}
                  placeholder="e.g. linux, arm64, rust"
                  className="font-mono text-xs"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {knownAgentLabels.map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        const cur = agentLabelsInput
                          .split(",")
                          .map((s) => s.trim().toLowerCase())
                          .filter(Boolean);
                        if (!cur.includes(lbl.toLowerCase())) {
                          setAgentLabelsInput([...cur, lbl.toLowerCase()].join(", "));
                        }
                      }}
                      className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-mono text-foreground-secondary hover:border-primary hover:text-primary cursor-pointer"
                    >
                      + {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bound Credentials */}
      <section className="rounded-xl border border-border bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-foreground-muted" />
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Runtime Credentials
            </h2>
            <p className="text-xs text-foreground-muted">
              Selected credentials are injected as masked environment variables during runs.
            </p>
          </div>
        </div>

        {credentials.length === 0 ? (
          <p className="text-xs text-foreground-muted py-2">
            No credentials available in this workspace yet.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {credentials.map((cred) => {
              const checked = selectedCredentialIds.includes(cred.id);
              const envVars = getCredentialEnvPreview(cred.name, cred.type);
              return (
                <label
                  key={cred.id}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors",
                    checked
                      ? "border-primary bg-accent-soft"
                      : "border-border bg-background/50 hover:bg-surface-hover"
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleCredential(cred.id)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">
                      {cred.name}
                    </p>
                    <p className="text-[11px] font-mono text-foreground-muted truncate mt-0.5">
                      {envVars.join(", ")}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </section>

      {/* Submit Actions */}
      <div className="flex items-center gap-2.5 pt-1">
        <Button type="submit" disabled={isSubmitting} className="gap-1.5">
          {isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {isSubmitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
