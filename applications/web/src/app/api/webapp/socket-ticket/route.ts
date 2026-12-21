// Phase 1 (selena-webapp-merge) — Webapp socket-ticket translation.
//
// The shell mints gateway-socket tickets at POST /api/webapp/socket-ticket
// ?socket=gateway (Hermes' own web server route). The dashboard (:8000)
// has NO such route (404); Selena's established equivalent is POST
// /api/auth/ws-ticket (cookie → ticket), which the dashboard DOES serve and
// which Selena's own hermes-agent / hermes-rpc already use. This route
// translates the one into the other, so the shell dials /api/ws exactly as
// it does on Hermes' server, with a ticket the dashboard minted for this
// session. Only `socket=gateway` is translated — the audio/host-terminal
// sockets are out of Phase 1 scope (Selena Live Mode is separate; the
// terminal is not opened to users) and answer 404, as the dashboard would.
import { NextRequest, NextResponse } from "next/server";
import { dashboardFetch } from "@/lib/selena/webapp-proxy";
import { forwardCookie } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const socket = new URL(req.url).searchParams.get("socket");
  if (socket !== "gateway") {
    return NextResponse.json(
      { detail: `No such API endpoint: /api/webapp/socket-ticket?socket=${socket ?? ""}` },
      { status: 404 }
    );
  }
  const cookie = forwardCookie(req);
  if (!cookie) {
    return NextResponse.json(
      { detail: "Unauthorized", error: "unauthenticated" },
      { status: 401 }
    );
  }
  let minted: { ok: boolean; status: number; json: unknown };
  try {
    minted = await dashboardFetch("/api/auth/ws-ticket", cookie, { body: {}, method: "POST" });
  } catch {
    return NextResponse.json({ detail: "Hermes dashboard unreachable" }, { status: 502 });
  }
  if (!minted.ok) {
    return NextResponse.json(
      { detail: "Could not mint a gateway ticket" },
      { status: minted.status === 401 ? 401 : 502 }
    );
  }
  const ticket = (minted.json as { ticket?: unknown } | null)?.ticket;
  if (typeof ticket !== "string" || !ticket) {
    return NextResponse.json({ detail: "Dashboard returned no ticket" }, { status: 502 });
  }
  // The ticket value itself is never logged.
  return NextResponse.json({ ticket });
}
