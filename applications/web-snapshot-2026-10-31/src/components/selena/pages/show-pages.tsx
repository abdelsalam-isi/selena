// ═══════════════════════════════════════════════════════════════════
// B5-PATCH (٥) — صفحة «إظهار الصفحات للمستخدمين» (سوبر أدمن)
//
// لكل صفحة مسجلة في سجل المنصة: حالتين واضحتين:
//   ظاهرة  → متاحة للمستخدمين حسب قواعد الوصول الطبيعية (الدور/الباقة)
//   مخفية  → مش ظاهرة للمستخدمين العاديين في التنقل ولا الراوت — ولسه
//            متاحة للسوبر أدمن (إدارة/اختبار). المخفية ≠ محذوفة.
//
// المصدر الواحد: جدول Setting (pages.visibility) عبر
// GET/PUT /selena/api/pages-visibility — بقا عبر إعادة التشغيل والنشر.
// ترتيب الفحص (§٩): Authentication → Role → Page Visibility → Route.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { PageFrame, SectionCard, PageSkeleton, ErrorBanner, StatCard } from "./page-kit";
import { cn } from "@/lib/utils";
import { ALL_PAGES } from "./page-registry";

interface RowState {
  saving: boolean;
}

export default function ShowPagesView() {
  const user = useSelena((s) => s.user);
  const hiddenPages = useSelena((s) => s.hiddenPages);
  const refreshPageVisibility = useSelena((s) => s.refreshPageVisibility);
  const setPageHidden = useSelena((s) => s.setPageHidden);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Record<string, RowState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await refreshPageVisibility();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر جلب حالة الرؤية");
    } finally {
      setLoading(false);
    }
  }, [refreshPageVisibility]);

  useEffect(() => {
    void load();
  }, [load]);

  const isSuperAdmin = user?.role === "superadmin";

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return ALL_PAGES;
    return ALL_PAGES.filter(
      (p) => p.labelAr.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle)
    );
  }, [q]);

  const stats = useMemo(() => {
    const total = ALL_PAGES.length;
    const hidden = ALL_PAGES.filter((p) => hiddenPages.includes(p.id)).length;
    return { total, hidden, visible: total - hidden };
  }, [hiddenPages]);

  const toggle = async (pageId: string, labelAr: string, nextHidden: boolean) => {
    setRows((r) => ({ ...r, [pageId]: { saving: true } }));
    try {
      await setPageHidden(pageId, nextHidden);
      toast({
        title: nextHidden ? `«${labelAr}» بقت مخفية 🔒` : `«${labelAr}» بقت ظاهرة 👁`,
        description: nextHidden
          ? "المستخدمين العاديين مش هيشوفوها — السوبر أدمن لسه شايفها"
          : "بقت متاحة للمستخدمين حسب قواعد الوصول العادية",
      });
    } catch (e) {
      toast({
        title: "التحديث فشل",
        description: e instanceof Error ? e.message : "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setRows((r) => ({ ...r, [pageId]: { saving: false } }));
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-sl-bg">
        <PageFrame title="إظهار الصفحات للمستخدمين" icon="👁" subtitle="التحكم للسوبر أدمن بس">
          <SectionCard title="وصول مرفوض" desc="الصفحة دي للسوبر أدمن — دورك الحالي ما بيسمحش بالتحكم في رؤية الصفحات.">
            <p className="text-sm text-sl-dim">لو ده غلط، كلم مالك المنصة يرقّي حسابك.</p>
          </SectionCard>
        </PageFrame>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      <PageFrame
        title="إظهار الصفحات للمستخدمين"
        icon="👁"
        subtitle="السوبر أدمن بيحدد أي صفحات المنصة ظاهرة للمستخدمين — المخفية بتفضل متاحة ليه بس"
        actions={
          <button
            type="button"
            onClick={() => void load()}
            aria-label="تحديث الحالة"
            className="flex h-10 items-center gap-2 rounded-xl border border-sl-line px-3 text-sm font-bold text-sl-dim transition-colors hover:bg-white/5 hover:text-sl-ink"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            تحديث
          </button>
        }
      >
        {loading ? (
          <PageSkeleton rows={6} />
        ) : error ? (
          <ErrorBanner error={error} onRetry={() => void load()} />
        ) : (
          <div className="flex flex-col gap-4">
            {/* عدادات صادقة */}
            <div className="grid grid-cols-3 gap-3">
              <StatCard label="كل الصفحات" value={stats.total} hint="سجل المنصة" />
              <StatCard label="ظاهرة للمستخدمين" value={stats.visible} tone="good" />
              <StatCard label="مخفية (سوبر أدمن بس)" value={stats.hidden} tone="warn" />
            </div>

            <SectionCard
              title="قاعدة النظام (§٩)"
              desc="Authentication → Role/Permission → Page Visibility → Route Access — الرؤية طبقة فوق الصلاحيات مش بديل: صفحة «ظاهرة» معناها ظاهرة للي عنده دورها الأساسي."
            >
              <div className="flex flex-col gap-1.5 text-[13px] leading-6 text-sl-dim">
                <p>• <strong className="text-sl-ink">ظاهرة</strong> — بتظهر للمستخدمين حسب الوصول الطبيعي (صفحات الأدمن للأدمن، صفحات المستخدمين للكل).</p>
                <p>• <strong className="text-sl-ink">مخفية</strong> — بتختفي من تنقل المستخدمين العاديين + الراوت بيرفض فتحها ليهم — وبتفضل شغالة قدام السوبر أدمن.</p>
                <p>• الحالة محفوظة في الداتابيز (جدول Setting) — بتفضل بعد إعادة التشغيل والنشر.</p>
              </div>
            </SectionCard>

            {/* بحث */}
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ابحث باسم الصفحة أو المعرف…"
                aria-label="بحث في الصفحات"
                className="h-11 w-full rounded-xl border border-sl-line bg-sl-surface2 ps-9 pe-3 text-sm text-sl-ink placeholder:text-sl-dim focus:border-violet-400/50 focus:outline-none"
              />
            </div>

            {/* قائمة الصفحات */}
            <div className="slim-scroll max-h-[52vh] overflow-y-auto pr-1">
              <div className="flex flex-col gap-1.5">
                {filtered.map((p) => {
                  const hidden = hiddenPages.includes(p.id);
                  const saving = rows[p.id]?.saving;
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors",
                        hidden
                          ? "border-amber-400/30 bg-amber-400/5"
                          : "border-sl-line bg-sl-surface/60 hover:border-violet-400/30"
                      )}
                    >
                      <span aria-hidden="true" className="w-7 text-center text-lg">{p.icon}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-sl-ink">
                          {p.labelAr}
                          <span className="ms-2 rounded-full bg-white/5 px-1.5 py-0.5 text-[9px] font-bold text-sl-dim">
                            {p.group === "admin" ? "إدارة" : "مستخدمين"}
                          </span>
                        </p>
                        <p dir="ltr" className="truncate text-[11px] text-sl-dim">{p.id}</p>
                      </div>
                      {/* الحالة + التبديل */}
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold",
                          hidden ? "bg-amber-400/15 text-amber-300" : "bg-emerald-400/15 text-emerald-300"
                        )}
                      >
                        {hidden ? "🔒 مخفية" : "👁 ظاهرة"}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggle(p.id, p.labelAr, !hidden)}
                        disabled={saving}
                        aria-label={hidden ? `إظهار ${p.labelAr}` : `إخفاء ${p.labelAr}`}
                        title={hidden ? "اظهرها للمستخدمين" : "خفيها عن المستخدمين (تبقى ليك انت بس)"}
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-40",
                          hidden
                            ? "border-amber-400/40 text-amber-300 hover:bg-amber-400/15"
                            : "border-sl-line text-sl-dim hover:border-violet-400/40 hover:text-violet-300"
                        )}
                      >
                        {saving ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : hidden ? (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  );
                })}
                {filtered.length === 0 ? (
                  <p className="py-8 text-center text-sm text-sl-dim">مفيش صفحات مطابقة للبحث</p>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </PageFrame>
    </div>
  );
}
