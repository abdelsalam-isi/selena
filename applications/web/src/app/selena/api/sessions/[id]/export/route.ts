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

export async function GET(req: NextRequest) {
  const id = await uid(req);
  if (!id) return err(401, "سجّل الدخول الأول");
  if (!hermesAgentActive()) return err(503, "جسر هيرمس مش متاح دلوقتي");
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  const payload = null;
  let r: Response;
  try {
    r = await fetch(`${DASH()}/api/sessions/${encodeURIComponent(id)}/export`, {
      method: "GET",
      headers: { ...(cookie ? { cookie } : {}) },
      
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch { return err(502, "تعذر الوصول لبوابة هيرمس"); }
  const ab = await r.arrayBuffer();
  return new NextResponse(ab, {
    status: r.status,
    headers: {
      "Content-Type": r.headers.get("content-type") || "application/json",
      "Content-Disposition": r.headers.get("content-disposition") || "attachment",
      "Cache-Control": "no-store",
    },
  });
}
