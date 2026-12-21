// Bot pane-open fix (2026-11-08, bot-pane-open-fix-20261108) — GET a session's
// transcript. Same fallback as ../route.ts (see that file for the full
// boundary): try each validated bot profile FIRST (server-side
// `?profile=<slug>`), because a bot sid may also have a 0-message shadow
// row in the launch store that the plain call would return instead of the
// real transcript; only when no bot store owns the id do we fall through to
// the plain (launch) call. The client never sends, sees, or names a profile;
// the dashboard stays the sole auth authority (non-admin `?profile=` retries
// 403, so unauthorized callers still get the launch response). All query
// params (limit/offset/order/include_compacted) are forwarded unchanged by
// proxyToDashboard.
import { NextRequest, NextResponse } from "next/server";
import { proxyToDashboard } from "@/lib/selena/webapp-proxy";
import { listBotProfileSlugs } from "@/lib/selena/bot-session-resolve";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const path = `/api/sessions/${encodeURIComponent(id)}/messages`;
  // Bot-profile transcripts FIRST (see ../route.ts: a profile-less resume
  // plants a 0-message shadow row in the launch store under the bot sid,
  // which the plain call would return instead of the real transcript).
  let botForbidden = false;
  for (const slug of listBotProfileSlugs()) {
    const retry = await proxyToDashboard(req, path, { serverProfile: slug });
    if (retry.status === 200) return retry;
    if (retry.status === 403) botForbidden = true;
    // 404 (not in this bot's store): try the next bot.
  }
  // The transcript IS in a bot store but the dashboard refused the caller:
  // mask it as not-found instead of falling through to the launch store's
  // (possibly shadow) response.
  if (botForbidden) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }
  return proxyToDashboard(req, path);
}
