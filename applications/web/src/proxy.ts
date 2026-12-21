// ═══════════════════════════════════════════════════════════════════
// P0-B (20261002) — server-side auth gate for the main domain.
//
// An unauthenticated visitor opening https://selena.example.com/ must
// NEVER reach the chat shell as an anonymous guest: the document request
// itself is redirected to /login (Google-only page) with the original
// destination preserved in ?next= — the OAuth round-trip carries it back.
//
// Gate semantics (defense in depth, NOT the only boundary):
//   * This middleware checks session-cookie PRESENCE (cheap, no backend
//     round-trip on every request).
//   * Every /selena/api/* route independently validates the session against
//     the real Hermes backend (resolveUser — fail-closed, authoritative).
//   * Expired-but-present cookies pass here and get the client-side boot
//     redirect (/login?next=/) from store.ts — no guest fallback in prod.
//
// The sandbox/preview (SELENA_BACKEND unset / NODE_ENV=development) stays
// open by design — the gate is a production entry-flow requirement.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";

// Hermes sets __Host- prefixed session cookies on HTTPS (dashboard_auth
// cookies.py) and the bare names on plain HTTP — both shapes count.
const SESSION_COOKIES = [
  "hermes_session_at",
  "hermes_session_rt",
  "__Host-hermes_session_at",
  "__Host-hermes_session_rt",
];

function gateActive(): boolean {
  if (process.env.SELENA_AUTH_GATE === "1") return true;
  return process.env.SELENA_BACKEND === "prod" && process.env.NODE_ENV === "production";
}

export function proxy(req: NextRequest) {
  if (!gateActive()) return NextResponse.next();

  const hasSession = SESSION_COOKIES.some(
    (name) => (req.cookies.get(name)?.value ?? "").length > 0
  );
  if (hasSession) return NextResponse.next();

  const url = req.nextUrl.clone();
  // SUBFIX-20261117: keep the query (?page=subscriptions) so a logged-out
  // subscribe click lands back on the subscriptions page after login —
  // before this, `next` was the bare pathname and the intent was lost.
  const next = req.nextUrl.pathname && req.nextUrl.pathname !== "/login"
    ? req.nextUrl.pathname + req.nextUrl.search
    : "/";
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url, 307);
}

export const config = {
  // The app is a single-route SPA — gate only the document request for /.
  // API routes answer 401 JSON themselves and never see this middleware.
  matcher: ["/"],
};
