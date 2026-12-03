"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Menu, Search } from "lucide-react";
import { getBreadcrumbs } from "@/common/constants/routes";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarContent } from "@/components/Sidebar";
import { ThemeSelector } from "@/components/shared/ThemeSelector";
import { AccentPicker } from "@/components/shared/AccentPicker";
import { UserProfileMenu } from "@/components/shared/UserProfileMenu";

interface TopbarProps {
  onOpenCommandPalette?: () => void;
}

// Render the 56px application header with dynamic breadcrumbs, Cmd+K search, theme/accent pickers, and the UserProfileMenu.
// Preserves header geometry while delegating profile trigger and dropdown hierarchy to UserProfileMenu.
export function Topbar({ onOpenCommandPalette }: TopbarProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const breadcrumbs = getBreadcrumbs(pathname);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface/90 px-4 md:px-7 backdrop-blur-sm">
      <div className="flex items-center gap-3 min-w-0">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger
            aria-label="Open navigation menu"
            className="md:hidden inline-flex items-center justify-center size-8 rounded-md border border-border bg-surface text-foreground-secondary hover:bg-surface-hover hover:text-foreground cursor-pointer"
          >
            <Menu className="h-4 w-4" />
          </SheetTrigger>
          <SheetContent side="left" className="w-60 p-0 flex flex-col border-r border-border bg-surface h-full">
            <SheetTitle className="sr-only">Navigation Menu</SheetTitle>
            <SidebarContent isExpanded onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={`${crumb.label}-${idx}`}>
                {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-foreground-muted shrink-0" />}
                {crumb.href && !isLast ? (
                  <Link
                    href={crumb.href}
                    className="text-foreground-secondary hover:text-foreground transition-colors truncate"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    className={
                      isLast
                        ? "font-medium text-foreground truncate"
                        : "text-foreground-secondary truncate"
                    }
                  >
                    {crumb.label}
                  </span>
                )}
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="hidden sm:inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-border bg-background text-xs text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Search...</span>
            <kbd className="ml-2 inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-mono text-foreground-muted">
              ⌘K
            </kbd>
          </button>
        )}

        <ThemeSelector compact />
        <AccentPicker compact />
        <UserProfileMenu />
      </div>
    </header>
  );
}
