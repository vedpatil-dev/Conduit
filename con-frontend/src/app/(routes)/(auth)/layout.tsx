import { ThemeToggle } from "@/components/theme-toggle";
import { ConduitLogo } from "@/components/ConduitLogo";

// Provide a minimal, infrastructure-focused auth shell with light/dark toggle and zero legacy walnut styling.
// Keeps sign-in centered on desktop and mobile without fake registration or recovery panels.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-dvh flex flex-col justify-center bg-background bg-infra-grid px-4 py-10">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6 z-20">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-[400px] mx-auto space-y-6">
        <div className="flex flex-col items-center text-center gap-2">
          <ConduitLogo showWordmark size="lg" />
          <p className="text-xs font-mono text-foreground-muted">
            Self-hosted CI/CD orchestration
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-6 sm:p-7 shadow-sm">
          {children}
        </div>

        <p className="text-center text-[11px] text-foreground-muted">
          Accounts are provisioned by your workspace administrator.
        </p>
      </div>
    </div>
  );
}
