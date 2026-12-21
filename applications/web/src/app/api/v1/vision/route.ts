// POST /api/v1/vision — تحليل صورة (base64) — نفس مسار الإنتاج بالفوترة
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest, billingReq } from "@/lib/selena/api-auth";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { visionText } from "@/lib/selena/tts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "vision", "general");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { user } = auth.caller;
  const body = await req.json().catch(() => ({}));
  const b64 = String(body.imageBase64 ?? "").replace(/^data:[^,]+,/, "");
  if (!b64) {
    return NextResponse.json({ error: { code: 400, message: "imageBase64 مطلوب" } }, { status: 400 });
  }
  if (b64.length > 12 * 1024 * 1024) {
    return NextResponse.json({ error: { code: 413, message: "الصورة كبيرة أوي" } }, { status: 413 });
  }
  const question =
    typeof body.question === "string" && body.question.trim()
      ? body.question.trim().slice(0, 1000)
      : "وصف الصورة دي بالتفصيل بالعربي.";
  const reserve = await reserveBillable({ user, req: billingReq(auth.caller), action: "vision", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  try {
    const text = await visionText(b64, question);
    return NextResponse.json({ text }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: { code: 502, message: (err as Error).message ?? "تحليل الصورة فشل" } }, { status: 502 });
  }
}
