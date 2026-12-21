// SELENA-PARITY (2026-10-05) — مسار جلسات من هيرمس (أمر المالك: تطابق ١٠٠٪).
// الملكية في هيرمس بالكوكي. مفيش أي داتا مصنوعة — تمرير مباشر.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
const DASH = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";
const err = (s: number, m: string) => NextResponse.json({ error: { code: s, message: m } }, { status: s });

async function uid(req: NextRequest): Promise<string | null> {
  const u = await resolveUser(req);
  if (!u.authenticated) return null;
  const id = ownerFilterUserId(u);
  return id ? String(id) : null;
}

export async function POST(req: NextRequest) {
  const id = await uid(req);
  if (!id) return err(401, "سجّل الدخول الأول");
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي");
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  const payload = await req.json().catch(() => ({}));
  let r: Response;
  try {
    r = await fetch(`${DASH()}/api/sessions/bulk-delete`, {
      method: "POST",
      headers: { ...(cookie ? { cookie } : {}), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    });
  } catch { return err(502, "تعذر الوصول لبوابة هيرمس"); }
  const data = await r.json().catch(() => ({}));
  return NextResponse.json(data, { status: r.status, headers: { "Cache-Control": "no-store" } });
}
