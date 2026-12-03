import { ApiErrorPayload } from "../types";
import { getToken, clearToken } from "../lib/authToken";

// In dev the Vite proxy rewrites /api/* → backend, so we use /api as the prefix.
// In production VITE_API_URL is the full backend origin and routes have no /api prefix.
// Exported so raw-fetch callers (multipart uploads) hit the same base URL.
export function apiBase(): string {
  const url = import.meta.env.VITE_API_URL;
  return url ? url : "/api";
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

class ApiClient {
  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    opts?: { skipAuthRedirect?: boolean }
  ): Promise<T> {
    const headers: Record<string, string> = {};

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    // Bearer-token auth: sent on every request when present. No CSRF token is
    // needed — auth is header-based (not an auto-sent cookie), so CSRF is moot.
    const token = getToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(`${apiBase()}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // Credential endpoints (/auth/login, /auth/register) can legitimately return
    // 401 with a meaningful body (e.g. INVALID_CREDENTIALS "Invalid email or password").
    // For those paths, skip the session-expired interceptor and let the generic
    // !res.ok handler below read the real error message from the response body.
    const isCredentialEndpoint = path === "/auth/login" || path === "/auth/register";
    if (res.status === 401 && !isCredentialEndpoint) {
      // Token missing/expired/invalid — drop it and redirect to login, unless the
      // caller opted out (e.g. the session probe on public pages, which handles
      // null itself).
      clearToken();
      if (!opts?.skipAuthRedirect && !window.location.pathname.startsWith("/login")) {
        window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
      }
      throw new ApiError(401, "UNAUTHORIZED", "Session expired");
    }

    if (!res.ok) {
      let payload: ApiErrorPayload | null = null;
      try {
        payload = (await res.json()) as ApiErrorPayload;
      } catch {
        /* ignore parse error */
      }
      throw new ApiError(
        res.status,
        payload?.error?.code ?? "UNKNOWN",
        payload?.error?.message ?? `HTTP ${res.status}`,
        payload?.error?.details
      );
    }

    // 204 No Content
    if (res.status === 204) return undefined as T;

    return res.json() as Promise<T>;
  }

  get<T = unknown>(path: string, opts?: { skipAuthRedirect?: boolean }) {
    return this.request<T>("GET", path, undefined, opts);
  }

  post<T = unknown>(path: string, body?: unknown) {
    return this.request<T>("POST", path, body);
  }

  patch<T = unknown>(path: string, body?: unknown) {
    return this.request<T>("PATCH", path, body);
  }

  delete<T = unknown>(path: string) {
    return this.request<T>("DELETE", path);
  }
}

export const api = new ApiClient();

/**
 * Extract the most useful human-readable message from an API error.
 * - For VALIDATION_ERROR: joins the first per-field detail message so the user
 *   sees e.g. "Password must contain at least one uppercase letter" instead of
 *   the generic "Request validation failed".
 * - For all other ApiErrors: returns err.message as-is (e.g. "Invalid email or
 *   password", "An account with this email already exists").
 * - For non-ApiError (network failures etc.): returns the fallback string.
 */
export function messageFromApiError(
  err: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  if (!(err instanceof ApiError)) return fallback;
  if (
    err.code === "VALIDATION_ERROR" &&
    err.details != null &&
    typeof err.details === "object"
  ) {
    const first = Object.values(err.details as Record<string, string[]>)
      .flat()
      .filter(Boolean)[0];
    if (first) return first;
  }
  return err.message || fallback;
}
