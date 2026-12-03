import type { BuildStep, DefinitionType } from "./pipelines.ts";

export interface PipelineFormValidationInput {
  name: string;
  definitionType: DefinitionType;
  repoUrl?: string;
  branch?: string;
  conduitFilePath?: string;
  script?: string;
  buildSteps?: BuildStep[];
  trigger?: "MANUAL" | "WEBHOOK" | "CRON";
  cronExpression?: string;
  dockerImage?: string;
  dockerRegistry?: string;
  dockerPlatform?: string;
}

export interface PipelineFormValidationResult {
  valid: boolean;
  fieldErrors: Record<string, string>;
}

const SAFE_BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;
const SAFE_DOCKER_IMAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$/;
const SAFE_DOCKER_REGISTRY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}$/;
const SAFE_DOCKER_PLATFORM_PATTERN = /^[a-z0-9]+\/[a-z0-9_.-]+(\/[a-z0-9_.-]+)?$/;

function hasControlOrWhitespace(value: string): boolean {
  return /[\s\x00-\x1f\x7f]/.test(value);
}

function hasControlChars(value: string): boolean {
  return /[\x00-\x1f\x7f]/.test(value);
}

/**
 * Derive runtime environment variable names exposed to pipeline steps for a given credential name.
 * Mirrors backend RunExecutor.injectCredentials without ever exposing secret values.
 */
export function getCredentialEnvPreview(
  name: string,
  type: "USERNAME_PASSWORD" | "SECRET_TEXT" | "SSH_KEY" | "TOKEN"
): string[] {
  const prefix = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  switch (type) {
    case "USERNAME_PASSWORD":
      return [`$${prefix}_USR`, `$${prefix}_PSW`];
    case "SSH_KEY":
      return [`$${prefix}`, `$${prefix}_PASSPHRASE`];
    case "SECRET_TEXT":
    case "TOKEN":
    default:
      return [`$${prefix}`];
  }
}

/**
 * Validate pipeline creation and editing inputs against backend PipelineService rules before submission.
 * Prevents invalid repo schemes, traversal paths, and empty required fields from hitting the server blindly.
 */
export function validatePipelineForm(
  input: PipelineFormValidationInput
): PipelineFormValidationResult {
  const fieldErrors: Record<string, string> = {};

  if (!input.name || !input.name.trim()) {
    fieldErrors.name = "Pipeline name is required.";
  }

  const repoUrl = input.repoUrl?.trim() || "";
  if (repoUrl) {
    const allowedScheme =
      repoUrl.startsWith("https://") ||
      repoUrl.startsWith("http://") ||
      repoUrl.startsWith("ssh://") ||
      repoUrl.startsWith("git@");
    if (repoUrl.startsWith("-") || hasControlOrWhitespace(repoUrl) || !allowedScheme) {
      fieldErrors.repoUrl =
        "Repository URL must start with https://, http://, ssh://, or git@ without spaces.";
    }
  }

  const branch = input.branch?.trim() || "";
  if (branch) {
    if (branch.startsWith("-") || branch.includes("..") || !SAFE_BRANCH_PATTERN.test(branch)) {
      fieldErrors.branch =
        "Branch may only contain letters, numbers, '.', '_', '/', or '-' without '..'.";
    }
  }

  if (input.definitionType === "CONDUIT_FILE") {
    const filePath = input.conduitFilePath?.trim() || "";
    if (filePath) {
      const normalized = filePath.replace(/\\/g, "/");
      const hasTraversal = normalized.split("/").some((seg) => seg === "..");
      if (
        hasControlChars(filePath) ||
        normalized.startsWith("/") ||
        /^[A-Za-z]:/.test(normalized) ||
        hasTraversal
      ) {
        fieldErrors.conduitFilePath =
          "ConduitFile path must be a relative path inside the workspace.";
      }
    }
  }

  if (input.definitionType === "SCRIPT" && (!input.script || !input.script.trim())) {
    fieldErrors.script = "Pipeline script content cannot be empty.";
  }

  if (input.trigger === "CRON" && (!input.cronExpression || !input.cronExpression.trim())) {
    fieldErrors.cronExpression = "Cron expression is required when using a Cron trigger.";
  }

  // Validate optional Docker image and registry host against CLI flag injection and traversal sequences.
  // Mirrors backend PipelineService.validateDockerInputs so invalid configs fail cleanly inline.
  const dockerImage = input.dockerImage?.trim() || "";
  if (dockerImage) {
    if (
      dockerImage.startsWith("-") ||
      dockerImage.includes("..") ||
      hasControlOrWhitespace(dockerImage) ||
      !SAFE_DOCKER_IMAGE_PATTERN.test(dockerImage)
    ) {
      fieldErrors.dockerImage =
        "Invalid Docker image name (e.g., node:22-alpine or ghcr.io/org/app:latest).";
    }
  }

  const dockerRegistry = input.dockerRegistry?.trim() || "";
  if (dockerRegistry) {
    if (
      dockerRegistry.startsWith("-") ||
      dockerRegistry.includes("..") ||
      hasControlOrWhitespace(dockerRegistry) ||
      !SAFE_DOCKER_REGISTRY_PATTERN.test(dockerRegistry)
    ) {
      fieldErrors.dockerRegistry =
        "Invalid Docker registry host (e.g., ghcr.io or registry.example.com:5000).";
    }
  }

  // Validate optional Docker target platform (e.g., linux/arm64) so invalid architecture strings fail inline.
  // Mirrors backend PipelineService.validateDockerInputs rules for --platform arguments.
  const dockerPlatform = input.dockerPlatform?.trim() || "";
  if (dockerPlatform) {
    if (
      dockerPlatform.startsWith("-") ||
      dockerPlatform.includes("..") ||
      hasControlOrWhitespace(dockerPlatform) ||
      !SAFE_DOCKER_PLATFORM_PATTERN.test(dockerPlatform)
    ) {
      fieldErrors.dockerPlatform =
        "Invalid Docker platform (e.g., linux/amd64 or linux/arm64).";
    }
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}
