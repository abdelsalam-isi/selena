// SELENA-PARITY (2026-10-05) — قنوات المراسلة من هيرمس (تمرير كوكي).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";
import { channelAllowed, hasPlanLimits } from "@/lib/selena/plan-limits";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function auth(req: NextRequest) {
  const u = await resolveUser(req);
  if (!u.authenticated) return { e: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }), u };
  return { e: null, u, cookie: effectiveHermesCookie(req.headers.get("cookie")) };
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

export async function PUT(req: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  const a = await auth(req); if (a.e) return a.e;
  const { platform } = await params;
  if (!/^[a-z0-9_-]{2,32}$/i.test(platform)) return NextResponse.json({ error: { code: 400, message: "منصة غير صالحة" } }, { status: 400 });
  // PLAN-CHANNELS (أمر المالك 2026-10-07): برو = تلجرام بس · ماكس/ألترا = تلجرام + واتساب.
  // الباقة اللي مالهاش حدود معلنة (free) متتفرضش عليها حاجة — ممنوع اختراع سقف.
  const plat = platform.toLowerCase();
  if ((plat === "telegram" || plat === "whatsapp")
      && hasPlanLimits(a.u?.plan) && !channelAllowed(a.u?.plan, plat)) {
    return NextResponse.json(
      { error: { code: 403, message: `باقتك (${a.u?.plan ?? "free"}) مش بتسمح بقناة ${plat}`, reason: "plan_limit", kind: "channel" } },
      { status: 403 }
    );
  }
  const body = await req.json().catch(() => ({}));
  return proxy("PUT", `/api/messaging/platforms/${encodeURIComponent(platform)}`, a.cookie!, body);
}
