import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { fetchCatalog, fetchNvidiaModels, getCustomModels } from "@/lib/selena/openrouter";
import { effectiveHermesCookie } from "@/lib/selena/hermes-agent";
import { applyAvailability, getHermesCatalog, type HermesCatalog } from "@/lib/selena/hermes-catalog";

export const dynamic = "force-dynamic";

// GET — التشكيلة الأساسية (كما هي — توافق خلفي كامل) + كتالوج هيرمس
// الحقيقي (T5): كل موديلات البوابة مع توفّر كل موديل للمستخدم الحالي.
// لو البوابة مش متاحة → hermesCatalog:false صادقين (التشكيلة القديمة
// بتشتغل زي ما هي — مفيش كتالوج مزوّر).

/** PARITY-B4-FIX (20261002 · شكوى المالك «كتالوج موديلات openrouter 33 بس
 *  ودا غير منطقي و موديلات nvidia بردو»): دمج الكتالوجات الكاملة في صفّي
 *  openrouter (الكتالوج الحي الكامل ~460 بدل الـcurated المُقلَّم بعد حذف
 *  التداخلات) و nvidia (القايمة الحية ~81 بدل 66) — للسوبر أدمن بس (هو
 *  اللي بيزمّن التشكيلة؛ باقي المستخدمين بيشوفوا نفس الكتالوج المُنتقى
 *  بلا ضوضاء مقفولة). بترجع نسخة جديدة منسوخة بالكامل — الكاتالوج كائن
 *  كاش مشترك مع جسر الوكيل (getHermesCatalog) فممنوع نلوّثه. الفشل هادئ:
 *  الأصل بيرجع زي ما هو. */
function mergeFullAggregatorCatalogs(
  source: HermesCatalog,
  orModels: Awaited<ReturnType<typeof fetchCatalog>>,
  nvModels: string[]
): HermesCatalog {
  const merged: HermesCatalog = {
    ...source,
    current: { ...source.current },
    providers: source.providers.map((p) => ({ ...p, models: p.models.map((m) => ({ ...m })) })),
  };
  const or = merged.providers.find((p) => p.slug === "openrouter");
  if (or && orModels.length) {
    const have = new Set(or.models.map((m) => m.id));
    for (const m of orModels) {
      if (have.has(m.id)) continue;
      have.add(m.id);
      or.models.push({
        id: m.id,
        provider: "openrouter",
        reasoning: false,
        fast: false,
        free: m.free,
        priced: { input: m.inputCost, output: m.outputCost },
        featured: false,
      });
    }
    or.models.sort((a, b) => a.id.localeCompare(b.id));
    or.count = or.models.length;
  }
  const nv = merged.providers.find((p) => p.slug === "nvidia");
  if (nv && nvModels.length) {
    const have = new Set(nv.models.map((m) => m.id));
    for (const id of nvModels) {
      if (have.has(id)) continue;
      have.add(id);
      nv.models.push({
        id,
        provider: "nvidia",
        reasoning: false,
        fast: false,
        free: false,
        priced: null,
        featured: false,
      });
    }
    nv.models.sort((a, b) => a.id.localeCompare(b.id));
    nv.count = nv.models.length;
  }
  merged.totalModels = merged.providers.reduce((s, p) => s + p.models.length, 0);
  return merged;
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  // TRACK-1-FIX: كتالوج الموديلات بأسمائه للسوبر أدمن بس — أي مستخدم
  // آخر (بمن فيهم الأدمن العادي) يأخذ 403. لا سطح مستخدم يحتاج هذا
  // الـendpoint: المتصل الوحيد من الواجهة هو صفحة «حالة المزودين»
  // (adminPage) — و`selenaApi.models()` في العميل يبتلع أي خطأ ويرجع
  // تشكيلة فارغة، فالإقلاع (`store.ts` boot) و`refreshRoster` و
  // `refreshUser` لا تنكسر؛ التشكيلة ترجع للثابت المحلي
  // `staticRoster`. مسارا `/api/v1/models` و
  // `/selena/api/developer/models` لا يناديان هذا الـendpoint عبر
  // HTTP أصلًا (يستوردان نفس المكتبات مباشرةً) فلا يتأثران.
  if (user.role !== "superadmin") {
    return NextResponse.json(
      { error: { code: 403, message: "كتالوج الموديلات للسوبر أدمن بس" } },
      { status: 403 }
    );
  }
  // أمر المالك V25: الموديلات المخصوصة (والتشكيلة المفتوحة) للسوبر
  // أدمن بس — باقي الناس شايفين نفس القايمة بس من غير أي اختيار.
  const isAdmin = user.role === "superadmin";
  const roster = MODEL_ROSTER.map((m) => ({
    ...m,
    unlocked: !m.paidOnly || user.paying,
  }));
  if (isAdmin) {
    const custom = await getCustomModels().catch(() => []);
    for (const c of custom) {
      if (!roster.some((m) => m.id === c.id)) roster.push({ ...c, unlocked: true });
    }
  }

  // T5 — كتالوج هيرمس الحقيقي بنفس كوكي الجلسة (كاش ٣٠ دقيقة مشترك
  // مع جسر الوكيل — نفس المصدر) + توفّر كل موديل حسب باقة/دور المستخدم.
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));
  let catalog = cookie ? await getHermesCatalog(cookie) : null;

  // PARITY-B4-FIX (20261002): للسوبر أدمن — دمج الكتالوجات الكاملة
  // (OpenRouter الحي + NVIDIA الحية) في نسخة منسوخة قبل طبقة التوفّر.
  if (catalog && isAdmin) {
    const [orModels, nvModels] = await Promise.all([
      fetchCatalog().catch(() => []),
      fetchNvidiaModels().catch(() => []),
    ]);
    if (orModels.length || nvModels.length) {
      catalog = mergeFullAggregatorCatalogs(catalog, orModels, nvModels);
    }
  }

  const payload: Record<string, unknown> = {
    roster,
    paying: user.paying,
    plan: user.plan,
  };
  if (catalog) {
    payload.hermesCatalog = true;
    payload.fetchedAt = catalog.fetchedAt;
    payload.totalModels = catalog.totalModels;
    // NO-FREE-MODELS (أمر المالك 2026-10-07): ممنوع أي موديل مجاني يظهر في
    // أي حتة للمستخدم — بنشيل أي موديل معلَّم free أو منتهي بـ:free من
    // الكتالوج المعروض بالكامل.
    const _av: any = applyAvailability(catalog, {
      role: user.role,
      paying: user.paying,
      plan: user.plan,
    });
    const _provs = (Array.isArray(_av) ? _av : (_av?.providers || [])).map((pr: any) => {
      const ms = (pr.models || []).filter((m: any) => !/:free$/i.test(String(m.id || "")) && !m.free);
      return { ...pr, models: ms, count: ms.length };
    });
    payload.providers = _provs;
    payload.totalModels = _provs.reduce((t: number, pr: any) => t + (pr.models?.length || 0), 0);
    payload.current = catalog.current;
  } else {
    payload.hermesCatalog = false;
  }

  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
