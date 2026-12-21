// Bot pane-open fix (2026-11-08, bot-pane-open-fix-20261108) — GET one session.
//
// The browser must never send a `profile` param (P0 §10.1), so the transcript
// open for a bot-profile session fails: the dashboard resolves the id against
// the launch profile's store, where the bot session does not live (404 — or,
// worse, a 0-message shadow row planted there by a profile-less
// `session.resume`). This route (more specific than the /api/[...path]
// catch-all, so it wins by Next.js precedence) therefore tries each validated
// bot profile FIRST — server-side, with the caller's own session cookie —
// via `proxyToDashboard`'s `serverProfile` option (`?profile=<slug>`). The
// first 200 wins and is returned verbatim; only when no bot store owns the id
// do we fall through to the plain (launch) call and return its response
// verbatim (including a genuine 404 for unknown ids).
//
// The client never sends, sees, or names a profile: the slug comes from the
// server's own bot-profile list, never from request input. Auth stays with
// the dashboard as sole authority: the retry carries the caller's cookie, and
// the dashboard 403s any non-admin `?profile=` request (proven 2026-11-08),
// so an unauthorized caller falls through to the launch response — no
// existence leak. GET only: mutations (PATCH/DELETE) stay on the catch-all,
// unchanged.
import { NextRequest, NextResponse } from "next/server";
import { proxyToDashboard } from "@/lib/selena/webapp-proxy";
import { listBotProfileSlugs } from "@/lib/selena/bot-session-resolve";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const path = `/api/sessions/${encodeURIComponent(id)}`;
  // Bot-profile sessions FIRST: a bot sid may ALSO have a shadow row in the
  // launch store (planted by a profile-less `session.resume` — proven
  // 2026-11-08: resuming the markting sid without a profile inserted a
  // 0-message `profile_name='default'` row under the same id), which the
  // unprofiled dashboard call would return instead of the real transcript.
  // The bot store's row is authoritative for its own ids. Only when no bot
  // store owns the id do we fall through to the plain (launch) call.
  let botForbidden = false;
  for (const slug of listBotProfileSlugs()) {
    const retry = await proxyToDashboard(req, path, { serverProfile: slug });
    if (retry.status === 200) return retry;
    if (retry.status === 403) botForbidden = true;
    // 404 (not in this bot's store): try the next bot.
  }
  // The id IS in a bot store but the dashboard refused the caller (non-admin):
  // mask it as not-found instead of falling through to the launch store,
  // where a shadow row under the same id would otherwise leak its existence.
  if (botForbidden) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }
  return proxyToDashboard(req, path);
}
