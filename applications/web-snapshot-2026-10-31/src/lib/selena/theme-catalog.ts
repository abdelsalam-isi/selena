// ═══════════════════════════════════════════════════════════════════
// كتالوج الثيمات (FIX-B2) — بيانات صافية بلا أي استيراد سيرفر،
// بتتشترك بين صفحة الثيمات (client) ومسار الإعدادات (server) عشان
// الـallowlist يفضل مطابق للباليتات المعروضة حرفيًا.
// ═══════════════════════════════════════════════════════════════════
export interface ThemeDef {
  id: string;
  nameAr: string;
  descAr: string;
  colors: [string, string, string];
}

export const THEME_CATALOG: ThemeDef[] = [
  // v25 (هوية 2026-10-20): الثيمات كلها من عائلة هوية سيلينا — ذهبيات
  // على أوبسيديان. الثيمات القديمة (aurora/violet/cyan/emerald/rose)
  // اتقاعدت؛ أي id قديم مخزّن عند مستخدم بيتطعّف للـgold الافتراضي.
  { id: "gold", nameAr: "الذهبي الرسمي", descAr: "هوية سيلينا — ذهبي فاتح لعميق على أوبسيديان", colors: ["#F4DE8A", "#A97820", "#10100F"] },
  { id: "gold-deep", nameAr: "ذهبي عميق", descAr: "صبغة معدنية دافئة — تركيز أعلى بالليل", colors: ["#DDB33F", "#7A5518", "#10100F"] },
  { id: "champagne", nameAr: "شامبين", descAr: "ذهبي شامبين فاتح — ناعم ومشرق", colors: ["#FBF3CE", "#DDB33F", "#10100F"] },
  { id: "bronze", nameAr: "برونزي", descAr: "برونز غامق — فخامة هادية", colors: ["#C69427", "#5C3F0E", "#10100F"] },
  { id: "ivory-mono", nameAr: "عاجي أحادي", descAr: "عاجي دافئ بلا تشبع — الحد الأدنى", colors: ["#F7F5EF", "#CFC9B4", "#10100F"] },
];

/** الـallowlist الكامل — القيمة الوحيدة المسموح تخزينها في UserSettings.theme */
export const THEME_IDS: string[] = THEME_CATALOG.map((t) => t.id);

export const DEFAULT_THEME_ID = "gold";

/** تحقق + تطبيع: id من الكتالوج بس (حد أقصى 40 حرف) */
export function sanitizeThemeId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, 40);
  return THEME_IDS.includes(s) ? s : null;
}

/** تطبيق الثيم فعليًا على الواجهة (data-theme على <html> + كاش محلي). */
export function applyThemeToDom(id: string): void {
  try {
    if (typeof document === 'undefined') return;
    const safe = sanitizeThemeId(id) ?? DEFAULT_THEME_ID;
    document.documentElement.dataset.theme = safe;
    window.localStorage.setItem('selena-theme', safe);
  } catch {
    /* ignore */
  }
}
