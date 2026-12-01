import { apiFetch } from "./api";

export type AgentStatus = "ONLINE" | "BUSY" | "OFFLINE";

export interface AgentSummary {
  id: string;
  name: string;
  labels: string[];
  os?: string | null;
  arch?: string | null;
  hostname?: string | null;
  dockerAvailable: boolean;
  version?: string | null;
  status: AgentStatus;
  lastSeenAt?: string | null;
  currentRunId?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
}

export interface RegisterAgentResponse {
  agent: AgentSummary;
  token: string;
}

// Fetch live remote build agent status summaries from /api/agents without exposing stored token digests.
// Keeps UI polling and pipeline agent selectors synchronized across the organization.
export async function listAgents(): Promise<AgentSummary[]> {
  return apiFetch<AgentSummary[]>("/api/agents");
}

export async function registerAgent(
  name: string,
  labels: string[]
): Promise<RegisterAgentResponse> {
  return apiFetch<RegisterAgentResponse>("/api/agents", {
    method: "POST",
    body: { name, labels },
  });
}

export async function deleteAgent(id: string): Promise<{ message: string }> {
  return apiFetch<{ message: string }>(`/api/agents/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
