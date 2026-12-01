import { apiFetch } from "./api";
import { validatePassword } from "./password-policy";

export { checkPasswordRules, validatePassword, type PasswordRuleCheck } from "./password-policy";

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  role: "ADMIN" | "MANAGER" | "DEVELOPER" | "VIEWER" | "SERVICE_ACCOUNT";
  createdAt?: string;
  updatedAt?: string;
}

export const ROLES = ["ADMIN", "MANAGER", "DEVELOPER", "VIEWER", "SERVICE_ACCOUNT"] as const;

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  ADMIN: "Full workspace access — manage team accounts, credentials, pipelines, and executions.",
  MANAGER: "Manage pipelines and credentials, trigger runs, and view team members.",
  DEVELOPER: "Trigger and cancel pipeline runs and inspect logs and pipeline definitions.",
  VIEWER: "Read-only visibility across dashboards, pipelines, credentials metadata, and runs.",
  SERVICE_ACCOUNT: "Automated read and API integration identity for CI/CD systems.",
};

export const ROLE_COLORS: Record<string, string> = {
  ADMIN: "bg-status-error/10 text-status-error border-status-error/25",
  MANAGER: "bg-status-running/10 text-status-running border-status-running/25",
  DEVELOPER: "bg-status-success/10 text-status-success border-status-success/25",
  VIEWER: "bg-surface-elevated text-foreground-secondary border-border",
  SERVICE_ACCOUNT: "bg-status-warning/10 text-status-warning border-status-warning/25",
};

/** Get current user profile */
export async function getMe(): Promise<UserProfile> {
  return apiFetch<UserProfile>("/api/users/me");
}

/** Change own password */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  // Validate directly without a redundant try/catch rethrow so validation errors propagate cleanly.
  // Keeps client validation consistent with backend password rules before submitting the PUT request.
  validatePassword(newPassword);
  await apiFetch("/api/users/me/password", {
    method: "PUT",
    body: { currentPassword, newPassword },
  });
}

/** List all users (admin/manager only) */
export async function listUsers(): Promise<UserProfile[]> {
  return apiFetch<UserProfile[]>("/api/users");
}

/** Create a new user (admin only) */
export async function createUser(data: {
  username: string;
  email: string;
  password: string;
  role: string;
}): Promise<UserProfile> {
  return apiFetch<UserProfile>("/api/users", {
    method: "POST",
    body: data,
  });
}

/** Update user role (admin only) */
export async function updateUserRole(userId: string, role: string): Promise<UserProfile> {
  return apiFetch<UserProfile>(`/api/users/${userId}/role`, {
    method: "PUT",
    body: { role },
  });
}

/** Delete a user (admin only) */
export async function deleteUser(userId: string): Promise<void> {
  await apiFetch(`/api/users/${userId}`, {
    method: "DELETE",
  });
}
