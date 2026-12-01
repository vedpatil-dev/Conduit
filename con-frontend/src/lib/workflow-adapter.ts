import type { BuildStep, Pipeline, Stage } from "./pipelines.ts";

export type WorkflowStageType = "BUILD" | "TEST" | "DEPLOY" | "CUSTOM" | "CONDITION";

export interface WorkflowNodeData {
  name: string;
  stageType: WorkflowStageType;
  command: string;
  condition?: string;
  dockerImage?: string;
  dockerPlatform?: string;
  category?: "source" | "build" | "test" | "deploy" | "control" | "custom";
}

export interface WorkflowNodeRecord {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: WorkflowNodeData;
}

export interface WorkflowEdgeRecord {
  id: string;
  source: string;
  target: string;
  type?: string;
}

export interface WorkflowValidationIssue {
  id: string;
  severity: "error" | "warning";
  nodeId?: string;
  message: string;
}

export interface GraphSerializationResult {
  valid: boolean;
  stages: Stage[];
  errors: WorkflowValidationIssue[];
  warnings: WorkflowValidationIssue[];
}

const VALID_STAGE_TYPES = new Set<WorkflowStageType>([
  "BUILD",
  "TEST",
  "DEPLOY",
  "CUSTOM",
  "CONDITION",
]);

const SAFE_DOCKER_IMAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$/;
const SAFE_DOCKER_PLATFORM_PATTERN = /^[a-z0-9]+\/[a-z0-9_.-]+(\/[a-z0-9_.-]+)?$/;

function inferStageType(name: string): WorkflowStageType {
  const lower = name.toLowerCase();
  if (lower.includes("test") || lower.includes("lint") || lower.includes("spec")) {
    return "TEST";
  }
  if (lower.includes("deploy") || lower.includes("release") || lower.includes("publish")) {
    return "DEPLOY";
  }
  if (lower.includes("build") || lower.includes("compile") || lower.includes("install")) {
    return "BUILD";
  }
  return "CUSTOM";
}

function inferCategory(stageType: WorkflowStageType, name: string): WorkflowNodeData["category"] {
  if (name.toLowerCase().includes("checkout") || name.toLowerCase().includes("git")) {
    return "source";
  }
  switch (stageType) {
    case "BUILD":
      return "build";
    case "TEST":
      return "test";
    case "DEPLOY":
      return "deploy";
    case "CONDITION":
      return "control";
    default:
      return "custom";
  }
}

/**
 * Validate a single workflow stage node's name, command/condition, and Docker overrides before saving.
 * Returns user-actionable validation issues bound to the offending node ID.
 */
export function validateWorkflowNode(
  nodeId: string,
  data: WorkflowNodeData
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  if (!data.name || !data.name.trim()) {
    issues.push({
      id: `${nodeId}-name`,
      severity: "error",
      nodeId,
      message: "Stage name is required.",
    });
  }
  // Require a condition expression on CONDITION nodes and a shell command on execution stages.
  // Prevents empty gates or blank commands from being saved cleanly to backend Stage[].
  if (data.stageType === "CONDITION") {
    if (!data.condition || !data.condition.trim()) {
      issues.push({
        id: `${nodeId}-condition`,
        severity: "error",
        nodeId,
        message: `Condition "${data.name || nodeId}" requires a condition expression.`,
      });
    }
  } else if (!data.command || !data.command.trim()) {
    issues.push({
      id: `${nodeId}-command`,
      severity: "error",
      nodeId,
      message: `Stage "${data.name || nodeId}" requires a shell command.`,
    });
  }
  if (!VALID_STAGE_TYPES.has(data.stageType)) {
    issues.push({
      id: `${nodeId}-type`,
      severity: "error",
      nodeId,
      message: `Unsupported stage type "${String(data.stageType)}".`,
    });
  }
  // Validate optional per-stage Docker image and target platform overrides before saving to backend stages.
  // Prevents unsafe CLI-like strings or invalid platform triples from breaking remote or DinD container runs.
  if (data.stageType !== "CONDITION" && data.dockerImage && data.dockerImage.trim()) {
    const img = data.dockerImage.trim();
    if (
      img.startsWith("-") ||
      img.includes("..") ||
      /[\s\x00-\x1f\x7f]/.test(img) ||
      !SAFE_DOCKER_IMAGE_PATTERN.test(img)
    ) {
      issues.push({
        id: `${nodeId}-docker-image`,
        severity: "error",
        nodeId,
        message: `Stage "${data.name || nodeId}" has an invalid Docker image.`,
      });
    }
  }
  if (data.stageType !== "CONDITION" && data.dockerPlatform && data.dockerPlatform.trim()) {
    const plat = data.dockerPlatform.trim();
    if (
      plat.startsWith("-") ||
      plat.includes("..") ||
      /[\s\x00-\x1f\x7f]/.test(plat) ||
      !SAFE_DOCKER_PLATFORM_PATTERN.test(plat)
    ) {
      issues.push({
        id: `${nodeId}-docker-platform`,
        severity: "error",
        nodeId,
        message: `Stage "${data.name || nodeId}" has an invalid Docker platform (e.g. linux/arm64).`,
      });
    }
  }
  return issues;
}

// Strip Groovy sh step wrappers while preserving underlying shell commands and arguments.
// Produces runnable shell commands in visual nodes when importing SCRIPT pipelines.
function unwrapShellStep(raw: string): string {
  const withoutSemicolon = raw.trim().replace(/;\s*$/, "").trim();
  const parenSingle = /^sh\s*\(\s*'([\s\S]*)'\s*\)$/.exec(withoutSemicolon);
  if (parenSingle) return parenSingle[1].trim();
  const parenDouble = /^sh\s*\(\s*"([\s\S]*)"\s*\)$/.exec(withoutSemicolon);
  if (parenDouble) return parenDouble[1].trim();
  const bareSingle = /^sh\s+'([\s\S]*)'$/.exec(withoutSemicolon);
  if (bareSingle) return bareSingle[1].trim();
  const bareDouble = /^sh\s+"([\s\S]*)"$/.exec(withoutSemicolon);
  if (bareDouble) return bareDouble[1].trim();
  return raw.trim();
}

// Match balanced curly braces while skipping escaped characters and quoted string literals.
// Prevents braces inside shell commands like awk expressions from prematurely ending stage blocks.
function extractBraceBlock(
  source: string,
  openBraceIndex: number
): { content: string; endIndex: number } | null {
  if (source[openBraceIndex] !== "{") return null;

  let depth = 0;
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== null) {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return {
          content: source.slice(openBraceIndex + 1, i),
          endIndex: i,
        };
      }
    }
  }

  return null;
}

function isIgnorableScriptLine(line: string): boolean {
  return (
    !line ||
    line.startsWith("//") ||
    line.startsWith("#") ||
    line.startsWith("/*") ||
    line.startsWith("*") ||
    line.startsWith("*/")
  );
}

// Extract agent { docker { image '...' [platform '...'] } } or shorthand agent { docker '...' } directives.
// Allows Groovy pipeline scripts to populate per-stage container overrides cleanly in the visual editor.
function extractAgentDocker(block: string): { dockerImage?: string; dockerPlatform?: string } | null {
  const agentMatch = /\bagent\s*\{/.exec(block);
  if (!agentMatch) return null;
  const agentBlock = extractBraceBlock(block, agentMatch.index + agentMatch[0].length - 1);
  if (!agentBlock) return null;

  const shortMatch = /\bdocker\s+['"]([^'"]+)['"]/.exec(agentBlock.content);
  if (shortMatch) {
    return { dockerImage: shortMatch[1].trim() };
  }

  const dockerMatch = /\bdocker\s*\{/.exec(agentBlock.content);
  if (!dockerMatch) return null;
  const dockerBlock = extractBraceBlock(
    agentBlock.content,
    dockerMatch.index + dockerMatch[0].length - 1
  );
  if (!dockerBlock) return null;

  const imageMatch = /\bimage\s+['"]([^'"]+)['"]/.exec(dockerBlock.content);
  if (!imageMatch) return null;
  const platformMatch = /\bplatform\s+['"]([^'"]+)['"]/.exec(dockerBlock.content);
  return {
    dockerImage: imageMatch[1].trim(),
    ...(platformMatch ? { dockerPlatform: platformMatch[1].trim() } : {}),
  };
}

// Parse declarative Groovy stage blocks or fall back to shell line steps for SCRIPT pipelines.
// Keeps script-defined pipelines inspectable and editable in the node graph without modifying stored scripts.
function parseScriptStages(script: string): Array<{
  name: string;
  command: string;
  dockerImage?: string;
  dockerPlatform?: string;
}> {
  const stagesKeywordIdx = script.indexOf("stages");
  const headerSource = stagesKeywordIdx > 0 ? script.slice(0, stagesKeywordIdx) : script;
  const topAgent = extractAgentDocker(headerSource);

  const parsed: Array<{
    name: string;
    command: string;
    dockerImage?: string;
    dockerPlatform?: string;
  }> = [];
  const stageRegex = /stage\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = stageRegex.exec(script)) !== null) {
    const stageName = match[1].trim();
    const openIdx = match.index + match[0].length - 1;
    const stageBlock = extractBraceBlock(script, openIdx);
    if (!stageBlock) continue;

    const stageAgent = extractAgentDocker(stageBlock.content);

    const stepsMatch = /\bsteps\s*\{/.exec(stageBlock.content);
    let stepSource = stageBlock.content;
    if (stepsMatch) {
      const stepsOpenIdx = stepsMatch.index + stepsMatch[0].length - 1;
      const stepsBlock = extractBraceBlock(stageBlock.content, stepsOpenIdx);
      if (stepsBlock) {
        stepSource = stepsBlock.content;
      }
    }

    const commands = stepSource
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => !isIgnorableScriptLine(line))
      .map((line) => unwrapShellStep(line))
      .filter(Boolean);

    const effectiveImage = stageAgent?.dockerImage || topAgent?.dockerImage;
    const effectivePlatform =
      stageAgent?.dockerPlatform || (stageAgent?.dockerImage ? undefined : topAgent?.dockerPlatform);

    parsed.push({
      name: stageName || `Stage ${parsed.length + 1}`,
      command: commands.join(" && "),
      ...(effectiveImage ? { dockerImage: effectiveImage } : {}),
      ...(effectivePlatform ? { dockerPlatform: effectivePlatform } : {}),
    });

    stageRegex.lastIndex = stageBlock.endIndex + 1;
  }

  if (parsed.length > 0) {
    return parsed;
  }

  // Filter bare Groovy DSL wrapper lines when treating non-declarative scripts as sequential commands.
  // Ensures structural braces do not appear as broken executable nodes on the canvas.
  const lines = script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        !isIgnorableScriptLine(line) &&
        !/^(pipeline|stages|steps|post)\s*\{$/.test(line) &&
        !/^agent\s+\S+$/.test(line) &&
        !/^[{}]$/.test(line)
    )
    .map((line) => unwrapShellStep(line))
    .filter(Boolean);

  return lines.map((command, idx) => ({
    name: `Step ${idx + 1}`,
    command,
  }));
}

// Convert an ordered list of stage descriptors into sequentially wired React Flow nodes and edges.
// Shares layout and edge-wiring logic uniformly across freestyle steps, parsed scripts, and ConduitFile defaults.
function buildSequentialGraph(
  items: Array<{
    id: string;
    name: string;
    command: string;
    stageType?: WorkflowStageType;
    dockerImage?: string;
    dockerPlatform?: string;
  }>
): {
  nodes: WorkflowNodeRecord[];
  edges: WorkflowEdgeRecord[];
} {
  const nodes: WorkflowNodeRecord[] = [];
  const edges: WorkflowEdgeRecord[] = [];

  items.forEach((item, idx) => {
    const stageType = item.stageType ?? inferStageType(item.name);
    nodes.push({
      id: item.id,
      type: "workflowNode",
      position: { x: 80 + idx * 300, y: 160 },
      data: {
        name: item.name,
        stageType,
        command: item.command,
        ...(item.dockerImage ? { dockerImage: item.dockerImage } : {}),
        ...(item.dockerPlatform ? { dockerPlatform: item.dockerPlatform } : {}),
        category: inferCategory(stageType, item.name),
      },
    });
    if (idx > 0) {
      edges.push({
        id: `e-${nodes[idx - 1].id}-${item.id}`,
        source: nodes[idx - 1].id,
        target: item.id,
        type: "workflowEdge",
      });
    }
  });

  return { nodes, edges };
}

/**
 * Convert an existing backend Pipeline (stages, freestyle buildSteps, script, or ConduitFile) into React Flow nodes and edges.
 * Preserves stage/step IDs, canvas coordinates, and dependency edges while auto-laying out unpositioned steps.
 */
export function pipelineToGraph(pipeline: Pipeline): {
  nodes: WorkflowNodeRecord[];
  edges: WorkflowEdgeRecord[];
} {
  const nodes: WorkflowNodeRecord[] = [];
  const edges: WorkflowEdgeRecord[] = [];

  if (pipeline.stages && pipeline.stages.length > 0) {
    const sorted = [...pipeline.stages].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    sorted.forEach((stage, idx) => {
      const id = stage.id || `stage-${idx + 1}`;
      const stageType: WorkflowStageType = VALID_STAGE_TYPES.has(stage.type)
        ? stage.type
        : "CUSTOM";
      const pos =
        stage.position &&
        typeof stage.position.x === "number" &&
        typeof stage.position.y === "number"
          ? { x: stage.position.x, y: stage.position.y }
          : { x: 80 + idx * 300, y: 160 };

      nodes.push({
        id,
        type: "workflowNode",
        position: pos,
        data: {
          name: stage.name || `Stage ${idx + 1}`,
          stageType,
          command: stage.command || "",
          ...(stage.condition ? { condition: stage.condition } : {}),
          ...(stage.dockerImage ? { dockerImage: stage.dockerImage } : {}),
          ...(stage.dockerPlatform ? { dockerPlatform: stage.dockerPlatform } : {}),
          category: inferCategory(stageType, stage.name || ""),
        },
      });
    });

    const nodeIdSet = new Set(nodes.map((n) => n.id));
    let hasExplicitEdges = false;

    for (const stage of sorted) {
      const targetId = stage.id || "";
      if (!targetId || !stage.dependsOn || stage.dependsOn.length === 0) continue;
      for (const sourceId of stage.dependsOn) {
        if (nodeIdSet.has(sourceId) && sourceId !== targetId) {
          hasExplicitEdges = true;
          edges.push({
            id: `e-${sourceId}-${targetId}`,
            source: sourceId,
            target: targetId,
            type: "workflowEdge",
          });
        }
      }
    }

    // Connect sequential order chains when legacy stages have no explicit dependsOn links.
    // Keeps linear pipelines visually connected when first opened in the node editor.
    if (!hasExplicitEdges && nodes.length > 1) {
      for (let i = 1; i < nodes.length; i += 1) {
        edges.push({
          id: `e-${nodes[i - 1].id}-${nodes[i].id}`,
          source: nodes[i - 1].id,
          target: nodes[i].id,
          type: "workflowEdge",
        });
      }
    }

    return { nodes, edges };
  }

  if (pipeline.buildSteps && pipeline.buildSteps.length > 0) {
    const sorted = [...pipeline.buildSteps].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return buildSequentialGraph(
      sorted.map((step, idx) => ({
        id: step.id || `step-${idx + 1}`,
        name: step.name || `Step ${idx + 1}`,
        command: step.command || "",
      }))
    );
  }

  // Visualize SCRIPT pipelines when persisted stages are absent by parsing declarative or line-based commands.
  // Prevents script-only pipelines from opening to an empty canvas in the visual workflow editor.
  if (pipeline.definitionType === "SCRIPT" && pipeline.script && pipeline.script.trim()) {
    const parsed = parseScriptStages(pipeline.script);
    if (parsed.length > 0) {
      return buildSequentialGraph(
        parsed.map((stage, idx) => ({
          id: `script-stage-${idx + 1}`,
          name: stage.name,
          command: stage.command,
          ...(stage.dockerImage ? { dockerImage: stage.dockerImage } : {}),
          ...(stage.dockerPlatform ? { dockerPlatform: stage.dockerPlatform } : {}),
        }))
      );
    }
  }

  // Provide editable template stages matching runner defaults when opening a CONDUIT_FILE pipeline before stages exist.
  // Gives operators an immediate visual pipeline baseline instead of a blank editor canvas.
  if (pipeline.definitionType === "CONDUIT_FILE") {
    return buildSequentialGraph([
      { id: "conduit-stage-1", name: "Build", command: "./build.sh", stageType: "BUILD" },
      { id: "conduit-stage-2", name: "Test", command: "./test.sh", stageType: "TEST" },
      { id: "conduit-stage-3", name: "Deploy", command: "./deploy.sh", stageType: "DEPLOY" },
    ]);
  }

  return { nodes, edges };
}

/**
 * Serialize visual workflow nodes and edges into backend Stage[] using deterministic topological order.
 * Detects cycles before saving and warns when parallel branches will run sequentially on the backend executor.
 */
export function graphToStages(
  nodes: WorkflowNodeRecord[],
  edges: WorkflowEdgeRecord[]
): GraphSerializationResult {
  const errors: WorkflowValidationIssue[] = [];
  const warnings: WorkflowValidationIssue[] = [];

  if (nodes.length === 0) {
    errors.push({
      id: "empty-graph",
      severity: "error",
      message: "Add at least one stage node before saving.",
    });
    return { valid: false, stages: [], errors, warnings };
  }

  const nodeMap = new Map<string, WorkflowNodeRecord>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
    errors.push(...validateWorkflowNode(node.id, node.data));
  }

  // Deduplicate edges and ignore dangling endpoints so deleted nodes never leave stale dependsOn IDs.
  // Builds adjacency and reverse-dependency maps for Kahn's topological sort.
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const node of nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
    inDegree.set(node.id, 0);
  }

  const seenEdgePairs = new Set<string>();
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    if (edge.source === edge.target) {
      errors.push({
        id: `self-loop-${edge.id}`,
        severity: "error",
        nodeId: edge.source,
        message: "A stage cannot depend on itself.",
      });
      continue;
    }
    const pairKey = `${edge.source}->${edge.target}`;
    if (seenEdgePairs.has(pairKey)) continue;
    seenEdgePairs.add(pairKey);

    incoming.get(edge.target)!.push(edge.source);
    outgoing.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // Sort ready queue by canvas X then Y coordinates so parallel branches serialize left-to-right deterministically.
  // Ensures topological execution order always matches the visual layout operators drew on canvas.
  const compareByPosition = (aId: string, bId: string) => {
    const a = nodeMap.get(aId)!;
    const b = nodeMap.get(bId)!;
    if (a.position.x !== b.position.x) return a.position.x - b.position.x;
    return a.position.y - b.position.y;
  };

  const ready = nodes
    .filter((n) => (inDegree.get(n.id) ?? 0) === 0)
    .map((n) => n.id)
    .sort(compareByPosition);

  const orderedIds: string[] = [];
  let maxReadyWidth = ready.length;

  while (ready.length > 0) {
    maxReadyWidth = Math.max(maxReadyWidth, ready.length);
    const currentId = ready.shift()!;
    orderedIds.push(currentId);

    for (const nextId of outgoing.get(currentId) || []) {
      const nextDegree = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDegree);
      if (nextDegree === 0) {
        ready.push(nextId);
        ready.sort(compareByPosition);
      }
    }
  }

  if (orderedIds.length !== nodes.length) {
    errors.push({
      id: "cycle-detected",
      severity: "error",
      message: "Cycle detected in workflow graph. Remove circular dependencies before saving.",
    });
    return { valid: false, stages: [], errors, warnings };
  }

  if (maxReadyWidth > 1) {
    warnings.push({
      id: "sequential-execution-note",
      severity: "warning",
      message:
        "Parallel branches are preserved in the diagram, while the backend runner executes stages sequentially in topological order.",
    });
  }

  const stages: Stage[] = orderedIds.map((id, order) => {
    const node = nodeMap.get(id)!;
    const isCondition = node.data.stageType === "CONDITION";
    const trimmedCondition = node.data.condition?.trim();
    const trimmedImage = node.data.dockerImage?.trim();
    const trimmedPlatform = node.data.dockerPlatform?.trim();
    return {
      id: node.id,
      name: node.data.name.trim(),
      type: node.data.stageType,
      command: isCondition ? "" : node.data.command.trim(),
      ...(isCondition && trimmedCondition ? { condition: trimmedCondition } : { condition: "" }),
      // Serialize stage-level Docker overrides explicitly (including empty strings when cleared) so updates stick cleanly.
      // Preserves per-stage toolchain/platform assignments across visual workflow saves.
      ...(!isCondition && trimmedImage ? { dockerImage: trimmedImage } : { dockerImage: "" }),
      ...(!isCondition && trimmedPlatform ? { dockerPlatform: trimmedPlatform } : { dockerPlatform: "" }),
      dependsOn: incoming.get(id) || [],
      position: {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      },
      order,
    };
  });

  return {
    valid: errors.length === 0,
    stages,
    errors,
    warnings,
  };
}

/**
 * Mirror serialized Stage[] back into Freestyle BuildStep[] so form views and summary lists stay synchronized.
 * Preserves stage IDs and order when updating FREESTYLE pipelines from the visual editor.
 */
export function stagesToBuildSteps(stages: Stage[]): BuildStep[] {
  return stages.map((stage, idx) => ({
    id: stage.id,
    name: stage.name,
    command: stage.command,
    order: idx,
  }));
}
