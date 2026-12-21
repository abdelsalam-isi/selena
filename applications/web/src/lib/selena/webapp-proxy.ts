// Phase 1 (selena-webapp-merge) — Selena-hosted Webapp transport: proxy the
// Webapp shell's same-origin /api/* calls to the Hermes dashboard (:8000).
//
// Design (PLAN §7.6–7.7): the shell was written for Hermes' own web server,
// where /api/* IS the gateway HTTP API. On Selena the serving origin is
// Next.js, so these routes forward to the dashboard server-side with the
// user's session cookie. The dashboard is the SOLE auth authority here —
// this proxy invents no auth mechanism and no second session: it forwards
// the browser's cookie verbatim and returns the dashboard's own status/body
// (including its 401 + login_url shape, which the shell's reauth logic reads).
//
// P0 (§36 / PLAN §10.1): NO `profile` parameter ever reaches the dashboard.
// Every proxied request has `profile` — and `recents_profile` (the sidebar
// recents call's alias, api/sessions.ts:369, which carried `recents_profile=default`
// in Stage A) — stripped from its query string AND from a JSON body's top
// level. With no profile named, the dashboard scopes
// the call to the live session's own profile; a `profile=default` would
// resolve to the launch home (/home/selena/.hermes) — the OWNER's desktop.
// The browser side strips it too (browser-transport.ts, Selena-hosted mode);
// this server-side strip is the backstop, so a stray `?profile=default`
// from any ported path can never reach the gateway.
import { NextRequest, NextResponse } from "next/server";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

/** Upstream headers that must never be forwarded back to the browser. */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
]);

/**
 * Forward one request to the dashboard, session-scoped, profile-stripped.
 * `path` is the dashboard path WITHOUT a leading /api prefix change — the
 * shell's path is used verbatim (e.g. "/api/status"). Returns the dashboard's
 * response untouched (status + body + content-type + set-cookie rotation).
 */
export async function proxyToDashboard(
  req: NextRequest,
  path: string,
  opts?: { serverProfile?: string }
): Promise<NextResponse> {
  const url = new URL(path, DASH_BASE());
  // Strip the profile from the query — the P0 backstop (see header).
  const incoming = new URL(req.url);
  for (const [key, value] of incoming.searchParams.entries()) {
    if (key === "profile" || key === "recents_profile") continue;
    url.searchParams.append(key, value);
  }
  // Bot pane-open fix (2026-11-08): a SERVER-resolved profile ONLY. The
  // slug comes from the server's own bot-profile list (the caller in
  // src/app/api/sessions/* resolved it by session id), never from request
  // input — the client strip above already removed any client-supplied
  // profile. The dashboard still enforces its own auth + admin-only profile
  // rule on the retried request (the caller's cookie rides along), so this
  // can only ever serve a session the dashboard already authorizes.
  // Invalid slugs (incl. 'default') are ignored, never appended.
  if (
    opts?.serverProfile !== undefined &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(opts.serverProfile) &&
    opts.serverProfile !== "default"
  ) {
    url.searchParams.set("profile", opts.serverProfile);
  }

  const cookie = req.headers.get("cookie") ?? "";
  const contentType = req.headers.get("content-type") ?? "";
  const method = req.method;

  let body: BodyInit | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const raw = await req.arrayBuffer();
    if (raw.byteLength > 0) {
      if (contentType.includes("application/json")) {
        // Strip a top-level `profile` key from JSON bodies too.
        try {
          const parsed = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            delete parsed.profile;
            delete parsed.recents_profile;
          }
          body = JSON.stringify(parsed);
        } catch {
          body = raw;
        }
      } else {
        // FormData / binary bodies pass through byte-identical.
        body = raw;
      }
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(url.toString(), {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(contentType ? { "content-type": contentType } : {}),
        accept: req.headers.get("accept") ?? "application/json",
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return NextResponse.json(
      { detail: "Hermes dashboard unreachable" },
      { status: 502 }
    );
  }

  const outHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) outHeaders.set(key, value);
  });
  // Forward session-cookie rotation (getSetCookie keeps multi-cookie sets).
  const setCookies =
    typeof (upstream.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie ===
    "function"
      ? (upstream.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];
  for (const sc of setCookies) outHeaders.append("set-cookie", sc);

  const buf = await upstream.arrayBuffer();
  return new NextResponse(buf, { status: upstream.status, headers: outHeaders });
}

/** Dashboard call with the user's session cookie (server-side, same strip rule). */
export async function dashboardFetch(
  path: string,
  cookie: string,
  init?: { body?: unknown; method?: string }
): Promise<{ ok: boolean; status: number; json: unknown }> {
  const url = new URL(path, DASH_BASE());
  const res = await fetch(url.toString(), {
    method: init?.method ?? "GET",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      accept: "application/json",
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json: unknown = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}
