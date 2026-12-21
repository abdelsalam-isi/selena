// Phase 4 follow-up (P2, webhooks-delete-20261109) — DELETE /api/webhooks/{name}.
//
// Hermes' DELETE handler calls destructive_profile: on a multiplex host it
// 400s when no profile is named. The browser must never name a profile
// (P0 §10.1 — the transport strips it and the proxy is the backstop), so the
// DELETE could never succeed through the catch-all. The subscriptions live in
// the dashboard's own (ambient) home — the same scope the create/list calls
// already use — so this route (more specific than the /api/[...path]
// catch-all, so it wins by Next.js precedence) names that scope server-side
// with the documented "current" sentinel (Hermes _is_current_profile:
// None/""/"current" = the dashboard's own profile), exactly as the sessions
// routes resolve their profile server-side. Nothing here comes from request
// input; the value is a hardcoded server-side constant.
// Other methods pass through unchanged (the catch-all's behaviour), so e.g.
// POST /api/webhooks/enable (a one-segment path this route also matches)
// keeps working.
import { NextRequest, NextResponse } from "next/server";
import { proxyToDashboard } from "@/lib/selena/webapp-proxy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function passthrough(req: NextRequest, ctx: { params: Promise<{ name: string }> }): Promise<NextResponse> {
  const { name } = await ctx.params;
  const path = `/api/webhooks/${encodeURIComponent(name)}`;
  return proxyToDashboard(req, path);
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  return passthrough(req, ctx);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  return passthrough(req, ctx);
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  return passthrough(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  return passthrough(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const path = `/api/webhooks/${encodeURIComponent(name)}`;
  // Server-resolved profile only: the dashboard's own scope, where the
  // subscription was created. The client never names a profile.
  return proxyToDashboard(req, path, { serverProfile: "current" });
}
