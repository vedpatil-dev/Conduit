"use client";

import { create } from "zustand";

export type ToastVariant = "default" | "success" | "error" | "warning";

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastState {
  toasts: ToastItem[];
  toast: (input: ToastInput) => string;
  dismiss: (id: string) => void;
}

const DEFAULT_DURATION_MS = 4000;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],

  toast: ({ title, description, variant = "default", durationMs = DEFAULT_DURATION_MS }) => {
    // Generate unique toast IDs and queue non-blocking notifications with automatic dismissal.
    // Provides consistent feedback across mutations without cluttering page layouts.
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { id, title, description, variant }],
    }));

    if (typeof window !== "undefined" && durationMs > 0) {
      window.setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        }));
      }, durationMs);
    }
    return id;
  },

  dismiss: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));
