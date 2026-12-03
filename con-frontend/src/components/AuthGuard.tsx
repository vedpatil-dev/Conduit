"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuthStore } from "@/store/index";
import { clearAccessToken, getAuthChannelName } from "@/lib/api";

const PUBLIC_ROUTES = ["/login", "/register", "/auth", "/forgot-password"];

/**
 * Auth guard that protects routes.
 * - On mount, tries to restore session via HttpOnly refresh cookie
 * - Redirects to /login if not authenticated on a protected route
 * - Redirects to /dashboard if authenticated and on a login page
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { authorized, isLoading, tryRestore } = useAuthStore();
  const router = useRouter();
  const pathname = usePathname();

  const isPublicRoute = PUBLIC_ROUTES.some((r) => pathname.startsWith(r));

  useEffect(() => {
    tryRestore();
  }, [tryRestore]);

  useEffect(() => {
    // Synchronize login/logout across tabs via BroadcastChannel instead of localStorage token polling.
    // Keeps sessions coordinated across tabs without exposing bearer tokens in web storage.
    if (typeof BroadcastChannel === "undefined") {
      return;
    }

    const channel = new BroadcastChannel(getAuthChannelName());
    channel.onmessage = async (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === "login") {
        if (!authorized) {
          useAuthStore.setState({ isLoading: true });
          await tryRestore();
        }
      } else if (event.data?.type === "logout") {
        clearAccessToken();
        useAuthStore.setState({
          authorized: false,
          user: null,
          isLoading: false,
        });
      }
    };

    return () => {
      channel.close();
    };
  }, [tryRestore, authorized]);

  useEffect(() => {
    if (isLoading) return;

    if (!authorized && !isPublicRoute) {
      router.replace("/login");
    }

    if (authorized && isPublicRoute) {
      router.replace("/dashboard");
    }
  }, [authorized, isLoading, isPublicRoute, router]);

  // Block rendering protected route children whenever auth is still loading or unauthenticated.
  // Prevents protected pages from flashing or firing unauthenticated API queries before /login redirect completes.
  if (!isPublicRoute && (isLoading || !authorized)) {
    return null;
  }

  return <>{children}</>;
}
