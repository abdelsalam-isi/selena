// SELENA-PARITY (2026-10-05) — وكيل أفعال البروفايلات من هيرمس (تمرير كوكي).
// بيغطّي: active · description · describe-auto · model · PATCH/DELETE ·
// setup-command · soul (GET/PUT) — كلها تحت /api/profiles/*.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";
const ALLOWED = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: NextRequest, { params }: Ctx) {
  const user = await resolveUser(req);
  if (!user.authenticated) return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  if (!ALLOWED.has(req.method)) return NextResponse.json({ error: { code: 405, message: "طريقة غير مدعومة" } }, { status: 405 });
  if (!hermesAgentActive()) return NextResponse.json({ error: { code: 503, message: "جسر هيرمس مش متاح دلوقتي" } }, { status: 503 });
  const { path } = await params;
  const tail = (path ?? []).map((p) => encodeURIComponent(p)).join("/");
  if (!tail) return NextResponse.json({ error: { code: 400, message: "مسار مطلوب" } }, { status: 400 });
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  const body = req.method === "GET" || req.method === "DELETE" ? undefined : await req.text();
  try {
    const r = await fetch(`${DASH()}/api/profiles/${tail}`, {
      method: req.method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body || undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 });
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
