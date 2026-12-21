import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { fileCapMb, videoAllowed, uploadCapFor, dailyAllow, planDenied, checkAttachments, attachTooSoon } from "@/lib/selena/plan-limits";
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
//   1) سقف الطلب الواحد (إجمالي المرفقات) من محرك الحصص المركزي
//   2) الحد اليومي (بايتات) + حد النوع (ملف/صورة/فيديو)
//   3) الاستهلاك **بعد نجاح الحفظ 100%** فقط (الفشل لا يستهلك العدّاد)
export async function POST(req: NextRequest) {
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
  const conversationId =
    typeof body.conversationId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(body.conversationId)
      ? body.conversationId
      : undefined;
  // حجم البايتات الحقيقي (base64 ≈ 4/3 من الأصلي)
  const approxBytes = Math.floor((dataBase64.length * 3) / 4);
  // تصنيف نوع المرفق من الميم (لحد الأنواع اليومي)
  const mimeLc = String(body.mime || "").toLowerCase();
  const upKind: "image" | "video" | "file" = mimeLc.startsWith("image/")
    ? "image"
    : mimeLc.startsWith("video/")
      ? "video"
      : "file";
  // ── بوابة سياسة الرفع المركزي (المصدر الوحيد: selena_quotas) ──
  // أي فشل في محرك الحصص = fail-open (مش عرض على المستخدم يقف بسبب عداد).
  let quota: Record<string, unknown> | null = null;
  try {
    const cookie = req.headers.get("cookie") ?? "";
    const { checkUpload } = await import("@/lib/selena/upload-quota");
    const pre = await checkUpload(cookie, upKind, 1, approxBytes);
    if (!pre.allowed) {
      return NextResponse.json(
        { error: { code: 429, message: pre.message || "تجاوزت حد رفع الملفات" }, quota: pre },
        { status: 429 }
      );
    }
    quota = pre;
  } catch {
    quota = null; // fail-open
  }
  // PLAN-LIMITS (أمر المالك 2026-10-07): حدود الباقة على المرفقات.
  if (upKind === "video" && !videoAllowed(user.plan)) {
    return NextResponse.json(
      { error: { code: 403, message: `باقتك (${user.plan ?? "free"}) مفيش فيها رفع فيديو`, reason: "plan_limit", kind: "video" } },
      { status: 403 }
    );
  }
  const capMb = fileCapMb(user.plan);
  if (capMb !== null && approxBytes > capMb * 1024 * 1024) {
    return NextResponse.json(
      { error: { code: 413, message: `حجم الملف أكبر من حد باقتك (${capMb} ميجا)`, reason: "plan_limit" } },
      { status: 413 }
    );
  }
  const MAX_BYTES = Number(process.env.SELENA_UPLOAD_MAX_BYTES || 200 * 1024 * 1024);
  if (approxBytes > MAX_BYTES) {
    return NextResponse.json(
      { error: { code: 413, message: `الملف أكبر من الحد (${Math.round(MAX_BYTES / (1024 * 1024))}MB)` } },
      { status: 413 }
    );
  }
  // PLAN-ATTACH (أمر المالك 2026-10-07): نافذة المرفقات المنزلقة حسب الباقة
  // (برو مرفق/٩٠ دقيقة · ماكس ٤/٤٥ دقيقة · ألترا ١٠/ساعة).
  {
    const at = checkAttachments(uid, user.plan);
    if (!at.ok) return attachTooSoon(at);
  }
  // PLAN-UPLOAD (أمر المالك 2026-10-07): حد المستندات/الصور اليومي حسب الباقة.
  // 0 في الباقة = بلا حدود (ألترا) ⇒ uploadCapFor بترجّعه null فمفيش فرض.
  {
    const upCap = uploadCapFor(user.plan, upKind === "image" ? "photosPerDay" : "docsPerDay");
    const upGate = dailyAllow(uid, upKind === "image" ? "photos" : "docs", upCap);
    if (!upGate.ok) return planDenied(upKind === "image" ? "رفع الصور" : "رفع المستندات", upCap, user.plan);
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
  try {
    const cookie2 = req.headers.get("cookie") ?? "";
    const { consumeUpload } = await import("@/lib/selena/upload-quota");
    quota = await consumeUpload(cookie2, upKind, 1, saved.size || approxBytes);
  } catch {
    /* fail-open */
  }
  return NextResponse.json({ file: saved, quota }, { status: 201 });
}
