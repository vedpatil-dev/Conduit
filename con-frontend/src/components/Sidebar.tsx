"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { ConduitLogo } from "@/components/ConduitLogo";
import { getSidebarSections, type NavItemWithIcon } from "@/common/constants/routes";
import { useSidebar } from "@/store/useSidebar";
import { useAuthStore } from "@/store/index";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

function SidebarItem({
  item,
  isExpanded,
  onNavigate,
}: {
  item: NavItemWithIcon;
  isExpanded: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const Icon = item.icon;

  // Match active route including nested paths while keeping /pipelines/new and /executions distinct.
  // Highlights the exact workspace section an operator is currently working inside.
  const isActive =
    item.href === "/dashboard"
      ? pathname === "/dashboard" || pathname === "/"
      : item.href === "/pipelines"
        ? pathname.startsWith("/pipelines") && !pathname.includes("/runs/")
        : pathname.startsWith(item.href);

  const linkContent = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-2.5 rounded-lg py-2 text-[13px] transition-colors duration-120",
        isExpanded ? "px-3 mx-2.5" : "mx-2 justify-center px-0",
        isActive
          ? "bg-accent-soft text-foreground font-medium"
          : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
      )}
    >
      {isActive && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-primary"
        />
      )}
      <Icon
        className={cn("h-4 w-4 shrink-0", isActive ? "text-primary" : "text-foreground-muted")}
        strokeWidth={1.75}
      />
      {isExpanded && <span className="truncate">{item.name}</span>}
    </Link>
  );

  if (isExpanded) return linkContent;

  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
      <TooltipContent side="right" className="text-xs">
        {item.name}
      </TooltipContent>
    </Tooltip>
  );
}

function SidebarUserProfile({ isExpanded }: { isExpanded: boolean }) {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const router = useRouter();

  if (!user) return null;

  const initials = user.username.slice(0, 2).toUpperCase();

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  if (!isExpanded) {
    return (
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => router.push("/settings")}
            aria-label={`${user.username} profile`}
            className="flex items-center justify-center w-full py-2.5 text-foreground-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <div className="size-8 rounded-lg bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-xs font-semibold">
              {initials}
            </div>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="text-xs">
          {user.username} · {user.role}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="px-3 py-2.5 flex items-center gap-2.5 w-full">
      <button
        type="button"
        onClick={() => router.push("/settings")}
        className="flex items-center gap-2.5 flex-1 min-w-0 text-left rounded-md p-1 -m-1 hover:bg-surface-hover transition-colors cursor-pointer"
      >
        <div className="size-8 rounded-lg bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-xs font-semibold shrink-0">
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[13px] font-medium text-foreground truncate leading-tight">
            {user.username}
          </p>
          <p className="text-[10px] text-foreground-muted uppercase tracking-wider font-mono mt-0.5">
            {user.role}
          </p>
        </div>
      </button>
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="p-1.5 rounded-md text-foreground-muted hover:text-status-error hover:bg-status-error/10 transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">
          Sign out
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

export function SidebarContent({
  isExpanded = true,
  onNavigate,
  showCollapseToggle = false,
}: {
  isExpanded?: boolean;
  onNavigate?: () => void;
  showCollapseToggle?: boolean;
}) {
  const user = useAuthStore((s) => s.user);
  const toggle = useSidebar((s) => s.toggle);
  const { workspace, admin } = getSidebarSections(user?.role);

  return (
    <TooltipProvider>
      <div
        className={cn(
          "h-14 border-b border-border flex items-center shrink-0 transition-all duration-180",
          isExpanded ? "px-4 justify-between" : "px-0 justify-center"
        )}
      >
        <Link
          href="/dashboard"
          onClick={onNavigate}
          className="flex items-center outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
        >
          <ConduitLogo showWordmark={isExpanded} size="md" />
        </Link>
        {showCollapseToggle && isExpanded && (
          <button
            type="button"
            onClick={toggle}
            aria-label="Collapse sidebar"
            className="p-1.5 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto py-3 space-y-4">
        <div className="space-y-0.5">
          {isExpanded ? (
            <div className="px-4 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
              Workspace
            </div>
          ) : (
            <div className="sr-only">Workspace</div>
          )}
          {workspace.map((item) => (
            <SidebarItem
              key={item.id}
              item={item}
              isExpanded={isExpanded}
              onNavigate={onNavigate}
            />
          ))}
        </div>

        <div className="space-y-0.5">
          {isExpanded ? (
            <div className="px-4 pt-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
              Administration
            </div>
          ) : (
            <div className="border-t border-border mx-3 my-2" />
          )}
          {admin.map((item) => (
            <SidebarItem
              key={item.id}
              item={item}
              isExpanded={isExpanded}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </nav>

      {showCollapseToggle && !isExpanded && (
        <div className="px-2 pb-2 flex justify-center">
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggle}
                aria-label="Expand sidebar"
                className="p-2 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              Expand sidebar
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      <div className="border-t border-border w-full flex justify-center bg-surface">
        <SidebarUserProfile isExpanded={isExpanded} />
      </div>
    </TooltipProvider>
  );
}

// Render the fixed 240px/64px desktop sidebar using surface and border tokens.
// Matches the 150-200ms collapse transition budget while remaining hidden on mobile viewports.
export function Sidebar() {
  const { isExpanded } = useSidebar();

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 bottom-0 bg-surface border-r border-border hidden md:flex flex-col z-40 transition-all duration-180",
        isExpanded ? "w-60" : "w-16"
      )}
    >
      <SidebarContent isExpanded={isExpanded} showCollapseToggle />
    </aside>
  );
}
