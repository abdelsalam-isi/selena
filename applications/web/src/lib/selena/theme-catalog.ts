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

// DEFAULT-LIGHT (owner order 2026-11-08) — key separation:
// the accent id used to share the `selena-theme` key with the light/dark mode,
// and every AppShell mount overwrote a stored "dark"/"light" with an accent id
// ("gold"). Mode now owns `selena-theme` ("dark" | "light") and the accent id
// owns `selena-accent`; the two can no longer clobber each other.
export const MODE_KEY = 'selena-theme';
export const ACCENT_KEY = 'selena-accent';

/**
 * One-time migration for keys written before the separation: if
 * `selena-theme` holds an accent id (e.g. "gold"), move it to
 * `selena-accent` and clear the mode key so the mode falls back to the
 * default (light). A literal "dark"/"light" is a real mode choice and is
 * left exactly as it is. Idempotent; safe to call on every boot.
 */
export function migrateLegacyAccentKey(): void {
  try {
    if (typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(MODE_KEY);
    if (raw && sanitizeThemeId(raw)) {
      window.localStorage.setItem(ACCENT_KEY, raw);
      window.localStorage.removeItem(MODE_KEY);
    }
  } catch {
    /* ignore */
  }
}

/** The stored accent id: the new key, or a legacy id migrated on the fly. */
export function readStoredAccentId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const direct = window.localStorage.getItem(ACCENT_KEY);
    if (sanitizeThemeId(direct)) return direct;
    migrateLegacyAccentKey();
    const moved = window.localStorage.getItem(ACCENT_KEY);
    return sanitizeThemeId(moved);
  } catch {
    return null;
  }
}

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
    window.localStorage.setItem(ACCENT_KEY, safe);
  } catch {
    /* ignore */
  }
}
