"use client";

import React, { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Check,
  ChevronDown,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Settings,
  SlidersHorizontal,
  Sun,
  User,
  Users,
} from "lucide-react";
import { useAuthStore } from "@/store/index";
import { useAppearance } from "@/store/useAppearance";
import { ACCENT_METADATA, ACCENT_THEMES } from "@/lib/theme";
import { canViewTeam, type UserRole } from "@/lib/permissions";
import { RoleBadge } from "@/components/shared/StatusBadge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const emptySubscribe = () => () => {};

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  DEVELOPER: "Developer",
  VIEWER: "Viewer",
  SERVICE_ACCOUNT: "Service Account",
};

function getInitials(username: string): string {
  const parts = username
    .trim()
    .split(/[._\-\s]+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return username.slice(0, 2).toUpperCase();
}

// Render a compact header profile trigger and Linear/Vercel-inspired Radix dropdown menu.
// Preserves existing auth store state and logout behavior while exposing profile, theme, accent, and role-gated team links.
export function UserProfileMenu() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { theme, setTheme, resolvedTheme } = useTheme();
  const accent = useAppearance((s) => s.accent);
  const setAccent = useAppearance((s) => s.setAccent);
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!user) return null;

  const initials = getInitials(user.username);
  const roleLabel = ROLE_LABELS[user.role] || user.role;
  const isDark = isClient && resolvedTheme === "dark";
  const activeAccentMeta = ACCENT_METADATA[accent];
  const showTeam = canViewTeam(user.role);

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Open user profile menu"
        className="group inline-flex items-center gap-2 h-9 rounded-lg border border-transparent px-2 hover:bg-surface-hover hover:border-border-subtle data-[state=open]:bg-surface-hover data-[state=open]:border-border transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer"
      >
        <span className="size-7 rounded-full bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-[11px] font-semibold tracking-tight shrink-0">
          {initials}
        </span>
        <span className="hidden sm:flex flex-col items-start text-left min-w-0">
          <span className="text-[13px] font-medium text-foreground leading-none truncate max-w-[120px]">
            {user.username}
          </span>
          <span className="text-[10px] text-foreground-muted leading-none mt-1">
            {roleLabel}
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-foreground-muted transition-transform duration-150 group-data-[state=open]:rotate-180 hidden sm:block shrink-0" />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="w-64 p-1.5 rounded-xl bg-surface border border-border shadow-lg"
      >
        {/* Profile Header */}
        <DropdownMenuLabel className="p-2 font-normal">
          <div className="flex items-start gap-2.5">
            <div className="size-9 rounded-full bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5">
              {initials}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-foreground truncate leading-tight">
                  {user.username}
                </p>
              </div>
              {user.email && (
                <p className="text-xs text-foreground-muted truncate leading-tight">
                  {user.email}
                </p>
              )}
              <div className="pt-0.5">
                <RoleBadge role={user.role} />
              </div>
            </div>
          </div>
        </DropdownMenuLabel>

        <DropdownMenuSeparator className="my-1" />

        {/* Account Section */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
            Account
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => router.push("/settings?tab=profile")}
            className="px-2 py-1.5 text-xs cursor-pointer"
          >
            <User className="h-3.5 w-3.5 text-foreground-muted" />
            <span>My Profile</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => router.push("/settings?tab=security")}
            className="px-2 py-1.5 text-xs cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5 text-foreground-muted" />
            <span>Account settings</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => router.push("/settings?tab=appearance")}
            className="px-2 py-1.5 text-xs cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-foreground-muted" />
            <span>Appearance preferences</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="my-1" />

        {/* Preferences Section */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
            Preferences
          </DropdownMenuLabel>

          {/* Keep theme mode switching inline inside the dropdown so operators can toggle Light/Dark/System in one click. */}
          {/* Uses standard buttons with ARIA pressed state so keyboard and pointer navigation remain predictable. */}
          <div className="px-2 py-1">
            <div
              role="group"
              aria-label="Theme mode"
              className="grid grid-cols-3 gap-1 rounded-lg border border-border-subtle bg-surface-elevated p-0.5"
            >
              {[
                { id: "light", label: "Light", icon: Sun },
                { id: "dark", label: "Dark", icon: Moon },
                { id: "system", label: "System", icon: Monitor },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = isClient && theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTheme(opt.id)}
                    className={cn(
                      "inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                      active
                        ? "bg-surface text-foreground shadow-xs"
                        : "text-foreground-secondary hover:text-foreground"
                    )}
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="px-2 py-1.5 text-xs cursor-pointer">
              <Palette className="h-3.5 w-3.5 text-foreground-muted" />
              <span className="flex-1">Accent color</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-foreground-muted mr-1">
                <span
                  className="size-2.5 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                  style={{
                    backgroundColor: isDark
                      ? activeAccentMeta.darkSwatch
                      : activeAccentMeta.lightSwatch,
                  }}
                />
                <span>{activeAccentMeta.label}</span>
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44 p-1 rounded-lg bg-surface border border-border shadow-lg">
              {ACCENT_THEMES.map((id) => {
                const meta = ACCENT_METADATA[id];
                const selected = accent === id;
                return (
                  <DropdownMenuItem
                    key={id}
                    onClick={() => setAccent(id)}
                    className={cn(
                      "px-2 py-1.5 text-xs cursor-pointer flex items-center justify-between",
                      selected && "bg-accent-soft text-primary font-medium"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="size-3 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                        style={{
                          backgroundColor: isDark
                            ? meta.darkSwatch
                            : meta.lightSwatch,
                        }}
                      />
                      <span>{meta.label}</span>
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>

        {/* Administration Section (role-gated) */}
        {showTeam && (
          <>
            <DropdownMenuSeparator className="my-1" />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
                Administration
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => router.push("/team")}
                className="px-2 py-1.5 text-xs cursor-pointer"
              >
                <Users className="h-3.5 w-3.5 text-foreground-muted" />
                <span>Team management</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}

        {/* Bottom Sign Out */}
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuItem
          variant="destructive"
          onClick={handleLogout}
          className="px-2 py-1.5 text-xs cursor-pointer text-status-error focus:text-status-error focus:bg-status-error/10"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
