"use client";

import type { Pipeline } from "@/lib/pipelines";
import type { StageResult } from "@/lib/runs";
import { ExecutionGraph } from "@/components/executions/ExecutionGraph";

interface PipelineGraphProps {
  pipeline: Pipeline;
  stageResults?: StageResult[];
  selectedStageId?: string | null;
  onSelectStage?: (stageId: string | null) => void;
}

// Delegate legacy PipelineGraph imports to the theme-aware ExecutionGraph component.
// Removes hardcoded light-only SVG gradients while preserving backwards compatibility for callers.
export default function PipelineGraph(props: PipelineGraphProps) {
  return <ExecutionGraph {...props} />;
}
