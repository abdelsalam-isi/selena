// SELENA-PARITY (2026-10-05) — إنشاء بروفايل من هيرمس (POST /api/profiles).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  if (!hermesAgentActive()) return NextResponse.json({ error: { code: 503, message: "جسر هيرمس مش متاح دلوقتي" } }, { status: 503 });
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  const body = await req.text();
  try {
    const r = await fetch(`${DASH()}/api/profiles`, {
      method: "POST",
      headers: { ...(cookie ? { cookie } : {}), "Content-Type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 }); }
}
