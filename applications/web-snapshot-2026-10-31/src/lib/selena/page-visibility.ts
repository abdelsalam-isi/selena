// ═══════════════════════════════════════════════════════════════════
// B5-PATCH (٥-٩) — نظام «إظهار الصفحات للمستخدمين» (Super Admin)
//
// سجل مركزي واحد لرؤية صفحات المنصة: صفحة «مخفية» = مش ظاهرة
// للمستخدمين العاديين (تنقل + كتالوج RPC + بوابة platform.call)
// ولسه متاحة للسوبر أدمن (إدارة/اختبار). «ظاهرة» = الوصول الطبيعي.
//
// التخزين: جدول Setting الموجود (مفتاح pages.visibility) — بقاء عبر
// إعادة التشغيل والنشر، مفيش localStorage ولا حالة مؤقتة.
//
// ترتيب الفحص (§٩): Authentication → Role/Permission → Page Visibility
// → Route Access — الرؤية مكملة للصلاحيات مش بديل عنها: صفحة أدمن
// «ظاهرة» معناها الظاهرة للأدمن (اللي عنده الدور) — مش للمستخدم العادي.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { PLATFORM_PAGES } from "./platform-pages";

const SETTING_KEY = "pages.visibility";

/** صفحات الكتالوج المتاحة للإدارة (id صالح) */
const VALID_IDS = new Set(PLATFORM_PAGES.filter((p) => p.kind !== "static").map((p) => p.id));

export function isValidManagedPage(pageId: string): boolean {
  return VALID_IDS.has(pageId);
}

/** الصفحات المخفية حاليًا (من جدول Setting — مصدر الحقيقة الواحد) */
export async function getHiddenPages(): Promise<string[]> {
  try {
    const row = await db.setting.findUnique({ where: { key: SETTING_KEY } });
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value) as { hidden?: unknown };
    const arr = Array.isArray(parsed?.hidden) ? parsed.hidden : [];
    return arr.filter((x): x is string => typeof x === "string" && VALID_IDS.has(x));
  } catch {
    return [];
  }
}

/** تحديث حالة صفحة واحدة — بيرجع القائمة الجديدة (النداء أدمن-فقط من الراوت) */
export async function setPageHidden(pageId: string, hidden: boolean): Promise<string[]> {
  if (!VALID_IDS.has(pageId)) {
    throw new Error("صفحة مش موجودة في سجل المنصة");
  }
  const current = await getHiddenPages();
  const next = hidden
    ? Array.from(new Set([...current, pageId]))
    : current.filter((x) => x !== pageId);
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: JSON.stringify({ hidden: next }) },
    create: { key: SETTING_KEY, value: JSON.stringify({ hidden: next }) },
  });
  return next;
}

/** استبدال القائمة كاملة (حفظ جماعي من واجهة الأدمن) */
export async function setHiddenPages(hidden: string[]): Promise<string[]> {
  const next = Array.from(
    new Set(hidden.filter((x) => typeof x === "string" && VALID_IDS.has(x)))
  );
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: JSON.stringify({ hidden: next }) },
    create: { key: SETTING_KEY, value: JSON.stringify({ hidden: next }) },
  });
  return next;
}

/** حكم الرؤية: السوبر أدمن شايف كل حاجة دايمًا (إدارة/اختبار) */
export function isPageVisibleTo(pageId: string, hidden: string[], role: string | null | undefined): boolean {
  if (role === "superadmin") return true;
  return !hidden.includes(pageId);
}

/** مسارات الباك-إند لصفحة معينة (لفرض الرؤية على بوابة platform.call) */
export function pageBackendPaths(pageId: string): { service: string; path: string }[] {
  return PLATFORM_PAGES
    .filter((p) => p.id === pageId && p.backend)
    .map((p) => ({ service: p.backend!.service, path: p.backend!.path }));
}
