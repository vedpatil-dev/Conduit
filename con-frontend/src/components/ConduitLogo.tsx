import React from "react";
import { cn } from "@/lib/utils";

export interface ConduitMarkProps {
  className?: string;
  size?: "sm" | "md" | "lg";
  monochrome?: boolean;
}

export interface ConduitLogoProps {
  variant?: "full" | "compact";
  showWordmark?: boolean;
  monochrome?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const MARK_SIZES = {
  sm: "size-5",
  md: "size-6",
  lg: "size-8",
} as const;

const WORDMARK_SIZES = {
  sm: "text-xs",
  md: "text-[13.5px]",
  lg: "text-[17px]",
} as const;

// Render a custom geometric conduit-channel and pipeline-flow SVG mark designed on a crisp 24x24 grid.
// Uses currentColor for the structural conduit track and var(--primary) for the active core so it scales cleanly from 20px favicons to 32px headers.
export function ConduitMark({
  className,
  size = "md",
  monochrome = false,
}: ConduitMarkProps) {
  const flowColor = monochrome ? "currentColor" : "var(--primary)";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn(
        "shrink-0 text-foreground",
        MARK_SIZES[size],
        className
      )}
    >
      {/* Structural C-channel conduit enclosing the orchestration path */}
      <path
        d="M17 5.5H10C6.96243 5.5 4.5 7.96243 4.5 11V13C4.5 16.0376 6.96243 18.5 10 18.5H17"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="17.25" cy="5.5" r="1.9" fill="currentColor" />
      <circle cx="17.25" cy="18.5" r="1.9" fill="currentColor" />

      {/* Active pipeline flow spine connecting upstream stage to downstream execution */}
      <path
        d="M10.25 12H19"
        stroke={flowColor}
        strokeWidth="2.35"
        strokeLinecap="round"
      />
      <circle cx="10.25" cy="12" r="2.15" fill={flowColor} />
      <circle cx="19.5" cy="12" r="1.9" fill={flowColor} />
    </svg>
  );
}

// Provide full, compact, and monochrome Conduit brand lockups with optically balanced tracking and weight.
// Preserves the showWordmark boolean prop alongside variant="full" | "compact" so all existing callers stay compatible.
export function ConduitLogo({
  variant,
  showWordmark = true,
  monochrome = false,
  size = "md",
  className,
}: ConduitLogoProps) {
  const renderWordmark = variant ? variant === "full" : showWordmark;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-2.5 select-none",
        className
      )}
    >
      <ConduitMark size={size} monochrome={monochrome} />
      {renderWordmark && (
        <span
          className={cn(
            "font-semibold tracking-[0.15em] leading-none uppercase",
            monochrome ? "text-current" : "text-foreground",
            WORDMARK_SIZES[size]
          )}
        >
          CONDUIT
        </span>
      )}
    </span>
  );
}
