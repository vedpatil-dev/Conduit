"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Checkbox } from "@/components/ui/checkbox";
import { FeedbackAlert } from "@/components/ui/feedback-alert";
import { useAuthStore } from "@/store/index";

// Implement precision developer login while preserving the in-memory access token and HttpOnly refresh cookie flow.
// Omits registration and password recovery links since the backend exposes no public self-service endpoints.
export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [isLoading, setIsLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const router = useRouter();
  const login = useAuthStore((s) => s.login);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: { username?: string; password?: string } = {};
    if (!username.trim()) nextErrors.username = "Username is required.";
    if (!password) nextErrors.password = "Password is required.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsLoading(true);
    setServerError(null);
    try {
      await login({
        username: username.trim(),
        password,
        rememberMe,
      });
      router.push("/dashboard");
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">
          Sign in to Conduit
        </h1>
        <p className="text-[13px] text-foreground-secondary">
          Enter your workspace credentials to continue.
        </p>
      </div>

      <FeedbackAlert
        message={serverError}
        type="error"
        onClose={() => setServerError(null)}
      />

      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="username"
            className="text-xs font-medium text-foreground"
          >
            Username
          </label>
          <Input
            id="username"
            placeholder="admin"
            type="text"
            autoComplete="username"
            value={username}
            aria-invalid={Boolean(fieldErrors.username)}
            onChange={(e) => setUsername(e.target.value)}
          />
          {fieldErrors.username && (
            <p className="text-xs text-status-error">{fieldErrors.username}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="password"
            className="text-xs font-medium text-foreground"
          >
            Password
          </label>
          <PasswordInput
            id="password"
            placeholder="Enter your password"
            autoComplete="current-password"
            value={password}
            aria-invalid={Boolean(fieldErrors.password)}
            onChange={(e) => setPassword(e.target.value)}
          />
          {fieldErrors.password && (
            <p className="text-xs text-status-error">{fieldErrors.password}</p>
          )}
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          <Checkbox
            id="rememberMe"
            checked={rememberMe}
            onCheckedChange={(checked) => setRememberMe(checked === true)}
          />
          <label
            htmlFor="rememberMe"
            className="text-xs text-foreground-secondary cursor-pointer select-none"
          >
            Keep me signed in on this browser
          </label>
        </div>

        <Button type="submit" disabled={isLoading} className="w-full gap-2">
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Signing in...
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" />
              Sign In
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
