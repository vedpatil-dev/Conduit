"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAuthStore } from "@/store/index";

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
    // Validate required credentials with local state rather than pulling in react-hook-form and zod for two non-empty fields.
    // Keeps form validation consistent with the rest of the app while shedding unneeded dependencies.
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
      setServerError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative lg:absolute top-0 right-0 w-full lg:w-1/2 h-full flex flex-col justify-center items-center py-12 px-6 sm:px-12 lg:px-16">
      <div className="w-full max-w-sm">
        <div className="text-center mb-10">
          <h1 className="text-4xl font-black tracking-tight text-saddle-brown-100 dark:text-khaki-beige-900 mb-2">Sign in</h1>
          <p className="text-sm font-medium text-saddle-brown-400 dark:text-khaki-beige-700 lg:hidden mt-2">
            Welcome back! Please enter your details.
          </p>
        </div>

        <form onSubmit={onSubmit} className="grid gap-6">
          {serverError && (
            <div className="text-xs text-destructive font-medium px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/20 text-center">
              {serverError}
            </div>
          )}

          <div className="grid gap-4">
            <div className="grid gap-2">
              <Input
                id="username"
                placeholder="Username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-14 bg-camel-300/20 backdrop-blur-sm dark:bg-dark-walnut-100/50 border border-camel-700/30 dark:border-white/10 px-5 rounded-xl focus-visible:ring-saddle-brown-500 dark:focus-visible:ring-khaki-beige-600 font-medium text-lg text-foreground dark:text-khaki-beige-800 placeholder:text-saddle-brown-300/60 dark:placeholder:text-khaki-beige-600/50"
              />
              {fieldErrors.username && (
                <p className="text-xs text-destructive font-medium px-1">{fieldErrors.username}</p>
              )}
            </div>

            <div className="grid gap-2">
              <PasswordInput
                id="password"
                placeholder="Password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-14 bg-white/20 backdrop-blur-sm dark:bg-dark-walnut-100/50 border border-camel-700/30 dark:border-white/10 px-5 rounded-xl focus-visible:ring-saddle-brown-500 dark:focus-visible:ring-khaki-beige-600 font-medium text-lg text-foreground dark:text-khaki-beige-800 placeholder:text-saddle-brown-300/60 dark:placeholder:text-khaki-beige-600/50"
              />
              {fieldErrors.password && (
                <p className="text-xs text-destructive font-medium px-1 leading-snug">{fieldErrors.password}</p>
              )}

              {/* Remove dead forgot-password anchor link since password resets are managed by admins or in Settings. */}
              {/* Keeps the sign-in controls functional with no broken # links. */}
              <div className="flex justify-start items-center mt-2">
                <label className="flex items-center gap-2 text-xs font-medium text-saddle-brown-400 dark:text-khaki-beige-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-camel-700/30 dark:border-white/10"
                  />
                  Remember me
                </label>
              </div>
            </div>
          </div>

          <Button
            disabled={isLoading}
            className="h-12 mx-auto bg-saddle-brown-100 hover:bg-saddle-brown-200 text-camel-900 shadow-xl shadow-saddle-brown-100/20 dark:bg-dark-walnut-400 dark:hover:bg-dark-walnut-300 dark:shadow-dark-walnut-400/20 transition-all rounded-full mt-4 font-bold tracking-wider uppercase text-sm px-10"
          >
            {isLoading ? "Signing in..." : "Sign In"}
          </Button>
        </form>
      </div>
    </div>
  );
}
