import { GitMerge, KeyRound, LayoutDashboard, Settings, Users } from "lucide-react";

// Remove unimplemented /runs and /integrations entries so navigation contains no dead 404 routes.
// Sidebar and Topbar page title lookups stay consistent with existing App Router pages.
export const pageRoutes = {
    "Dashboard": "/dashboard",
    "Pipelines": "/pipelines",
    "Team": "/team",
    "Settings": "/settings",
    "Credentials": "/credentials",
    "Login": "/login",
};

export const MAIN_LINKS = [
  { name: "Dashboard", href: pageRoutes["Dashboard"] || "/", icon: LayoutDashboard },
  { name: "Pipelines", href: pageRoutes["Pipelines"] || "/pipelines", icon: GitMerge },
];

export const WORKSPACE_LINKS = [
  { name: "Team", href: pageRoutes["Team"] || "/team", icon: Users },
  { name: "Credentials", href: pageRoutes["Credentials"] || "/credentials", icon: KeyRound },
  { name: "Settings", href: pageRoutes["Settings"] || "/settings", icon: Settings },
];
