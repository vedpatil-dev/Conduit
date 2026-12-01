"use client";

import React from "react";
import { Check, Palette } from "lucide-react";
import { useTheme } from "next-themes";
import { ACCENT_METADATA, ACCENT_THEMES } from "@/lib/theme";
import { useAppearance } from "@/store/useAppearance";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

// Provide a header-accessible picker for all 6 Conduit accent themes independent of light/dark mode.
// Persists the selection immediately in useAppearance and updates CSS variables across the entire interface.
export function AccentPicker({ compact = false }: { compact?: boolean }) {
  const accent = useAppearance((s) => s.accent);
  const setAccent = useAppearance((s) => s.setAccent);
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const activeMeta = ACCENT_METADATA[accent];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={compact ? "icon-sm" : "sm"}
          aria-label="Select accent color"
          className="gap-1.5"
        >
          <span
            className="size-3 rounded-full border border-black/15 dark:border-white/20 shrink-0"
            style={{ backgroundColor: isDark ? activeMeta.darkSwatch : activeMeta.lightSwatch }}
          />
          {!compact && <span className="text-xs">{activeMeta.label}</span>}
          {compact && <Palette className="sr-only" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 bg-surface border border-border">
        <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-foreground-muted">
          Accent Color
        </DropdownMenuLabel>
        {ACCENT_THEMES.map((id) => {
          const meta = ACCENT_METADATA[id];
          const selected = accent === id;
          return (
            <DropdownMenuItem
              key={id}
              onClick={() => setAccent(id)}
              className={cn(
                "cursor-pointer text-xs flex items-center justify-between",
                selected && "bg-accent-soft text-primary font-medium"
              )}
            >
              <span className="flex items-center gap-2">
                <span
                  className="size-3 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                  style={{ backgroundColor: isDark ? meta.darkSwatch : meta.lightSwatch }}
                />
                {meta.label}
              </span>
              {selected && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
