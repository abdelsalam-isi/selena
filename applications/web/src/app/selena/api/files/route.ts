import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  listUserFiles,
  saveUserFileWithStatus,
  filePathContract,
  ensureUserTree,
  type FileCategory,
} from "@/lib/selena/user-files";
import { validateBase64 } from "@/lib/selena/file-contract";

export const dynamic = "force-dynamic";

const CATS: FileCategory[] = ["uploads", "generated", "library", "downloads"];

// GET /selena/api/files — قائمة ملفات المستخدم (ownership-scoped)
// + عقد المسارات (File Path Contract) للشفافية في الواجهة
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const url = new URL(req.url);
  const cat = url.searchParams.get("category");
  const query = url.searchParams.get("q") ?? undefined;
  const category = cat && CATS.includes(cat as FileCategory) ? (cat as FileCategory) : undefined;
  await ensureUserTree(uid).catch(() => undefined);
  const files = await listUserFiles(uid, { category, query });
  const contract = filePathContract(uid);
  return NextResponse.json(
    {
      files,
      total: files.length,
      contract: {
        CURRENT_USER_ID: contract.CURRENT_USER_ID,
        categories: CATS,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// POST /selena/api/files — رفع ملف (JSON base64) إلى مساحة المستخدم:
// User → Validate → Identify → Store on disk → DB record + ownership
// (Upload Pipeline — نقطة ٧ من أمر المالك)
//
// (UPLOAD-POLICY 2026-10-05 · أمر المالك) بوابة الحصة هنا قبل أي حفظ:
//   1) سقف الطلب الواحد (إجمالي المرفقات، 200MB) من محرك الحصص المركزي
//      — الحارس الوحيد المتبقي ضد الإساءة.
//   2) (QUOTA-LOCKS-REMOVAL 2026-11-10) الحد اليومي (بايتات) وحد النوع
//      (ملف/صورة/فيديو) أُلغيا لكل الخطط — بلا حد.
//   3) الاستهلاك **بعد نجاح الحفظ 100%** فقط (الفشل لا يستهلك العدّاد)
// B-FIX-5 (2026-11-18 · «فشل الطلب» على الرفع، e0929fdc 05:34): the
// POST body lives in postFiles so the exported POST can catch ANY
// unexpected throw and answer a coded Arabic upload failure instead of
// Next.js's generic 500 — which the client renders as the meaningless
// «فشل الطلب». (A route module that fails to LOAD — e.g. the Nov 17
// missing-chunk build — still 500s before this handler runs; that case
// is caught by the deploy-time chunk check, scripts/check-next-chunks.sh.)
async function postFiles(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    mime?: string;
    dataBase64?: string;
    category?: string;
    origin?: string;
    meta?: Record<string, unknown>;
    conversationId?: string;
  };
  const name = String(body.name ?? "").trim();
  const dataBase64 = String(body.dataBase64 ?? "").replace(/^data:[^,]+,/, "");
  if (!name || !dataBase64) {
    return NextResponse.json({ error: { code: 400, message: "الاسم والملف مطلوبين" } }, { status: 400 });
  }
  // PROMPT3-FINAL — رفض مبكر لترميز تالف/فارغ بسبب صريح بدل 500 غامض.
  const b64 = validateBase64(dataBase64);
  if (!b64.ok) {
    return NextResponse.json(
      { error: { code: 400, message: b64.reason === "empty_file" ? "الملف فارغ" : "ترميز الملف غير صالح", reason: b64.reason } },
      { status: 400 }
    );
  }
  // ربط صريح بالمحادثة عند إرساله (شكل صالح فقط — غير الصالح يُتجاهل
  // لا يُرفض الرفع كله بسببه).
  // AUDIT-C: الربط كان يُقبل لأي conversationId بالشكل الصحيح دون
  // تحقق ملكية — رافع يقدر يربط ملفه بمحادثة مستخدم آخر في meta.
  // الآن: محادثة غير مملوكة للمُرسل = الربط يُسقط بصمت (الرفع يكمل)،
  // ولا يُخزَّن أي رابط عابر للمستخدمين. فشل الاستعلام نفسه لا يُسقط
  // الربط (يُحفظ كما قبل) حتى لا يكسر الرفع بعطل DB عابر.
  let conversationId =
    typeof body.conversationId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(body.conversationId)
      ? body.conversationId
      : undefined;
  if (conversationId) {
    try {
      const owned = await db.chatSession.findFirst({ where: { id: conversationId, userId: uid } });
      if (!owned) conversationId = undefined;
    } catch {
      /* keep linkage on lookup error — upload must not fail on a DB blip */
    }
  }
  // حجم البايتات الحقيقي (base64 ≈ 4/3 من الأصلي)
  const approxBytes = Math.floor((dataBase64.length * 3) / 4);
  // تصنيف نوع المرفق من الميم (لحد الأنواع اليومي)
  const mimeLc = String(body.mime || "").toLowerCase();
  const upKind: "image" | "video" | "file" = mimeLc.startsWith("image/")
    ? "image"
    : mimeLc.startsWith("video/")
      ? "video"
      : "file";
  // ── بوابة الرفع (QUOTA-LOCKS-REMOVAL 2026-11-10 · أمر المالك) ──
  // أُلغيت كل حدود الرفع العددية واليومية (ملفات/صور/فيديوهات، كل
  // الخطط): الجسر المركزي لا يرفض إلا تجاوز سقف الطلب الواحد (200MB
  // إجمالي المرفقات في الرسالة — الحارس الوحيد المتبقي ضد الإساءة).
  // عند فشل الجسر (degraded) يُكمل الرفع بلا بوابة (العدّاد المحلي
  // للحجم اليومي أُلغي مع السقف نفسه). الرفض الوحيد هنا = 413 لحجم
  // الطلب؛ لا 429 ولا 403 من مسار الرفع بعد اليوم.
  // DAILY-TOKEN REVISION: فهم الملف يُخصم ضمن توكنات الدور نفسه.
  // ملاحظة: قاعدة videoAllowed القديمة أُلغيت — videoPerDay كان
  // سقف رفع/تحليل فيديو وليس سقف محاضرات (التصميم §أ-2)، ورفع
  // الفيديو اليوم يُحكم كأي ملف: سقف الطلب الواحد فقط.
  let bridgeDegraded = false;
  let quota: Record<string, unknown> | null = null;
  try {
    const cookie = req.headers.get("cookie") ?? "";
    const { checkUpload } = await import("@/lib/selena/upload-quota");
    const pre = await checkUpload(cookie, upKind, 1, approxBytes);
    if (!pre.allowed && !pre.degraded) {
      // الرفض الوحيد المتبقي من الجسر هو سقف الطلب الواحد (200MB) → 413.
      // أي سبب رفض آخر (لا يوجد اليوم) يبقى 429 دفاعيًا.
      const tooLarge = (pre as { reason?: string }).reason === "request_too_large";
      return NextResponse.json(
        { error: { code: tooLarge ? 413 : 429, message: pre.message || "تجاوزت حد رفع الملفات", reason: (pre as { reason?: string }).reason }, quota: pre },
        { status: tooLarge ? 413 : 429 }
      );
    }
    bridgeDegraded = !!pre.degraded;
    quota = pre as unknown as Record<string, unknown>;
  } catch {
    bridgeDegraded = true;
    quota = null;
  }
  // سقف الطلب الواحد (200MB) — الحارس الوحيد المتبقي ضد الإساءة
  // (الاستثناء الوحيد في أمر إلغاء الأقفال): يُفرض محليًا أيضًا حتى
  // لو تعذّر الجسر (degraded)، لأن تجاوزًا بلا أي سقف يقبل بايتات
  // بلا حد. القيمة من البيئة أو 200MB افتراضيًا.
  const MAX_BYTES = Number(process.env.SELENA_UPLOAD_MAX_BYTES || 200 * 1024 * 1024);
  if (approxBytes > MAX_BYTES) {
    return NextResponse.json(
      { error: { code: 413, message: `الملف أكبر من الحد (${Math.round(MAX_BYTES / (1024 * 1024))}MB)` } },
      { status: 413 }
    );
  }
  const category = CATS.includes(body.category as FileCategory) ? (body.category as FileCategory) : "uploads";
  const savedRes = await saveUserFileWithStatus({
    userId: uid,
    category,
    origin: body.origin ?? "upload",
    name,
    mime: String(body.mime || "application/octet-stream"),
    dataBase64,
    meta: body.meta,
    ...(conversationId ? { conversationId } : {}),
  });
  if (!savedRes.ok) {
    // فشل الحفظ → مفيش استهلاك (العدّاد لا يُستهلك عند الفشل) + سبب صريح.
    return NextResponse.json(
      { error: { code: 500, message: savedRes.error, reason: savedRes.reason } },
      { status: 500 }
    );
  }
  const saved = savedRes.file;
  // ── استهلاك الحصة بعد نجاح الحفظ بالكامل (أمر المالك: العدّاد بعد الاكتمال) ──
  // (QUOTA-LOCKS-REMOVAL 2026-11-10) — العدّاد المحلي لحجم الرفع اليومي
  // أُلغي مع سقفه؛ لا استهلاك محلي بعد اليوم. استهلاك الجسر باقٍ
  // للمراقبة فقط (عدّادات بلا رفض في محرك الحصص).
  if (!bridgeDegraded) {
    try {
      const cookie2 = req.headers.get("cookie") ?? "";
      const { consumeUpload } = await import("@/lib/selena/upload-quota");
      quota = await consumeUpload(cookie2, upKind, 1, saved.size || approxBytes);
    } catch {
      /* bridge consume best-effort */
    }
  }
  return NextResponse.json({ file: saved, quota }, { status: 201 });
}

// B-FIX-5: unexpected handler throw → coded Arabic 500 (messageAr is what
// the client shows; without it the user only ever sees «فشل الطلب»).
export async function POST(req: NextRequest) {
  try {
    return await postFiles(req);
  } catch (err) {
    console.error("[files-upload] unexpected failure:", (err as Error)?.message ?? err);
    return NextResponse.json(
      {
        error: {
          code: 500,
          message: "تعذّر رفع الملف — جرّب تاني",
          messageAr: "تعذّر رفع الملف — جرّب تاني",
          reason: "upload_failed",
        },
      },
      { status: 500 }
    );
  }
}
