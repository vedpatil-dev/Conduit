"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  children?: React.ReactNode;
  onBack?: () => void;
}

export function PageHeader({
  title,
  description,
  icon: Icon,
  children,
  onBack,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-4 mb-6">
      <div className="flex items-start gap-3">
        {onBack && (
          <button
            onClick={onBack}
            type="button"
            className="p-2 mt-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <div>
          <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
            {Icon && <Icon className="h-6 w-6 shrink-0" />}
            {title}
          </h2>
          {description && (
            <div className="text-sm text-muted-foreground mt-1">
              {description}
            </div>
          )}
        </div>
      </div>
      {children && (
        <div className="flex items-center gap-2 shrink-0 sm:ml-auto">
          {children}
        </div>
      )}
    </div>
  );
}
