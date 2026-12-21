import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { answerPrompt } from "@/lib/selena/hermes-agent";
import { gatewayCall } from "@/lib/selena/gateway";

export const dynamic = "force-dynamic";

// VAULT-PROMPT (2026-10-07): إجابة برومبت سيرفر→عميل (خزنة/كود/إلخ).
// POST /selena/api/chat/prompt  { requestId, value }
// value = نص الإجابة (JSON string لمشروع الخزنة) أو null للرفض.
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!user.userId) {
    // بلا معرّف مستخدم مفيش R0 — مستحيل نثبت إن المُجيب هو مالك الـpark.
    return NextResponse.json({ error: { code: 403, message: "تعذّرت هوية المستخدم" } }, { status: 403 });
  }
  let body: { requestId?: unknown; value?: unknown } = {};
  try { body = await req.json(); } catch { /* body غلط */ }
  const requestId = String(body?.requestId ?? "");
  if (!requestId) {
    return NextResponse.json({ error: { code: 400, message: "requestId مطلوب" } }, { status: 400 });
  }
  // ASK-AND-CHOOSE (W08/F7 2026-11-15): تسوية كارت الاختيار.
  // POST /selena/api/chat/prompt { requestId, clarify: { parkId, answers } }
  // answers = [{ qid, text? | choice_index | choice_indices }] (فاضي =
  // تخطّي: تسوية من غير إجابات = التقرير الافتراضي). بنحوّل لـ
  // POST /api/clarify/settle على الـapi server (:8642) بالمفتاح
  // السيرفري HERMES_API_KEY (gatewayCall("hermes", ...) بيحطه Bearer)؛
  // الـR0 جوّه (user.id لازم يساوي مالك الـpark) وحالات 400/403/404/
  // 409/429 بتعدّي زي ما هي. فرع الـvault تحت زي ما هو.
  const clarify = (body as { clarify?: unknown })?.clarify;
  if (clarify && typeof clarify === "object") {
    const c = clarify as { parkId?: unknown; answers?: unknown };
    const parkId = typeof c.parkId === "string" ? c.parkId : "";
    const answers = Array.isArray(c.answers) ? c.answers : [];
    try {
      const res = await gatewayCall("hermes", "/api/clarify/settle", "POST", {
        park_id: parkId || undefined,
        request_id: requestId,
        user_id: user.userId,
        answers,
      });
      const payload = (res.data ?? {}) as Record<string, unknown>;
      return NextResponse.json(payload, { status: res.status });
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      const status = typeof code === "number" && code >= 400 && code < 600 ? code : 502;
      return NextResponse.json(
        { ok: false, code: "settle_unreachable", error: "تعذّر الوصول لخدمة التسوية — جرّب تاني." },
        { status },
      );
    }
  }
  const value = body?.value === null || body?.value === undefined ? null : String(body.value);
  const ok = answerPrompt(requestId, value);
  return NextResponse.json({ ok });
}
