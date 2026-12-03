"use client";

import React, { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const emptySubscribe = () => () => {};

// Allow switching explicitly between Light, Dark, and System theme modes using next-themes persistence.
// Uses useSyncExternalStore to avoid hydration mismatches on SSR icons.
export function ThemeSelector({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const ActiveIcon = !isClient
    ? Monitor
    : theme === "system"
      ? Monitor
      : resolvedTheme === "dark"
        ? Moon
        : Sun;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={compact ? "icon-sm" : "sm"}
          aria-label="Select theme mode"
          className="gap-1.5"
        >
          <ActiveIcon className="h-3.5 w-3.5" />
          {!compact && (
            <span className="capitalize text-xs">{isClient ? theme || "dark" : "Theme"}</span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40 bg-surface border border-border">
        <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-foreground-muted">
          Theme Mode
        </DropdownMenuLabel>
        {[
          { id: "light", label: "Light", icon: Sun },
          { id: "dark", label: "Dark", icon: Moon },
          { id: "system", label: "System", icon: Monitor },
        ].map((item) => {
          const Icon = item.icon;
          const active = isClient && theme === item.id;
          return (
            <DropdownMenuItem
              key={item.id}
              onClick={() => setTheme(item.id)}
              className={cn("cursor-pointer text-xs", active && "bg-accent-soft text-primary font-medium")}
            >
              <Icon className="h-3.5 w-3.5 mr-2" />
              {item.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
