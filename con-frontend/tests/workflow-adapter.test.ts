import test from "node:test";
import assert from "node:assert/strict";
import type { Pipeline } from "../src/lib/pipelines.ts";
import {
  graphToStages,
  pipelineToGraph,
  stagesToBuildSteps,
  validateWorkflowNode,
} from "../src/lib/workflow-adapter.ts";
import { validatePipelineForm } from "../src/lib/pipeline-validation.ts";

function makeBasePipeline(overrides: Partial<Pipeline> = {}): Pipeline {
  return {
    id: "pipe-1",
    name: "api-service",
    description: "",
    repoUrl: "https://github.com/org/api",
    branch: "main",
    definitionType: "FREESTYLE",
    conduitFilePath: "ConduitFile",
    script: "",
    buildSteps: [],
    stages: [],
    trigger: "MANUAL",
    status: "ACTIVE",
    credentialIds: [],
    createdBy: "admin",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

test("pipelineToGraph preserves stage IDs, positions, and dependency edges", () => {
  const pipeline = makeBasePipeline({
    stages: [
      {
        id: "s1",
        name: "Build",
        type: "BUILD",
        command: "pnpm build",
        dependsOn: [],
        position: { x: 100, y: 120 },
        order: 0,
      },
      {
        id: "s2",
        name: "Test",
        type: "TEST",
        command: "pnpm test",
        dependsOn: ["s1"],
        position: { x: 420, y: 120 },
        order: 1,
      },
    ],
  });

  const graph = pipelineToGraph(pipeline);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.nodes[0].id, "s1");
  assert.deepEqual(graph.nodes[1].position, { x: 420, y: 120 });
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].source, "s1");
  assert.equal(graph.edges[0].target, "s2");
});

test("pipelineToGraph converts freestyle buildSteps into connected stage nodes", () => {
  const pipeline = makeBasePipeline({
    buildSteps: [
      { id: "b1", name: "Install & Build", command: "pnpm install", order: 0 },
      { id: "b2", name: "Unit Tests", command: "pnpm test", order: 1 },
    ],
  });

  const graph = pipelineToGraph(pipeline);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.nodes[0].data.stageType, "BUILD");
  assert.equal(graph.nodes[1].data.stageType, "TEST");
  assert.equal(graph.edges.length, 1);
});

test("graphToStages topologically orders out-of-order nodes and warns on parallel branches", () => {
  const result = graphToStages(
    [
      {
        id: "deploy",
        position: { x: 700, y: 160 },
        data: { name: "Deploy", stageType: "DEPLOY", command: "./deploy.sh" },
      },
      {
        id: "lint",
        position: { x: 350, y: 260 },
        data: { name: "Lint", stageType: "TEST", command: "pnpm lint" },
      },
      {
        id: "test",
        position: { x: 350, y: 80 },
        data: { name: "Test", stageType: "TEST", command: "pnpm test" },
      },
      {
        id: "build",
        position: { x: 80, y: 160 },
        data: { name: "Build", stageType: "BUILD", command: "pnpm build" },
      },
    ],
    [
      { id: "e1", source: "build", target: "test" },
      { id: "e2", source: "build", target: "lint" },
      { id: "e3", source: "test", target: "deploy" },
      { id: "e4", source: "lint", target: "deploy" },
    ]
  );

  assert.equal(result.valid, true);
  assert.deepEqual(
    result.stages.map((s) => s.id),
    ["build", "test", "lint", "deploy"]
  );
  assert.deepEqual(result.stages[3].dependsOn, ["test", "lint"]);
  assert.equal(result.warnings.length, 1);
  assert.equal(stagesToBuildSteps(result.stages).length, 4);
});

test("graphToStages rejects cycles and invalid nodes", () => {
  const cycle = graphToStages(
    [
      {
        id: "a",
        position: { x: 0, y: 0 },
        data: { name: "A", stageType: "BUILD", command: "echo a" },
      },
      {
        id: "b",
        position: { x: 200, y: 0 },
        data: { name: "B", stageType: "TEST", command: "echo b" },
      },
    ],
    [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "b", target: "a" },
    ]
  );
  assert.equal(cycle.valid, false);
  assert.ok(cycle.errors.some((e) => e.id === "cycle-detected"));

  const nodeIssues = validateWorkflowNode("n1", {
    name: "",
    stageType: "CUSTOM",
    command: "   ",
  });
  assert.equal(nodeIssues.length, 2);
});

test("validatePipelineForm enforces backend repo, branch, ConduitFile, and cron rules", () => {
  assert.equal(
    validatePipelineForm({
      name: "service-ci",
      definitionType: "CONDUIT_FILE",
      repoUrl: "https://github.com/org/repo.git",
      branch: "feature/redesign",
      conduitFilePath: ".ci/ConduitFile",
      trigger: "CRON",
      cronExpression: "0 2 * * *",
      dockerImage: "ghcr.io/org/builder:node-22",
      dockerRegistry: "ghcr.io",
    }).valid,
    true
  );

  const invalid = validatePipelineForm({
    name: " ",
    definitionType: "CONDUIT_FILE",
    repoUrl: "ftp://bad-host/repo",
    branch: "../escape",
    conduitFilePath: "../../etc/passwd",
    trigger: "CRON",
    cronExpression: "",
    dockerImage: "--privileged",
    dockerRegistry: "bad registry host",
  });

  assert.equal(invalid.valid, false);
  assert.ok(invalid.fieldErrors.name);
  assert.ok(invalid.fieldErrors.repoUrl);
  assert.ok(invalid.fieldErrors.branch);
  assert.ok(invalid.fieldErrors.conduitFilePath);
  assert.ok(invalid.fieldErrors.cronExpression);
  assert.ok(invalid.fieldErrors.dockerImage);
  assert.ok(invalid.fieldErrors.dockerRegistry);

  const badPlatform = validatePipelineForm({
    name: "arm64-ci",
    definitionType: "FREESTYLE",
    dockerImage: "rust:1.83-slim",
    dockerPlatform: "--privileged",
  });
  assert.equal(badPlatform.valid, false);
  assert.ok(badPlatform.fieldErrors.dockerPlatform);
});

// Verify per-stage Docker image/platform round-tripping, validation, and Groovy agent { docker { ... } } parsing.
// Ensures multi-arch monorepo stage overrides stay intact across workflow editor loads and saves.
test("workflow-adapter round-trips stage docker overrides and parses Groovy agent docker blocks", () => {
  const groovyPipeline = makeBasePipeline({
    definitionType: "SCRIPT",
    script: `pipeline {
  agent {
    docker {
      image 'golang:1.23-alpine'
      platform 'linux/arm64'
    }
  }
  stages {
    stage('Go Test') {
      steps {
        sh 'go test ./...'
      }
    }
    stage('Rust Cross') {
      agent {
        docker {
          image 'rust:1.83-slim'
          platform 'linux/amd64'
        }
      }
      steps {
        sh 'cargo test'
      }
    }
  }
}`,
  });

  const graph = pipelineToGraph(groovyPipeline);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.nodes[0].data.dockerImage, "golang:1.23-alpine");
  assert.equal(graph.nodes[0].data.dockerPlatform, "linux/arm64");
  assert.equal(graph.nodes[1].data.dockerImage, "rust:1.83-slim");
  assert.equal(graph.nodes[1].data.dockerPlatform, "linux/amd64");

  const serialized = graphToStages(graph.nodes, graph.edges);
  assert.equal(serialized.valid, true);
  assert.equal(serialized.stages[0].dockerImage, "golang:1.23-alpine");
  assert.equal(serialized.stages[1].dockerPlatform, "linux/amd64");

  const badStageIssues = validateWorkflowNode("s1", {
    name: "Bad Arch",
    stageType: "BUILD",
    command: "cargo build",
    dockerImage: "--bad",
    dockerPlatform: "invalid platform",
  });
  assert.equal(badStageIssues.length, 2);
});

// Verify CONDITION nodes validate condition expressions rather than shell commands and round-trip cleanly.
// Confirms Condition gates preserve predicates and dependency links between React Flow and backend Stage[].
test("workflow-adapter validates and round-trips CONDITION nodes without requiring shell commands", () => {
  const missingCondition = validateWorkflowNode("cond-1", {
    name: "Only Main",
    stageType: "CONDITION",
    command: "",
    condition: "   ",
  });
  assert.equal(missingCondition.length, 1);

  const validCondition = validateWorkflowNode("cond-1", {
    name: "Only Main",
    stageType: "CONDITION",
    command: "",
    condition: "branch == 'main'",
  });
  assert.equal(validCondition.length, 0);

  const pipeline = makeBasePipeline({
    stages: [
      {
        id: "build",
        name: "Build",
        type: "BUILD",
        command: "pnpm build",
        dependsOn: [],
        position: { x: 80, y: 160 },
        order: 0,
      },
      {
        id: "gate",
        name: "Main Branch Gate",
        type: "CONDITION",
        command: "",
        condition: "branch == 'main'",
        dependsOn: ["build"],
        position: { x: 380, y: 160 },
        order: 1,
      },
      {
        id: "deploy",
        name: "Deploy",
        type: "DEPLOY",
        command: "./deploy.sh",
        dependsOn: ["gate"],
        position: { x: 680, y: 160 },
        order: 2,
      },
    ],
  });

  const graph = pipelineToGraph(pipeline);
  assert.equal(graph.nodes[1].data.stageType, "CONDITION");
  assert.equal(graph.nodes[1].data.condition, "branch == 'main'");

  const serialized = graphToStages(graph.nodes, graph.edges);
  assert.equal(serialized.valid, true);
  assert.equal(serialized.stages[1].type, "CONDITION");
  assert.equal(serialized.stages[1].condition, "branch == 'main'");
  assert.equal(serialized.stages[1].command, "");
  assert.deepEqual(serialized.stages[2].dependsOn, ["gate"]);
});

// Verify declarative SCRIPT, plain shell SCRIPT, and CONDUIT_FILE pipelines render connected editor graphs.
// Prevents regressions where script-backed or repository-backed pipelines open with empty workflow canvases.
test("pipelineToGraph parses declarative SCRIPT pipelines including braces inside quoted commands", () => {
  const pipeline = makeBasePipeline({
    definitionType: "SCRIPT",
    script: `pipeline {
  agent any
  stages {
    stage('Build') {
      steps {
        sh 'npm ci'
        sh "npm run build"
      }
    }
    stage('Unit Test') {
      steps {
        sh 'awk "{print $1}" package.json && npm test'
      }
    }
    stage('Deploy Release') {
      steps {
        sh('./deploy.sh')
      }
    }
  }
}`,
  });

  const graph = pipelineToGraph(pipeline);
  assert.equal(graph.nodes.length, 3);
  assert.deepEqual(
    graph.nodes.map((n) => n.data.name),
    ["Build", "Unit Test", "Deploy Release"]
  );
  assert.deepEqual(
    graph.nodes.map((n) => n.data.stageType),
    ["BUILD", "TEST", "DEPLOY"]
  );
  assert.equal(graph.nodes[0].data.command, "npm ci && npm run build");
  assert.equal(
    graph.nodes[1].data.command,
    'awk "{print $1}" package.json && npm test'
  );
  assert.equal(graph.nodes[2].data.command, "./deploy.sh");
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.edges[0].source, graph.nodes[0].id);
  assert.equal(graph.edges[0].target, graph.nodes[1].id);
  assert.equal(graph.edges[1].source, graph.nodes[1].id);
  assert.equal(graph.edges[1].target, graph.nodes[2].id);
});

test("pipelineToGraph falls back to sequential commands for non-declarative SCRIPT and defaults for CONDUIT_FILE", () => {
  const plainScript = makeBasePipeline({
    definitionType: "SCRIPT",
    script: `
      # setup environment
      // install dependencies
      pnpm install --frozen-lockfile
      pnpm test
    `,
  });
  const plainGraph = pipelineToGraph(plainScript);
  assert.equal(plainGraph.nodes.length, 2);
  assert.equal(plainGraph.nodes[0].data.name, "Step 1");
  assert.equal(plainGraph.nodes[0].data.command, "pnpm install --frozen-lockfile");
  assert.equal(plainGraph.nodes[1].data.command, "pnpm test");
  assert.equal(plainGraph.edges.length, 1);

  const conduitFile = makeBasePipeline({
    definitionType: "CONDUIT_FILE",
    conduitFilePath: "ConduitFile",
  });
  const conduitGraph = pipelineToGraph(conduitFile);
  assert.equal(conduitGraph.nodes.length, 3);
  assert.deepEqual(
    conduitGraph.nodes.map((n) => n.data.name),
    ["Build", "Test", "Deploy"]
  );
  assert.equal(conduitGraph.edges.length, 2);
});

test("pipelineToGraph keeps persisted stages higher priority than SCRIPT definitions", () => {
  const overridden = makeBasePipeline({
    definitionType: "SCRIPT",
    script: "stage('Ignored') { steps { sh 'echo old' } }",
    stages: [
      {
        id: "persisted-1",
        name: "Persisted Stage",
        type: "CUSTOM",
        command: "echo persisted",
        dependsOn: [],
        position: { x: 100, y: 150 },
        order: 0,
      },
    ],
  });

  const graph = pipelineToGraph(overridden);
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.nodes[0].id, "persisted-1");
  assert.equal(graph.nodes[0].data.name, "Persisted Stage");
});
