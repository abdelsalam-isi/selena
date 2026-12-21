// ═══════════════════════════════════════════════════════════════════
// upload-quota — جسر سياسة رفع الملفات من الفرونت لمحرك الحصص المركزي
// (UPLOAD-POLICY 2026-10-05 · أمر المالك)
//
// المصدر الوحيد للحقيقة = محرك الحصص في الباك إند (selena_quotas.py عبر
// حمولة /api/abdelsalam/quota).
//
// (QUOTA-LOCKS-REMOVAL 2026-11-10 · أمر المالك) — الرفع بلا حد عددي
// أو يومي لكل الخطط: checkUpload() لا يرفض إلا تجاوز سقف الطلب
// الواحد (200MB)، و uploadOverview() يرجّع ‎-1 = بلا حد لكل الأنواع
// والحجم اليومي (الواجهة تعرض «بلا حد»؛ لا عدّاد مُلغى يُقرأ بعد اليوم).
// الباقي الوحيد كحدّ للاستخدام هو ميزانية التوكنات اليومية.
//
// PLANS-FAIL-CLOSED (يعكس fail-open القديم): أي فشل اتصال = allowed:false
// بعلامة degraded — إشارة للمتصل أن يحجب برسالة صريحة وبلا سماح بلا عدّاد.
// (QUOTA-LOCKS-REMOVAL 2026-11-10): العدّاد المحلي للحجم اليومي أُلغي مع
// الحصص نفسها — لا مرجع محلي بعد اليوم؛ عند degraded يكتفي مسار الملفات
// بالفحص المحلي الوحيد الباقي: سقف الطلب الواحد (200MB).
// ═══════════════════════════════════════════════════════════════════

export interface UploadQuota {
  allowed: boolean;
  kind?: string;
  used?: number;
  limit?: number;
  remaining?: number;
  daily_used_mb?: number;
  daily_total_mb?: number;
  daily_remaining_mb?: number;
  max_request_mb?: number;
  ttl_hours?: number;
  reason?: string;
  message?: string;
  degraded?: boolean;
  [k: string]: unknown;
}

// بوابة Hermes اللي فيها محرك الحصص (نفس العنوان المستخدم في auth.ts).
const QUOTA_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

async function callQuota(
  path: string,
  cookie: string,
  payload?: unknown
): Promise<UploadQuota | null> {
  try {
    const res = await fetch(`${QUOTA_BASE()}${path}`, {
      method: payload ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      // سقف زمني — أي تأخير = fail-open فورًا
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    const j = (await res.json().catch(() => null)) as UploadQuota | null;
    return j;
  } catch {
    return null;
  }
}

/** فحص بلا استهلاك — يُنادى قبل حفظ البايتات. */
export async function checkUpload(
  cookie: string,
  kind: "file" | "image" | "video",
  n = 1,
  bytes = 0
): Promise<UploadQuota> {
  const j = await callQuota("/api/abdelsalam/quota/upload/check", cookie, { kind, n, bytes });
  if (j && typeof j.allowed === "boolean") return j;
  return { allowed: false, degraded: true, kind };
}

/** استهلاك ذري — يُنادى **بعد** نجاح الحفظ بالكامل فقط. */
export async function consumeUpload(
  cookie: string,
  kind: "file" | "image" | "video",
  n = 1,
  bytes = 0
): Promise<UploadQuota> {
  const j = await callQuota("/api/abdelsalam/quota/upload/consume", cookie, { kind, n, bytes });
  if (j && typeof j.allowed === "boolean") return j;
  return { allowed: false, degraded: true, kind };
}

/** ملخص سياسة الرفع للمستخدم (للعارض في الواجهة). */
export async function uploadOverview(cookie: string): Promise<UploadQuota | null> {
  return callQuota("/api/abdelsalam/quota/upload", cookie);
}
