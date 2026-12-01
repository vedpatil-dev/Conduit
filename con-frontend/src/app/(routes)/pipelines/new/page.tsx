"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitMerge, ShieldAlert } from "lucide-react";
import { createPipeline, type CreatePipelineRequest } from "@/lib/pipelines";
import { listCredentials } from "@/lib/credentials";
import { canManagePipelines } from "@/lib/permissions";
import { useAuthStore } from "@/store/index";
import { useToastStore } from "@/store/useToast";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { PipelineForm } from "@/components/pipelines/PipelineForm";

// Render the pipeline creation page backed by the shared progressive-disclosure PipelineForm.
// Redirects unauthorized roles cleanly because POST /api/pipelines requires ADMIN or MANAGER.
export default function NewPipelinePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const toast = useToastStore((s) => s.toast);
  const canManage = canManagePipelines(user?.role);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: credentials = [] } = useQuery({
    queryKey: ["credentials"],
    queryFn: listCredentials,
    enabled: canManage,
  });

  if (!canManage) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Permission required"
        description="Only Admins and Managers can create new pipelines."
        actionLabel="Back to Pipelines"
        onAction={() => router.push("/pipelines")}
      />
    );
  }

  const handleSubmit = async (payload: CreatePipelineRequest) => {
    setIsSubmitting(true);
    setError(null);
    try {
      const created = await createPipeline(payload);
      await queryClient.invalidateQueries({ queryKey: ["pipelines"] });
      toast({
        title: "Pipeline created",
        description: created.name,
        variant: "success",
      });
      router.push(`/pipelines/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create pipeline");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="New Pipeline"
        description="Configure a Freestyle, Script, or ConduitFile CI/CD pipeline."
        icon={GitMerge}
        onBack={() => router.push("/pipelines")}
      />

      <PipelineForm
        mode="create"
        credentials={credentials}
        submitLabel="Create Pipeline"
        isSubmitting={isSubmitting}
        serverError={error}
        onClearServerError={() => setError(null)}
        onCancel={() => router.push("/pipelines")}
        onSubmit={handleSubmit}
      />
    </div>
  );
}
