export type UserRole = "ADMIN" | "MANAGER" | "DEVELOPER" | "VIEWER" | "SERVICE_ACCOUNT";

export type NavSection = "workspace" | "admin";

export interface NavRouteItem {
  id: string;
  name: string;
  href: string;
  section: NavSection;
}

// Define navigation items in a pure module so sidebar rendering and permission unit tests share the exact route catalog.
// Avoids pulling React or icon component dependencies into Node test execution.
export const ALL_NAV_ITEMS: NavRouteItem[] = [
  { id: "overview", name: "Overview", href: "/dashboard", section: "workspace" },
  { id: "pipelines", name: "Pipelines", href: "/pipelines", section: "workspace" },
  { id: "executions", name: "Executions", href: "/executions", section: "workspace" },
  { id: "agents", name: "Agents", href: "/agents", section: "workspace" },
  { id: "credentials", name: "Credentials", href: "/credentials", section: "workspace" },
  { id: "team", name: "Team", href: "/team", section: "workspace" },
  { id: "settings", name: "Settings", href: "/settings", section: "admin" },
];

/**
 * Check whether a user role may create, edit, or delete pipelines in the UI, mirroring Spring @PreAuthorize rules.
 * Hides unauthorized pipeline mutation actions while relying on backend enforcement for actual security.
 */
export function canManagePipelines(role?: UserRole | null): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Check whether a user role may trigger new pipeline runs or cancel active executions.
 * Keeps VIEWER and SERVICE_ACCOUNT read-only in run controls to match backend RunController permissions.
 */
export function canTriggerOrCancelRuns(role?: UserRole | null): boolean {
  return role === "ADMIN" || role === "MANAGER" || role === "DEVELOPER";
}

/**
 * Check whether a user role may create, update, or delete stored credentials.
 * Prevents non-privileged users from seeing write controls that the backend rejects with HTTP 403.
 */
export function canManageCredentials(role?: UserRole | null): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Check whether a user role may register or remove remote build agents.
 * Mirrors /api/agents POST/DELETE @PreAuthorize rules so write actions stay limited to ADMIN and MANAGER.
 */
export function canManageAgents(role?: UserRole | null): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Check whether a user role may view the organization team directory.
 * Mirrors GET /api/users authorization so unprivileged roles do not trigger forbidden team queries.
 */
export function canViewTeam(role?: UserRole | null): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Check whether a user role may create users, change roles, or delete accounts.
 * Restricts user administration controls exclusively to ADMIN accounts.
 */
export function canManageTeam(role?: UserRole | null): boolean {
  return role === "ADMIN";
}

/**
 * Filter navigation routes according to the signed-in user's role so inaccessible pages are omitted from the sidebar.
 * Returns workspace and administration navigation items tailored to the user's backend permissions.
 */
export function getVisibleNavItems(role?: UserRole | null): NavRouteItem[] {
  return ALL_NAV_ITEMS.filter((item) => {
    if (item.id === "team") {
      return canViewTeam(role);
    }
    return true;
  });
}
