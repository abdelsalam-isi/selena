// HTTP helper for the browser -> BFF leg only.
// The browser NEVER talks to the gateway directly and NEVER holds the gateway
// key: every call goes to the BFF on the same origin with the HttpOnly session
// cookie (`credentials: "include"`). See PLAN.md §11 / docs/API-MAP.md §5.

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface BffFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** AbortSignal for cancellation. */
  signal?: AbortSignal;
}

/**
 * Active UI profile id, set by SessionProvider. The BFF requires a profile
 * scope on every gateway call (`X-Bff-Profile`); without it the request is
 * refused with 403 fail-closed. This is module state (not localStorage) and
 * holds only an id — never a secret.
 */
let activeProfileId: string | null = null;

export function setActiveProfileId(profileId: string | null): void {
  activeProfileId = profileId;
}

/** Base URL of the BFF. Same origin in production; override only for dev. */
export function bffBaseUrl(): string {
  return "";
}

/** Raw Response for streaming endpoints (SSE) — same auth/scope as bffFetch. */
export async function bffStream(path: string, options: BffFetchOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (path.startsWith("/bff/gateway/") && activeProfileId) {
    headers["X-Bff-Profile"] = activeProfileId;
  }
  return fetch(`${bffBaseUrl()}${path}`, {
    credentials: "include",
    headers,
    method: options.method ?? "GET",
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

/**
 * Call the BFF. Throws ApiError with the user-facing message from the BFF
 * (technical detail stays server-side; the BFF never leaks gateway internals).
 */
export async function bffFetch<T>(path: string, options: BffFetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (path.startsWith("/bff/gateway/") && activeProfileId) {
    headers["X-Bff-Profile"] = activeProfileId;
  }
  const response = await fetch(`${bffBaseUrl()}${path}`, {
    credentials: "include",
    headers,
    method: options.method ?? "GET",
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const message =
      (data as { error?: { message?: string } } | null)?.error?.message ??
      (data as { message?: string } | null)?.message ??
      `Request failed (${response.status})`;
    const code = (data as { error?: { code?: string } } | null)?.error?.code;
    throw new ApiError(response.status, message, code);
  }
  return data as T;
}
