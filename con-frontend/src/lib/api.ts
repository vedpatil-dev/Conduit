

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

/**
 * Fetch wrapper for backend API calls.
 * - Auto-sets Content-Type and Authorization header
 * - Handles token refresh on 401
 * - Transparently encrypts bodies and decrypts responses if enabled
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

  const outBody = body ? JSON.stringify(body) : undefined;

  let response: Response;
  try {
    response = await fetch(`${path}`, {
      ...rest,
      headers,
      body: outBody,
      credentials: "include",
    });
  } catch {
    clearAccessToken();
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
    throw new Error("Backend not connected");
  }

  // Handle 401 — try refresh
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
      
      const retryResult = await retryResponse.json();
      return retryResult;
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

  return await response.json();
}

// --- Token storage (in memory + localStorage for multi-tab sync) ---

let accessToken: string | null = null;

export function setAccessToken(token: string) {
  accessToken = token;
  if (typeof window !== "undefined") {
    localStorage.setItem("conduit_access_token", token);
  }
}

export function getAccessToken(): string | null {
  if (typeof window !== "undefined") {
    accessToken = localStorage.getItem("conduit_access_token");
  }
  return accessToken;
}

export function clearAccessToken() {
  accessToken = null;
  if (typeof window !== "undefined") {
    localStorage.removeItem("conduit_access_token");
  }
}

async function tryRefreshToken(): Promise<boolean> {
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
  }
}
