// ═══════════════════════════════════════════════════════════════════
// كتالوج هيرمس الحقيقي (T5) — الجسر لمصدر الحقيقة الواحد:
// GET /api/model/options على داشبورد هيرمس (كل الموديلات + المزودين
// + الأسعار + القدرات). نفس الذاكرة المشتركة (TTL ٣٠ دقيقة، stale على
// فشل الجلب) بتخدم: مسار /selena/api/models (العرض) + جسر الوكيل
// (resolveProviderForModel) + التحقق من توفر الموديل للمستخدم في
// chat/route.ts — مفيش أي كتالوج مزوّر: لو البوابة مش متاحة بنرجّع
// null صادقين والطبقة اللي فوق بتحط hermesCatalog:false.
// ═══════════════════════════════════════════════════════════════════

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const CATALOG_TTL_MS = 30 * 60 * 1000; // ٣٠ دقيقة
const CATALOG_MAX_COOKIES = 16; // ذاكرة مقيدة (كوكي لكل هوية)

export interface HermesCatalogModel {
  id: string;
  provider: string; // slug المزوّد
  reasoning: boolean;
  fast: boolean;
  free: boolean; // pricing?.[id]?.free === true (بلا بيانات أسعار = false)
  priced: { input: string; output: string } | null;
  featured: boolean;
}

export interface HermesCatalogProvider {
  slug: string;
  name: string;
  authenticated: boolean;
  isCurrent: boolean;
  count: number;
  models: HermesCatalogModel[];
}

export interface HermesCatalog {
  fetchedAt: string; // ISO
  totalModels: number;
  providers: HermesCatalogProvider[];
  current: { model: string | null; provider: string | null };
}

// ─── توفر الموديل للمستخدم (overlay) ─────────────────────────────
export type CatalogUnavailableReason = "provider_unauthenticated" | "plan";

export interface AvailabilityUser {
  role: string;
  paying: boolean;
  plan: string;
}

export interface CatalogModelAvailability extends HermesCatalogModel {
  available: boolean;
  reason?: CatalogUnavailableReason;
}

export interface CatalogProviderAvailability extends Omit<HermesCatalogProvider, "models"> {
  models: CatalogModelAvailability[];
}

/** لماذا الموديل ده مقفول للمستخدم ده؟ (null = متاح) */
function unavailableReason(
  user: AvailabilityUser,
  provider: HermesCatalogProvider,
  model: HermesCatalogModel
): CatalogUnavailableReason | null {
  // مزوّد غير موثّق على هيرمس → موديلاته كلها مقفولة (الكل بنفس القاعدة)
  if (!provider.authenticated) return "provider_unauthenticated";
  // الأدمن/السوبر أدمن والدافعين: أي موديل من مزوّد موثّق
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  if (isAdmin || user.paying) return null;
  // المجاني: المجاني بس — وبدون بيانات أسعار بيتقفل (صادقين، بس شايفه)
  return model.free ? null : "plan";
}

/** الكتالوج + توفّر كل موديل لمستخدم معيّن (نفس المنطق في route و chat) */
export function applyAvailability(
  catalog: HermesCatalog,
  user: AvailabilityUser
): CatalogProviderAvailability[] {
  return catalog.providers.map((p) => ({
    ...p,
    models: p.models.map((m) => {
      const reason = unavailableReason(user, p, m);
      return reason ? { ...m, available: false, reason } : { ...m, available: true };
    }),
  }));
}

/** هل {model, provider} مدخل متاح فعلًا للمستخدم؟ (null = مش في الكتالوج).
 *  لو مفيش مزوّد صريح بنفضّل أول مزوّد بيخلي الموديل متاحًا للمستخدم،
 *  وإلا أول ظهور للمعرّف (بسبب القفل — دليل للفولباك). */
export function findAvailableCatalogModel(
  catalog: HermesCatalog,
  user: AvailabilityUser,
  modelId: string,
  providerSlug?: string | null
): CatalogModelAvailability | null {
  let firstMatch: CatalogModelAvailability | null = null;
  for (const p of catalog.providers) {
    if (providerSlug && p.slug !== providerSlug) continue;
    const m = p.models.find((x) => x.id === modelId);
    if (!m) continue;
    const reason = unavailableReason(user, p, m);
    const entry: CatalogModelAvailability = reason
      ? { ...m, available: false, reason }
      : { ...m, available: true };
    if (entry.available) return entry;
    if (!firstMatch) firstMatch = entry;
  }
  return firstMatch;
}

/** المزوّد اللي المفروض يشغّل الموديل ده — بتفضيل مزوّد هيرمس الحالي */
export function resolveProviderForModel(
  modelId: string,
  catalog: HermesCatalog | null
): string | null {
  if (!catalog) return null;
  // 1) المزوّد الحالي لو الموديل عنده (المسار الشائع)
  const cur = catalog.current.provider;
  if (cur) {
    const p = catalog.providers.find((x) => x.slug === cur);
    if (p?.models.some((m) => m.id === modelId)) return cur;
  }
  // 2) أول مزوّد فيه الموديل بمعرّفه الصريح
  for (const p of catalog.providers) {
    if (p.models.some((m) => m.id === modelId)) return p.slug;
  }
  return null;
}

/** slug مزوّد صالح من الكتالوج؟ (للتحقق من modelProvider الوارد) */
export function isCatalogProviderSlug(
  slug: string,
  catalog: HermesCatalog | null
): boolean {
  if (!catalog) return false;
  return catalog.providers.some((p) => p.slug === slug);
}

// ─── الكاش المشترك (لكل كوكي صف واحد — TTL ٣٠ دقيقة) ─────────────
interface CacheEntry {
  catalog: HermesCatalog;
  fetchedAtMs: number;
}
const cache = new Map<string, CacheEntry>();

function cacheKey(cookie: string): string {
  // الكوكيز بتتغير ببطء — المفتاح الكامل كفاية وحصر الذاكرة بالطرد الأقدم
  return cookie ? cookie.slice(-256) : "__anon__";
}

function parseCatalog(raw: unknown, fetchedAtMs: number): HermesCatalog | null {
  const d = (raw ?? {}) as Record<string, unknown>;
  const rawProviders = Array.isArray(d.providers) ? d.providers : [];
  const providers: HermesCatalogProvider[] = [];
  let totalModels = 0;
  for (const rp of rawProviders) {
    const p = (rp ?? {}) as Record<string, unknown>;
    const slug = String(p.slug ?? "").trim();
    if (!slug) continue;
    const ids = Array.isArray(p.models) ? p.models.map((m) => String(m)) : [];
    const caps = (p.capabilities ?? {}) as Record<string, Record<string, unknown>>;
    const pricing = (p.pricing ?? {}) as Record<string, Record<string, unknown>>;
    const featured = new Set(
      Array.isArray(p.featured_models) ? p.featured_models.map((m) => String(m)) : []
    );
    const models: HermesCatalogModel[] = ids.filter(Boolean).map((id) => {
      const cap = caps[id] ?? {};
      const price = pricing[id];
      return {
        id,
        provider: slug,
        reasoning: Boolean(cap.reasoning),
        fast: Boolean(cap.fast),
        // هيرمس بيبعت free:true بس لما بيانات الأسعار تقول كده
        free: price != null && price.free === true,
        priced:
          price != null
            ? { input: String(price.input ?? "—"), output: String(price.output ?? "—") }
            : null,
        featured: featured.has(id),
      };
    });
    totalModels += models.length;
    providers.push({
      slug,
      name: String(p.name ?? slug),
      authenticated: p.authenticated === true,
      isCurrent: p.is_current === true,
      count: models.length,
      models,
    });
  }
  if (!providers.length) return null; // payload فاضي/غير مفهوم → مش كتالوج
  return {
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    totalModels,
    providers,
    current: {
      model: typeof d.model === "string" && d.model ? d.model : null,
      provider: typeof d.provider === "string" && d.provider ? d.provider : null,
    },
  };
}

/** الكتالوج الحقيقي من هيرمس — كاش ٣٠ دقيقة · stale على فشل الجلب ·
 *  null لو مفيش أي نسخة (البوابة مش متاحة خالص) — المستدعي بيتصرف
 *  بصدق (hermesCatalog:false). */
export async function getHermesCatalog(cookie: string): Promise<HermesCatalog | null> {
  const key = cacheKey(cookie);
  const entry = cache.get(key);
  const fresh = entry && Date.now() - entry.fetchedAtMs < CATALOG_TTL_MS;
  if (entry && fresh) return entry.catalog;
  try {
    const res = await fetch(`${DASH_BASE()}/api/model/options`, {
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`model/options رجعت ${res.status}`);
    const raw = await res.json();
    const parsed = parseCatalog(raw, Date.now());
    if (!parsed) throw new Error("model/options payload فاضي");
    cache.set(key, { catalog: parsed, fetchedAtMs: Date.now() });
    // حصر الذاكرة: طرد أقدم صف (Map بتحافظ على ترتيب الإدخال)
    if (cache.size > CATALOG_MAX_COOKIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined && oldest !== key) cache.delete(oldest);
    }
    return parsed;
  } catch {
    // فشل الجلب → النسخة القديمة أحسن من لا شيء (لو موجودة)
    if (entry) return entry.catalog;
    return null;
  }
}
