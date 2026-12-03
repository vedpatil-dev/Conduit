import { apiFetch } from "./api";

// --- Types ---

export interface BuildStep {
  id?: string;
  name: string;
  command: string;
  order?: number;
}

export interface Stage {
  id?: string;
  name: string;
  type: "BUILD" | "TEST" | "DEPLOY" | "CUSTOM" | "CONDITION";
  command: string;
  condition?: string | null;
  dockerImage?: string | null;
  dockerPlatform?: string | null;
  dependsOn?: string[];
  position?: { x: number; y: number };
  order?: number;
}

export type DefinitionType = "CONDUIT_FILE" | "SCRIPT" | "FREESTYLE";
export type ExecutionMode = "LOCAL" | "AGENT";

// Define common Linux multi-architecture Docker platform targets shared between forms and stage inspectors.
// Keeps pipeline-level and stage-level platform presets aligned with DinD QEMU binfmt emulators.
export const DOCKER_PLATFORM_PRESETS = [
  { value: "linux/amd64", label: "linux/amd64 (x86_64)" },
  { value: "linux/arm64", label: "linux/arm64 (aarch64)" },
  { value: "linux/arm/v7", label: "linux/arm/v7 (32-bit ARM)" },
  { value: "linux/riscv64", label: "linux/riscv64" },
  { value: "linux/386", label: "linux/386 (x86)" },
  { value: "linux/ppc64le", label: "linux/ppc64le" },
  { value: "linux/s390x", label: "linux/s390x" },
] as const;

export interface Pipeline {
  id: string;
  name: string;
  description: string;
  repoUrl: string;
  branch: string;
  definitionType: DefinitionType;
  conduitFilePath: string;
  script: string;
  buildSteps: BuildStep[];
  stages: Stage[];
  trigger: "MANUAL" | "WEBHOOK" | "CRON";
  cronExpression?: string;
  // Include RUNNING alongside ACTIVE/PAUSED/DRAFT to match backend PipelineStatus transitions during execution.
  // Ensures TypeScript callers handle live running pipeline states accurately.
  status: "ACTIVE" | "PAUSED" | "DRAFT" | "RUNNING";
  credentialIds: string[];
  // Optional Git checkout credential, multi-arch Docker config, and remote agent routing fields.
  // Preserves backwards compatibility when older pipelines omit these fields.
  gitCredentialId?: string | null;
  dockerImage?: string | null;
  dockerRegistry?: string | null;
  dockerCredentialId?: string | null;
  dockerPlatform?: string | null;
  executionMode?: ExecutionMode;
  agentId?: string | null;
  agentLabels?: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePipelineRequest {
  name: string;
  description?: string;
  repoUrl?: string;
  branch?: string;
  definitionType: DefinitionType;
  conduitFilePath?: string;
  script?: string;
  buildSteps?: BuildStep[];
  stages?: Stage[];
  trigger?: "MANUAL" | "WEBHOOK" | "CRON";
  cronExpression?: string;
  credentialIds?: string[];
  gitCredentialId?: string;
  dockerImage?: string;
  dockerRegistry?: string;
  dockerCredentialId?: string;
  dockerPlatform?: string;
  executionMode?: ExecutionMode;
  agentId?: string;
  agentLabels?: string[];
}

export interface UpdatePipelineRequest extends Partial<CreatePipelineRequest> {
  status?: "ACTIVE" | "PAUSED" | "DRAFT";
}

// --- Display helpers ---

export const STATUS_COLORS: Record<string, string> = {
  ACTIVE: "bg-green-100/50 text-green-800 border-green-300 dark:bg-green-950/30 dark:text-green-400 dark:border-green-800",
  PAUSED: "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800",
  DRAFT: "bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600",
  RUNNING: "bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-900/30 dark:text-cyan-400 dark:border-cyan-800",
};

export const TRIGGER_LABELS: Record<string, string> = {
  MANUAL: "Manual",
  WEBHOOK: "Webhook",
  CRON: "Cron",
};

export const DEFINITION_LABELS: Record<DefinitionType, string> = {
  CONDUIT_FILE: "ConduitFile",
  SCRIPT: "Script",
  FREESTYLE: "Freestyle",
};

export const DEFINITION_COLORS: Record<DefinitionType, string> = {
  CONDUIT_FILE: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800",
  SCRIPT: "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-900/30 dark:text-purple-400 dark:border-purple-800",
  FREESTYLE: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-400 dark:border-orange-800",
};

export const STAGE_TYPES = ["BUILD", "TEST", "DEPLOY", "CUSTOM", "CONDITION"] as const;

// --- API functions ---

export async function listPipelines(): Promise<Pipeline[]> {
  return apiFetch<Pipeline[]>("/api/pipelines");
}

export async function getPipeline(id: string): Promise<Pipeline> {
  return apiFetch<Pipeline>(`/api/pipelines/${id}`);
}

export async function createPipeline(data: CreatePipelineRequest): Promise<Pipeline> {
  return apiFetch<Pipeline>("/api/pipelines", {
    method: "POST",
    body: data,
  });
}

export async function updatePipeline(id: string, data: UpdatePipelineRequest): Promise<Pipeline> {
  return apiFetch<Pipeline>(`/api/pipelines/${id}`, {
    method: "PUT",
    body: data,
  });
}

export async function deletePipeline(id: string): Promise<{ message: string }> {
  return apiFetch<{ message: string }>(`/api/pipelines/${id}`, {
    method: "DELETE",
  });
}
