// GET /api/v1/sessions/{id} — تفاصيل جلسة وكيل + رسائلها (ملكية عبر كوكي الجلسة)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiRequest(req, "sessions");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { cookie } = auth.caller;
  if (!cookie) {
    return NextResponse.json({ error: { code: 503, message: "متاح على الإنتاج فقط" } }, { status: 503 });
  }
  const { id } = await ctx.params;
  const sid = String(id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  if (!sid) return NextResponse.json({ error: { code: 400, message: "id غير صالح" } }, { status: 400 });
  try {
    const res = await fetch(`${DASH_BASE()}/api/sessions/${sid}`, {
      headers: { cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404 || res.status === 403) {
      // AUDIT-C: 403 من البوابة = جلسة غيرك (guard_rest_session) — تُترجم
      // 404 بلا تسريب وجودها، كما في مسار سيلينا /selena/api/sessions/[id]
      // (قبله كانت 403 تتحول 502 وتكشف أن المعرف موجود لكنه مرفوض).
      return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
    }
    if (!res.ok) {
      return NextResponse.json({ error: { code: 502, message: "بوابة الجلسات رجعت " + res.status } }, { status: 502 });
    }
    const j = await res.json().catch(() => ({}));
    // AUDIT-C: شيل الحقول الضخمة/الداخلية قبل الرد — نفس تنضيف مسار
    // سيلينا /selena/api/sessions/[id] (system_prompt ~1MB و tool_names
    // و origin_json كانوا يُمرَّرون خامًا عبر v1 بلا تنضيف).
    if (j && typeof j === "object") {
      const row = j as Record<string, unknown>;
      delete row.system_prompt;
      delete row.tool_names;
      delete row.origin_json;
    }
    return NextResponse.json(j, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: { code: 502, message: "تعذر الوصول لبوابة الجلسات" } }, { status: 502 });
  }
}
