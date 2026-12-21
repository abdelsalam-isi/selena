// SELENA-PARITY (2026-10-05) — حالة عملبة طويلة (تثبيت/تحديث مهارات) من هيرمس.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const u = await resolveUser(req);
  if (!u.authenticated) return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  if (!hermesAgentActive()) return NextResponse.json({ error: { code: 503, message: "جسر هيرمس مش متاح دلوقتي" } }, { status: 503 });
  const { name } = await params;
  const lines = Math.min(500, Math.max(1, Number(req.nextUrl.searchParams.get("lines") ?? 200) || 200));
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  try {
    const r = await fetch(`${DASH()}/api/actions/${encodeURIComponent(name)}/status?lines=${lines}`, {
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 }); }
}
