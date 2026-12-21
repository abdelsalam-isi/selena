// Phase 1 (selena-webapp-merge) — generic Webapp → dashboard proxy.
// Every /api/* path without a more specific route lands here and is
// forwarded to the Hermes dashboard, session-scoped, with `profile`
// stripped (P0 backstop — see lib/selena/webapp-proxy.ts). Static routes
// under /api/v1/* and the explicit /api/webapp/* + /api/ui-preferences +
// /api/chat/* routes win over this catch-all by Next.js precedence.
import { NextRequest, NextResponse } from "next/server";
import { proxyToDashboard } from "@/lib/selena/webapp-proxy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(req: NextRequest, params: { path: string[] }): Promise<NextResponse> {
  const path = `/api/${params.path.map((s) => encodeURIComponent(s)).join("/")}`;
  return proxyToDashboard(req, path);
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, await ctx.params);
}
export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, await ctx.params);
}
export async function PUT(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, await ctx.params);
}
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, await ctx.params);
}
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, await ctx.params);
}
