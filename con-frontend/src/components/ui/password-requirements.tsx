"use client";

import React, { useEffect } from "react";
import { Check } from "lucide-react";

interface PasswordRequirementsProps {
  value: string;
  onValidChange?: (isValid: boolean) => void;
}

export function PasswordRequirements({
  value,
  onValidChange,
}: PasswordRequirementsProps) {
  const passwordChecks = [
    { label: "8+ characters", met: value.length >= 8 },
    { label: "One uppercase letter", met: /[A-Z]/.test(value) },
    { label: "One number", met: /\d/.test(value) },
    { label: "One special character", met: /[!@#$%^&*()\-=_+[\]{}|;:,.<>?]/.test(value) },
  ];

  const allMet = passwordChecks.every((c) => c.met);

  useEffect(() => {
    if (onValidChange) {
      onValidChange(allMet);
    }
  }, [allMet, onValidChange]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 mt-1 p-3 rounded-lg bg-muted/30 border border-muted/50">
      {passwordChecks.map((check, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <div
            className={`flex items-center justify-center h-4 w-4 rounded-full border transition-colors ${
              check.met
                ? "bg-green-500 border-green-500"
                : "border-muted-foreground/30"
            }`}
          >
            {check.met && <Check className="h-2.5 w-2.5 text-white" />}
          </div>
          <span
            className={`text-[11px] font-medium transition-colors ${
              check.met
                ? "text-green-600 dark:text-green-400"
                : "text-muted-foreground"
            }`}
          >
            {check.label}
          </span>
        </div>
      ))}
    </div>
  );
}
