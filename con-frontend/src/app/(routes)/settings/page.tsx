"use client";

import { Suspense, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  Check,
  Lock,
  Monitor,
  Moon,
  Palette,
  Settings,
  Sliders,
  Sun,
  User,
} from "lucide-react";
import { useAuthStore } from "@/store/index";
import { useAppearance } from "@/store/useAppearance";
import { useSidebar } from "@/store/useSidebar";
import { useToastStore } from "@/store/useToast";
import { ACCENT_METADATA, ACCENT_THEMES } from "@/lib/theme";
import { changePassword, getMe, ROLE_DESCRIPTIONS } from "@/lib/users";
import { formatShortDate } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { PasswordInput } from "@/components/ui/password-input";
import { PasswordRequirements } from "@/components/ui/password-requirements";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { RoleBadge } from "@/components/shared/StatusBadge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const emptySubscribe = () => () => {};

const VALID_TABS = new Set(["profile", "security", "appearance"]);

// Organize user account, security, and persisted theme/accent preferences into tabbed sections.
// Uses existing /api/users/me endpoints for profile metadata and password updates alongside local UI state.
export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="max-w-3xl text-xs text-foreground-muted">Loading settings...</div>}>
      <SettingsContent />
    </Suspense>
  );
}

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = tabParam && VALID_TABS.has(tabParam) ? tabParam : "profile";

  const storeUser = useAuthStore((s) => s.user);
  const { data: profile } = useQuery({
    queryKey: ["me"],
    queryFn: getMe,
  });

  const activeUser = profile || storeUser;

  const handleTabChange = (nextTab: string) => {
    // Sync the selected settings tab with the ?tab query parameter so profile dropdown deep-links stay in step.
    // Preserves direct tab switching inside Settings without full page reloads.
    router.replace(`/settings?tab=${nextTab}`, { scroll: false });
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Settings"
        description="Manage your account profile, security credentials, and interface preferences."
        icon={Settings}
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList>
          <TabsTrigger value="profile">
            <User className="h-3.5 w-3.5" />
            Profile
          </TabsTrigger>
          <TabsTrigger value="security">
            <Lock className="h-3.5 w-3.5" />
            Password & Security
          </TabsTrigger>
          <TabsTrigger value="appearance">
            <Palette className="h-3.5 w-3.5" />
            Appearance
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <div className="rounded-xl border border-border bg-surface p-6 space-y-5">
            <div className="flex items-center gap-4">
              <div className="size-14 rounded-xl bg-accent-soft border border-accent-border text-primary flex items-center justify-center text-lg font-semibold shrink-0">
                {activeUser?.username?.slice(0, 2).toUpperCase() || "??"}
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="text-base font-semibold text-foreground truncate">
                  {activeUser?.username || "—"}
                </h2>
                <p className="text-xs text-foreground-secondary truncate">
                  {activeUser?.email || "No email configured"}
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3 border-t border-border pt-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
                  Role
                </p>
                <div className="mt-1.5">
                  {activeUser?.role ? <RoleBadge role={activeUser.role} /> : "—"}
                </div>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
                  User ID
                </p>
                <p className="mt-1.5 text-xs font-mono text-foreground-secondary truncate">
                  {activeUser?.id || "—"}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-muted">
                  Member Since
                </p>
                <p className="mt-1.5 text-xs font-mono text-foreground-secondary">
                  {formatShortDate(profile?.createdAt)}
                </p>
              </div>
            </div>

            {activeUser?.role && (
              <div className="rounded-lg border border-border-subtle bg-background/60 px-3.5 py-2.5 text-xs text-foreground-secondary">
                {ROLE_DESCRIPTIONS[activeUser.role]}
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="security">
          <div className="rounded-xl border border-border bg-surface p-6 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Change Password</h2>
              <p className="text-xs text-foreground-muted mt-0.5">
                Updates your account password via <code className="font-mono">PUT /api/users/me/password</code>.
              </p>
            </div>
            <ChangePasswordForm />
          </div>
        </TabsContent>

        <TabsContent value="appearance">
          <AppearanceSettingsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ChangePasswordForm() {
  const toast = useToastStore((s) => s.toast);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPasswordValid, setIsPasswordValid] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentPassword || !newPassword) {
      setError("Current password and new password are required.");
      return;
    }
    if (!isPasswordValid) {
      setError("New password does not meet complexity requirements.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }

    setIsLoading(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast({
        title: "Password updated",
        description: "Use your new password on next sign-in.",
        variant: "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change password");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
      <FeedbackAlert message={error} type="error" onClose={() => setError(null)} />

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground">Current Password</label>
        <PasswordInput
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          placeholder="Enter current password"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground">New Password</label>
        <PasswordInput
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="Enter new password"
        />
        <PasswordRequirements value={newPassword} onValidChange={setIsPasswordValid} />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-foreground">Confirm New Password</label>
        <PasswordInput
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Re-enter new password"
        />
      </div>

      <Button
        type="submit"
        disabled={isLoading || (newPassword.length > 0 && !isPasswordValid)}
        className="gap-1.5"
      >
        <Lock className="h-3.5 w-3.5" />
        {isLoading ? "Updating..." : "Update Password"}
      </Button>
    </form>
  );
}

function AppearanceSettingsPanel() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const accent = useAppearance((s) => s.accent);
  const setAccent = useAppearance((s) => s.setAccent);
  const compactLogs = useAppearance((s) => s.compactLogs);
  const setCompactLogs = useAppearance((s) => s.setCompactLogs);
  const isExpanded = useSidebar((s) => s.isExpanded);
  const setExpanded = useSidebar((s) => s.setExpanded);
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const isDark = isClient && resolvedTheme === "dark";

  return (
    <div className="space-y-4">
      {/* Theme Mode */}
      <div className="rounded-xl border border-border bg-surface p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Theme</h2>
          <p className="text-xs text-foreground-muted mt-0.5">
            Select Light, Dark, or follow your operating system preference.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { id: "light", label: "Light", desc: "High-clarity daylight", icon: Sun },
            { id: "dark", label: "Dark", desc: "Low-glare terminal focus", icon: Moon },
            { id: "system", label: "System", desc: "Match OS appearance", icon: Monitor },
          ].map((opt) => {
            const Icon = opt.icon;
            const selected = isClient && theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTheme(opt.id)}
                className={cn(
                  "flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
                  selected
                    ? "border-primary bg-accent-soft"
                    : "border-border bg-background/50 hover:bg-surface-hover"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 mt-0.5 shrink-0",
                    selected ? "text-primary" : "text-foreground-muted"
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-foreground">{opt.label}</p>
                  <p className="text-[11px] text-foreground-muted mt-0.5">{opt.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Accent Color */}
      <div className="rounded-xl border border-border bg-surface p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Accent Color</h2>
          <p className="text-xs text-foreground-muted mt-0.5">
            Applies independently of Light and Dark themes while keeping semantic status colors fixed.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {ACCENT_THEMES.map((id) => {
            const meta = ACCENT_METADATA[id];
            const selected = accent === id;
            const swatch = isDark ? meta.darkSwatch : meta.lightSwatch;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setAccent(id)}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer",
                  selected
                    ? "border-primary bg-accent-soft"
                    : "border-border bg-background/50 hover:bg-surface-hover"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <span
                    className="size-3.5 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                    style={{ backgroundColor: swatch }}
                  />
                  <span className="text-xs font-medium text-foreground">{meta.label}</span>
                </span>
                {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Interface Preferences */}
      <div className="rounded-xl border border-border bg-surface p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-foreground-muted" />
          <h2 className="text-sm font-semibold text-foreground">Interface Preferences</h2>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border-subtle bg-background/50 px-4 py-3">
            <div>
              <p className="text-xs font-medium text-foreground">Expanded Navigation Sidebar</p>
              <p className="text-[11px] text-foreground-muted">
                Keep workspace navigation labels expanded on desktop viewports.
              </p>
            </div>
            <Switch checked={isExpanded} onCheckedChange={setExpanded} />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border-subtle bg-background/50 px-4 py-3">
            <div>
              <p className="text-xs font-medium text-foreground">Compact Terminal Log Density</p>
              <p className="text-[11px] text-foreground-muted">
                Reduce vertical line spacing in live execution logs for higher visibility.
              </p>
            </div>
            <Switch checked={compactLogs} onCheckedChange={setCompactLogs} />
          </div>
        </div>
      </div>
    </div>
  );
}
