// SELENA-PARITY (2026-10-05) — مساحة ملفات هيرمس (أمر المالك: تطابق ١٠٠٪).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function requireAdmin(req: NextRequest) {
  const u = await resolveUser(req);
  if (!u.authenticated) return { e: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }) };
  if (u.role !== "admin" && u.role !== "superadmin") return { e: NextResponse.json({ error: { code: 403, message: "للإدارة بس" } }, { status: 403 }) };
  return { e: null, cookie: req.headers.get("cookie") ?? "" };
}

export async function POST(req: NextRequest) {
  const a = await requireAdmin(req);
  if (a.e) return a.e;
  const cookie = effectiveHermesCookie(a.cookie);
  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: { code: 400, message: "بيانات رفع غير صالحة" } }, { status: 400 }); }
  let r: Response;
  try {
    r = await fetch(`${DASH()}/api/files/upload-stream`, {
      method: "POST",
      headers: { ...(cookie ? { cookie } : {}) },
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(120000),
    });
  } catch { return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة هيرمس" } }, { status: 502 }); }
  const data = await r.json().catch(() => ({}));
  return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
}
