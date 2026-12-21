// SELENA-PARITY (2026-10-05) — إدارة مفاتيح البيئة من هيرمس (تمرير كوكي).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function proxy(req: NextRequest, method: string) {
  const u = await resolveUser(req);
  if (!u.authenticated) return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  if (u.role !== "admin" && u.role !== "superadmin") return NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 });
  if (!hermesAgentActive()) return NextResponse.json({ error: { code: 503, message: "جسر هيرمس مش متاح دلوقتي" } }, { status: 503 });
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  const body = await req.text();
  try {
    const r = await fetch(`${DASH()}/api/env`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), "Content-Type": "application/json" },
      body: body || undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 }); }
}

export async function PUT(req: NextRequest) { return proxy(req, "PUT"); }
export async function DELETE(req: NextRequest) { return proxy(req, "DELETE"); }
