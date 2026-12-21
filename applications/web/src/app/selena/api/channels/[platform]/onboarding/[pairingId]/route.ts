// SELENA-PARITY (2026-10-05) — قنوات المراسلة من هيرمس (تمرير كوكي).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function auth(req: NextRequest) {
  const u = await resolveUser(req);
  if (!u.authenticated) return { e: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }) };
  return { e: null, cookie: effectiveHermesCookie(req.headers.get("cookie")) };
}
async function proxy(method: string, path: string, cookie: string, body?: unknown) {
  try {
    const r = await fetch(`${DASH()}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 });
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ platform: string; pairingId: string }> }) {
  const a = await auth(req); if (a.e) return a.e;
  const { platform, pairingId } = await params;
  if (!/^(telegram|whatsapp)$/i.test(platform)) return NextResponse.json({ error: { code: 400, message: "منصة غير مدعومة" } }, { status: 400 });
  return proxy("GET", `/api/messaging/${platform}/onboarding/${encodeURIComponent(pairingId)}`, a.cookie!);
}
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ platform: string; pairingId: string }> }) {
  const a = await auth(req); if (a.e) return a.e;
  const { platform, pairingId } = await params;
  if (!/^(telegram|whatsapp)$/i.test(platform)) return NextResponse.json({ error: { code: 400, message: "منصة غير مدعومة" } }, { status: 400 });
  return proxy("DELETE", `/api/messaging/${platform}/onboarding/${encodeURIComponent(pairingId)}`, a.cookie!);
}
