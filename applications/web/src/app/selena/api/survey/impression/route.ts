// POST /selena/api/survey/impression — تسجيل ظهور فعلي للمودال.
// ثبت 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط، بلا نشر).
// التصميم: يُستدعى من البوابة عند الفتح الفعلي فقط (shownAt + السبب +
// المتغير + الزناد)، لا عند استدعاء status — status يُستطلَع كل 60
// ثانية فتسجيله يبالغ في العد. منع التكرار: مفتاح فريد (userId, day)
// فيُسجَّل ظهور واحد لكل مستخدم في اليوم الواحد حتى لو فتح المودال
// وأغلقه وفتحه ثانية. الخطأ هنا لا يفشل العميل أبدًا (recorded:false).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ensureSurveyTables, recordSurveyImpression } from "@/lib/selena/survey-db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  await ensureSurveyTables();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const recorded = await recordSurveyImpression({
    userId: uid,
    reason: typeof body.reason === "string" ? body.reason : "unknown",
    variant: typeof body.variant === "string" ? body.variant : "unknown",
    trigger: typeof body.trigger === "string" ? body.trigger : "unknown",
  });
  return NextResponse.json({ ok: true, recorded });
}
