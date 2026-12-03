import {
  Activity,
  GitMerge,
  KeyRound,
  LayoutDashboard,
  Server,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  getVisibleNavItems,
  type NavRouteItem,
  type UserRole,
} from "@/lib/permissions";

export const pageRoutes = {
  Overview: "/dashboard",
  Pipelines: "/pipelines",
  Executions: "/executions",
  Agents: "/agents",
  Credentials: "/credentials",
  Team: "/team",
  Settings: "/settings",
  Login: "/login",
} as const;

const ROUTE_ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  pipelines: GitMerge,
  executions: Activity,
  agents: Server,
  credentials: KeyRound,
  team: Users,
  settings: Settings,
};

export interface NavItemWithIcon extends NavRouteItem {
  icon: LucideIcon;
}

/**
 * Resolve sidebar navigation items with their Lucide icons filtered by the active user's role.
 * Keeps route permissions unified with src/lib/permissions.ts while supplying UI icons for Sidebar.
 */
export function getSidebarSections(role?: UserRole | null): {
  workspace: NavItemWithIcon[];
  admin: NavItemWithIcon[];
} {
  const items = getVisibleNavItems(role).map((item) => ({
    ...item,
    icon: ROUTE_ICONS[item.id] || LayoutDashboard,
  }));

  return {
    workspace: items.filter((item) => item.section === "workspace"),
    admin: items.filter((item) => item.section === "admin"),
  };
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/**
 * Derive clean breadcrumb segments from the current App Router pathname for Topbar navigation.
 * Keeps deep routes such as pipeline details, visual editor, and run logs oriented in the shell header.
 */
export function getBreadcrumbs(pathname: string): BreadcrumbItem[] {
  if (!pathname || pathname === "/dashboard") {
    return [{ label: "Overview" }];
  }
  if (pathname === "/pipelines") {
    return [{ label: "Pipelines" }];
  }
  if (pathname === "/pipelines/new") {
    return [
      { label: "Pipelines", href: "/pipelines" },
      { label: "New Pipeline" },
    ];
  }

  const runMatch = pathname.match(/^\/pipelines\/([^/]+)\/runs\/([^/]+)/);
  if (runMatch) {
    return [
      { label: "Pipelines", href: "/pipelines" },
      { label: "Pipeline", href: `/pipelines/${runMatch[1]}` },
      { label: `Run #${runMatch[2].slice(0, 8)}` },
    ];
  }

  const editorMatch = pathname.match(/^\/pipelines\/([^/]+)\/editor/);
  if (editorMatch) {
    return [
      { label: "Pipelines", href: "/pipelines" },
      { label: "Pipeline", href: `/pipelines/${editorMatch[1]}` },
      { label: "Workflow Editor" },
    ];
  }

  const pipelineMatch = pathname.match(/^\/pipelines\/([^/]+)/);
  if (pipelineMatch) {
    return [
      { label: "Pipelines", href: "/pipelines" },
      { label: "Pipeline Details" },
    ];
  }

  if (pathname.startsWith("/executions")) {
    return [{ label: "Executions" }];
  }
  if (pathname.startsWith("/agents")) {
    return [{ label: "Agents" }];
  }
  if (pathname.startsWith("/credentials")) {
    return [{ label: "Credentials" }];
  }
  if (pathname.startsWith("/team")) {
    return [{ label: "Team" }];
  }
  if (pathname.startsWith("/settings")) {
    return [{ label: "Settings" }];
  }

  return [{ label: "Overview", href: "/dashboard" }];
}
