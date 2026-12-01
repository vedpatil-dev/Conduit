"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";

// Lazy-load the React Flow workflow editor only on the /editor route so non-editor pages stay lightweight.
// Disables SSR for React Flow canvas measurement and viewport initialization.
const WorkflowEditor = dynamic(
  () => import("@/components/workflow/WorkflowEditor"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[calc(100vh-3.5rem)] items-center justify-center bg-background">
        <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-xs text-foreground-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>Loading workflow canvas...</span>
        </div>
      </div>
    ),
  }
);

export default function PipelineEditorPage() {
  const params = useParams();
  const pipelineId = params.id as string;

  return <WorkflowEditor pipelineId={pipelineId} />;
}
