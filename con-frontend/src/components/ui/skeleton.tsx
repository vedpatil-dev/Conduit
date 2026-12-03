import * as React from "react";
import { cn } from "@/lib/utils";

// Provide theme-aware loading placeholders using elevated surface tokens so skeleton states blend seamlessly.
// Replaces generic text "Loading..." placeholders across dashboards and tables.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-surface-elevated border border-border-subtle", className)}
      {...props}
    />
  );
}

export { Skeleton };
