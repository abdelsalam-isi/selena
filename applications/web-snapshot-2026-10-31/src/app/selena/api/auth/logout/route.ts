import { NextRequest, NextResponse } from "next/server";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

/** Collect upstream Set-Cookie headers (session clearing / refresh). */
function upstreamSetCookies(upstream: Response | null): string[] {
  if (!upstream) return [];
  const h = upstream.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === "function") return h.getSetCookie();
  // very old runtimes: single joined header (best effort split)
  const joined = upstream.headers.get("set-cookie");
  return joined ? [joined] : [];
}

export async function POST(req: NextRequest) {
  let upstream: Response | null = null;
  if (isProdBackend()) {
    try {
      upstream = await fetch(
        `${process.env.SELENA_API_BASE || "http://127.0.0.1:8000"}/auth/logout`,
        {
          method: "POST",
          headers: { cookie: req.headers.get("cookie") ?? "" },
          redirect: "manual", // keep the 302 — its Set-Cookie clearing headers
          signal: AbortSignal.timeout(8000),
        }
      );
    } catch {
      upstream = null; // best effort — clear what we can below
    }
  }

  // P0-B (20261002): the logout must ACTUALLY clear the browser's session
  // cookies. Hermes emits every name variant (__Host-/__Secure-/bare) on its
  // 302 — the old proxy followed the redirect and swallowed them all, so the
  // cookies survived logout in the browser. Forward them verbatim (manual
  // header list — the NextResponse cookies API rewrites the list and drops
  // raw entries), plus belt-and-suspenders bare-name expirations.
  const setCookies = upstreamSetCookies(upstream);
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  for (const sc of setCookies) {
    try {
      headers.append("set-cookie", sc);
    } catch {
      // a malformed upstream cookie must never break logout
    }
  }
  if (!setCookies.length) {
    for (const n of [
      "hermes_session_at",
      "hermes_session_rt",
      "hermes_session_provider",
    ]) {
      try {
        headers.append(
          "set-cookie",
          `${n}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
        );
      } catch {
        // unreachable
      }
    }
  }
  return new NextResponse(JSON.stringify({ ok: true }), {
    status: 200,
    headers,
  });
}
