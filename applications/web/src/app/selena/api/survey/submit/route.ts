// POST /selena/api/survey/submit — إرسال الاستطلاع (مرة واحدة لكل مستخدم).
// ثبت 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط، بلا نشر).
// الفصل (Q5 منفصل عن Q1–Q4) غيّر قبول الجسم — ثلاثة أشكال (راجع
// validateSurveySubmit في survey-gate-logic.ts):
//   • full: Q1–Q4 + Q5 — كالسابق تمامًا (INSERT، و409 عند التكرار).
//   • satisfaction_only: Q1–Q4 وQ5 غائب — INSERT بقيمة حارسة
//     subscriptionIntent='pending' (العمود NOT NULL فلا تغيير مخطط).
//     الصف المعلّق لا يُعدّ "أكمل" في status؛ يبقى مؤهلًا لمتابعة Q5.
//   • intent_only: Q5 وحده — UPDATE لصف معلّق فقط؛ بلا صف معلّق → 400.
// المحفوظ بلا تغيير: 409 عند إرسال مكرر لإجابة كاملة؛ UNIQUE على userId
// (صفر تكرارات)؛ لا منح كريدتس تلقائي أبدًا — الشكوى تروح لحالة
// needs_review ويحسمها المالك يدويًا من الصندوق؛ نص المشكلة إجباري عند
// Q3=أيوه ونص الكلام الحلو إجباري عند Q4=أيوه (داخل التحقق المشترك).
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ensureSurveyTables, getSurveyResponseByUser } from "@/lib/selena/survey-db";
import { validateSurveySubmit, SURVEY_INTENT_PENDING } from "@/lib/selena/survey-gate-logic";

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

  const existing = await getSurveyResponseByUser(uid);
  const hasPending = !!existing && existing.subscriptionIntent === SURVEY_INTENT_PENDING;
  if (existing && !hasPending) {
    return NextResponse.json(
      { error: { code: 409, message: "أنت جاوبت على الاستطلاع ده قبل كده" } },
      { status: 409 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const v = validateSurveySubmit(body);
  if (!v.ok) {
    return NextResponse.json({ error: { code: 400, message: v.message } }, { status: 400 });
  }

  // إكمال المتابعة: Q5 وحده على صف معلّق موجود.
  if (v.kind === "intent_only") {
    if (!hasPending) {
      return NextResponse.json(
        { error: { code: 400, message: "لازم تجاوب على أسئلة الرضا الأول" } },
        { status: 400 },
      );
    }
    try {
      await db.$executeRawUnsafe(
        `UPDATE "SurveyResponse" SET "subscriptionIntent" = ? WHERE "userId" = ? AND "subscriptionIntent" = ?`,
        v.subscriptionIntent,
        uid,
        SURVEY_INTENT_PENDING,
      );
    } catch {
      return NextResponse.json(
        { error: { code: 500, message: "تعذّر حفظ رأيك — جرّب تاني" } },
        { status: 500 },
      );
    }
    return NextResponse.json({ ok: true, status: existing!.status, followup: true });
  }

  // إرسال جديد (كامل أو رضا فقط): صف معلّق موجود لا يقبل إلا intent_only.
  if (hasPending) {
    return NextResponse.json(
      { error: { code: 400, message: "أنت جاوبت على أسئلة الرضا قبل كده — باقي سؤال الاشتراك بس" } },
      { status: 400 },
    );
  }

  const isFull = v.kind === "full";
  const storedIntent = isFull ? v.subscriptionIntent! : SURVEY_INTENT_PENDING;
  const status = v.hadProblem === "yes" ? "needs_review" : "submitted";
  try {
    await db.$executeRawUnsafe(
      `INSERT INTO "SurveyResponse"
        ("id","userId","benefited","taskDone","hadProblem","problemText","testimonial","subscriptionIntent","status","createdAt")
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      uid,
      v.benefited,
      v.taskDone,
      v.hadProblem,
      v.problemText,
      v.testimonial,
      storedIntent,
      status,
      new Date().toISOString(),
    );
  } catch {
    // سباق إرسال مزدوج: الـ UNIQUE على userId يحسمها — اعتبرها إرسالًا ناجحًا سابقًا.
    const raced = await getSurveyResponseByUser(uid);
    if (raced) return NextResponse.json({ ok: true, already: true });
    return NextResponse.json(
      { error: { code: 500, message: "تعذّر حفظ رأيك — جرّب تاني" } },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, status, pendingIntent: !isFull });
}
