import Link from "next/link";
import { ArrowLeft, GitMerge, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

// Render a clean 404 screen aligned with Conduit design tokens and zero unused icon imports.
// Guides operators directly back to Overview or Pipelines without oversized decorative headers.
export default function NotFound() {
  return (
    <div className="flex min-h-[65vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 text-center space-y-4">
        <div className="mx-auto size-11 rounded-lg bg-surface-elevated border border-border text-foreground-muted flex items-center justify-center">
          <SearchX className="h-5 w-5" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-mono uppercase tracking-wider text-foreground-muted">
            404 · Not Found
          </p>
          <h2 className="text-lg font-semibold text-foreground">
            Page not found
          </h2>
          <p className="text-[13px] text-foreground-secondary leading-relaxed">
            The requested route does not exist or may have moved.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button asChild className="gap-1.5">
            <Link href="/dashboard">
              <ArrowLeft className="h-3.5 w-3.5" />
              Overview
            </Link>
          </Button>
          <Button asChild variant="outline" className="gap-1.5">
            <Link href="/pipelines">
              <GitMerge className="h-3.5 w-3.5" />
              Pipelines
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
