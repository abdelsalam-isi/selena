// POST/GET /selena/api/video-lectures — فيديوهات شرح (تكامل video-forge v8.1)
// V2-BUILD: كل نداء forge من السيرفر فقط. لا يُعاد للعميل أبدًا: رابط
// forge، معرّف forge، مسارات forge، أو نص المحاضرة (src_text).
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  VIDEO_VOICES, VIDEO_MAX_TEXT_CHARS,
  listVideoJobs, writeVideoJob, publicVideoJob, forgeSubmit, refreshVideoJob,
  prepareForgeInput, type VideoJob,
} from "@/lib/selena/video-lectures";

export const dynamic = "force-dynamic";

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const jobs = await listVideoJobs(uid);
  // P0-GATE 2C: the list used to return stored sidecars verbatim, so a job
  // whose client never polled its detail route looked `queued` forever
  // even after Forge finished it. Sync every non-terminal job here, one
  // failure at a time, so the list view can never go stale on its own.
  const synced: VideoJob[] = [];
  for (const job of jobs) {
    if (job.state === "done" || job.state === "error" || job.state === "cancelled") {
      synced.push(job);
      continue;
    }
    // NOTE (Phase 3, patch-3 integration): jobs without a Forge id are
    // also passed through refreshVideoJob, whose no-Forge-id branch
    // converts only over-bound (90 min) orphans to an explicit error;
    // fresh jobs are returned unchanged.
    try {
      const { job: updated } = await refreshVideoJob(job);
      synced.push(updated);
    } catch {
      synced.push(job);
    }
  }
  return NextResponse.json(
    { jobs: synced.map(publicVideoJob) },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const sourceFileId = typeof body.sourceFileId === "string" && body.sourceFileId.trim() ? body.sourceFileId.trim() : null;
  const pastedText = typeof body.text === "string" && body.text.trim() ? body.text.trim() : null;
  if ((sourceFileId && pastedText) || (!sourceFileId && !pastedText)) {
    return err(400, "اختار ملفًا مملوكًا أو الصق نصًا — واحد فقط، لا الاثنين ولا لا شيء");
  }
  const voice = typeof body.voice === "string" ? body.voice.trim() : "noelle";
  if (!(VIDEO_VOICES as readonly string[]).includes(voice)) {
    return err(400, "صوت غير معروف — اختار من الأصوات العشرة المتاحة");
  }
  let quizSize: number | null = null;
  if (body.quizSize !== undefined && body.quizSize !== null && body.quizSize !== "") {
    const q = Number(body.quizSize);
    if (!Number.isInteger(q) || q < 3 || q > 10) return err(400, "حجم الاختبار لازم يكون عددًا صحيحًا بين ٣ و١٠");
    quizSize = q;
  }
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 200) : null;

  // DAILY-TOKEN: المحاضرة تُخصم من الميزانية اليومية المشتركة
  // عند قبول Forge فقط (رفض Forge لا يستهلك شيئًا). الفحص المسبق
  // هنا = الميزانية غير منفذة (دور المحاضرة يكلّف سقف طول الباقة
  // × 50,000 توكن/دقيقة RATIONING — انظر daily-tokens.ts)؛ القيد
  // الحقيقي الثاني هو حصة HeyGen المجانية الخارجية نفسها: عند
  // نفادها يردّ Forge بخطأ حصة فيُعاد للمستخدم تأجيل صادق (لا
  // طابور صامت). لا عدّاد وحدات HeyGen مخترع في Selena لأن
  // وحدات المحاضرة الواحدة غير موثّقة في الكود.
  const isLectureAdmin = user.role === "admin" || user.role === "superadmin";
  const { planDef } = await import("@/lib/selena/plans");
  const { resolveUserPlanId, dailyBudgetRemaining, consumeDailyBudget } = await import("@/lib/selena/plan-quota");
  const effPlan = !isLectureAdmin ? await resolveUserPlanId(uid, user.plan) : "ultra";
  const lectureDef = planDef(effPlan);
  if (!isLectureAdmin) {
    const lchk = await dailyBudgetRemaining(uid, effPlan);
    if (lchk.unavailable) {
      return NextResponse.json(
        { error: { code: 503, type: "quota_unavailable", messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل." } },
        { status: 503 }
      );
    }
    if (lchk.remaining <= 0) {
      const { combinedOverLimitMessage } = await import("@/lib/selena/plans");
      return NextResponse.json(
        { error: { code: 429, type: "quota_exceeded", messageAr: combinedOverLimitMessage(effPlan, lchk.used, lchk.budget, lchk.bank ?? 0) }, quota: { used: lchk.used, limit: lchk.budget, bank: lchk.bank ?? 0, bankCap: lchk.bankCap ?? 0, source: "local" } },
        { status: 429 }
      );
    }
  }

  const now = new Date().toISOString();
  const job: VideoJob = {
    id: crypto.randomUUID(),
    userId: uid,
    sourceFileId,
    sourceName: sourceFileId ? "" : "نص ملصوق",
    title,
    voice,
    quizSize,
    forgeJobId: "",
    state: "queued",
    stage: null,
    step: null,
    progress: 0,
    durationSec: null,
    sizeBytes: null,
    error: null,
    detail: null,
    errorKind: null,
    artifacts: {},
    truncated: false,
    truncatedNote: null,
    stale: false,
    createdAt: now,
    updatedAt: now,
  };

  let forgeBody: Record<string, unknown>;
  if (sourceFileId) {
    const prep = await prepareForgeInput(uid, sourceFileId);
    if (prep.kind === "error") return err(400, prep.error);
    // PLANS: سقف صفحات المصدر للباقة (10/20/30/30) — ينطبق على PDF
    // فقط (النص الملصوق/المستخرج له سقف الحروف التقني).
    if (!isLectureAdmin && prep.kind === "path" && prep.pages > lectureDef.lectureSourcePagesMax) {
      return err(400, `عدد صفحات المصدر (${prep.pages}) يتجاوز حد باقتك (${lectureDef.lectureSourcePagesMax} صفحة). اختر أهم ${lectureDef.lectureSourcePagesMax} صفحة أو قسمها.`);
    }
    job.sourceName = prep.sourceName;
    job.truncated = prep.kind === "text" ? prep.truncated : false;
    job.truncatedNote = prep.note;
    forgeBody = prep.kind === "path"
      ? { path: prep.path, title: title ?? undefined, quiz_size: quizSize ?? undefined, voice }
      : { text: prep.text, title: title ?? undefined, quiz_size: quizSize ?? undefined, voice };
  } else {
    const text = pastedText as string;
    job.truncated = text.length > VIDEO_MAX_TEXT_CHARS;
    job.truncatedNote = job.truncated
      ? `تم اقتطاع النص إلى ${VIDEO_MAX_TEXT_CHARS} حرفًا (حد forge: ٤٠ مقطعًا) — ما بعد الحد لم يُرسل.`
      : null;
    forgeBody = {
      text: job.truncated ? text.slice(0, VIDEO_MAX_TEXT_CHARS) : text,
      title: title ?? undefined, quiz_size: quizSize ?? undefined, voice,
    };
  }

  const res = await forgeSubmit(forgeBody);
  if ("error" in res) {
    job.state = "error";
    job.error = res.error.slice(0, 400);
    job.errorKind = /429|quota|rate limit|heygen|النطق/i.test(res.error) ? "quota" : "service";
    job.detail = res.status === 503
      ? "خدمة الفيديو غير جاهزة الآن (لا يوجد محرك نص/صوت متاح) — لم يبدأ أي شغل"
      : null;
    job.updatedAt = new Date().toISOString();
    await writeVideoJob(job);
    return NextResponse.json(
      { error: { code: res.status, message: job.error, job: publicVideoJob(job) } },
      { status: res.status === 400 ? 400 : 502 }
    );
  }
  job.forgeJobId = res.jobId;
  job.updatedAt = new Date().toISOString();
  await writeVideoJob(job);
  // DAILY-TOKEN: خصم سعر المحاضرة كاملًا عند قبول forge (سقف
  // طول الباقة × 50,000 توكن/دقيقة — سعر ثابت معلن؛ المحاضرة
  // الأقصر لا تُسترد فرقها، وهذا معلن في التقرير وواجهة الباقات).
  // فشل العدّاد هنا لا يلغي المهمة المقبولة فعلًا — تحذير صادق
  // في الرد بدل كذبة.
  let lectureQuotaWarning: string | undefined;
  if (!isLectureAdmin) {
    const { lectureFlatTokens } = await import("@/lib/selena/daily-tokens");
    const lres = await consumeDailyBudget(uid, lectureFlatTokens(lectureDef.lectureLengthMinutesMax), "lecture", effPlan).then((r) => r).catch(() => null);
    if (!lres) lectureQuotaWarning = "تم قبول المحاضرة لكن عدّاد الباقة لم يحدث — بلغ الإدارة إن تكرر.";
    else if (lres.shortfall > 0) lectureQuotaWarning = `تم قبول المحاضرة لكن جزء من خصم الباقة (${lres.shortfall} توكن) لم يُسجَّل — بلغ الإدارة إن تكرر.`;
  }
  return NextResponse.json({ job: publicVideoJob(job), ...(lectureQuotaWarning ? { quotaWarning: lectureQuotaWarning } : {}) }, { status: 201 });
}
