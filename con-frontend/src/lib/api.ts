interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

const AUTH_CHANNEL_NAME = "conduit_auth";

let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;

/**
 * Broadcast login/logout events across browser tabs without storing tokens in localStorage.
 */
export function notifyAuthChange(type: "login" | "logout") {
  // Use BroadcastChannel instead of localStorage events so access tokens remain strictly in JS memory.
  // Tabs stay synchronized on sign-in and sign-out without exposing JWTs to XSS localStorage reads.
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.postMessage({ type });
    channel.close();
  }
}

export function getAuthChannelName(): string {
  return AUTH_CHANNEL_NAME;
}

/**
 * Fetch wrapper for backend API calls.
 * - Auto-sets Content-Type and Authorization header
 * - Deduplicates concurrent 401 token refreshes
 * - Throws with error message from backend
 */
export async function apiFetch<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, headers: customHeaders, ...rest } = options;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((customHeaders as Record<string, string>) || {}),
  };

  const token = getAccessToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Serialize any explicitly defined body including falsy values like false or 0.
  // Prevents boolean/numeric request payloads from being silently dropped.
  const outBody = body !== undefined ? JSON.stringify(body) : undefined;

  let response: Response;
  try {
    response = await fetch(`${path}`, {
      ...rest,
      headers,
      body: outBody,
      credentials: "include",
    });
  } catch {
    // Preserve in-memory auth state on transient network errors or aborted requests instead of logging the user out.
    // Callers can surface a connectivity error and retry without losing the active session.
    throw new Error("Backend not connected");
  }

  // Handle 401 — deduplicate concurrent refresh calls
  if (response.status === 401 && !path.includes("/auth/")) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      const newToken = getAccessToken();
      if (newToken) headers["Authorization"] = `Bearer ${newToken}`;

      const retryResponse = await fetch(`${path}`, {
        ...rest,
        headers,
        body: outBody,
        credentials: "include",
      });

      if (!retryResponse.ok) {
        const errorObj = await retryResponse.json().catch(() => ({}));
        throw new Error(errorObj.error || `Request failed: ${retryResponse.status}`);
      }

      return await parseResponseBody<T>(retryResponse);
    }

    clearAccessToken();
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new Error("Session expired");
  }

  if (!response.ok) {
    const errorObj = await response.json().catch(() => ({}));
    throw new Error(errorObj.error || `Request failed: ${response.status}`);
  }

  return await parseResponseBody<T>(response);
}

async function parseResponseBody<T>(response: Response): Promise<T> {
  // Handle 204 No Content and empty response bodies safely instead of throwing a JSON SyntaxError.
  // Endpoints that return empty bodies resolve cleanly as undefined.
  if (response.status === 204 || response.headers.get("content-length") === "0") {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

// --- Token storage (strictly in memory) ---

export function setAccessToken(token: string) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function clearAccessToken() {
  accessToken = null;
}

async function tryRefreshToken(): Promise<boolean> {
  // Coalesce concurrent 401 refresh attempts into a single in-flight request so rotated refresh tokens do not race and fail.
  // All parallel requests await the same new access token before retrying.
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await fetch(`/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) return false;

      const data = await response.json();
      setAccessToken(data.accessToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}
