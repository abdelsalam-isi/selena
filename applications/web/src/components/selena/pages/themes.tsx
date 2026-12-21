// ═══════════════════════════════════════════════════════════════════
// صفحة الثيمات (🎨) — FIX-B2: ثيم per-user حقيقي. الاختيار بيتحفظ في
// إعدادات المستخدم (PATCH /selena/api/settings {theme}) والصفحة بتقرأ
// اختيارها المحفوظ من GET /selena/api/settings — كل مستخدم ثيمه مستقل.
// زر «تطبيق» ما بيظهر نجاح إلا بعد 2xx فعلي بالقيمة المحفوظة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Sparkles, RefreshCw } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame,
  StatCard,
  SectionCard,
  DataRow,
  StatusBadge,
  PageSkeleton,
  ErrorBanner,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { THEME_CATALOG, DEFAULT_THEME_ID, applyThemeToDom } from "@/lib/selena/theme-catalog";
import { cn } from "@/lib/utils";

interface ThemeDef {
  id: string;
  nameAr: string;
  descAr: string;
  colors: [string, string, string];
}

const CATALOG: ThemeDef[] = THEME_CATALOG;

export default function ThemesPage() {
  const [current, setCurrent] = useState<string>(DEFAULT_THEME_ID);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  // القراءة من إعدادات المستخدم المحفوظة فعليًا (GET /selena/api/settings)
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { settings } = await selenaApi.settings();
      const saved = settings.theme && CATALOG.some((t) => t.id === settings.theme)
        ? settings.theme
        : DEFAULT_THEME_ID;
      setCurrent(saved);
    } catch (err) {
      setError((err as Error).message ?? "تعذر قراءة إعداداتك — جرّب تاني");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const currentDef = CATALOG.find((t) => t.id === current) ?? null;

  // التطبيق الحقيقي: PATCH /selena/api/settings {theme} — نجاح = 2xx
  // بالقيمة المحفوظة فقط، أي فشل بيتعرض بصدق من غير توست نجاح.
  const apply = async (t: ThemeDef) => {
    if (saving) return;
    setSaving(t.id);
    setError(null);
    try {
      const res = (await selenaApi.saveSettings({ theme: t.id })) as {
        settings?: { theme?: string | null };
      };
      const saved = res?.settings?.theme;
      if (saved !== t.id) {
        // السيرفر رجّع قيمة مختلفة — نعرض الواقع مش اللي طلبناه
        setError(`السيرفر محفظ ثيم مختلف («${saved ?? "—"}») — حدّث الصفحة وشوف الحالة الفعلية`);
        setCurrent(saved && CATALOG.some((x) => x.id === saved) ? saved : DEFAULT_THEME_ID);
        toast({ title: "الثيم اتفحص بعد الحفظ", description: "القيمة المرجعة مش المطابقة — اعرض الحالة الحقيقية", variant: "destructive" });
        return;
      }
      applyThemeToDom(t.id);
      setCurrent(t.id);
      toast({
        title: `ثيم ${t.nameAr} اتحفظ لحسابك ✨`,
        description: "اتبعت للسيرفر واتحفظ في إعداداتك — هيفضل معاك بعد ما تقفل وتفتح",
      });
    } catch (err) {
      const msg = (err as Error).message ?? "تعذر حفظ الثيم";
      setError(`تعذر حفظ الثيم: ${msg}`);
      toast({ title: "الحفظ فشل", description: msg, variant: "destructive" });
    } finally {
      setSaving(null);
    }
  };

  return (
    <PageFrame
      title="الثيمات"
      icon="🎨"
      subtitle="ثيم الواجهة بتاعك أنت — لوحة الألوان المحفوظة في إعدادات حسابك"
      actions={
        <button
          type="button"
          aria-label="تحديث الثيم المحفوظ"
          title="تحديث"
          onClick={() => void load()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
        </button>
      }
    >
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}

      {loading ? (
        <PageSkeleton rows={5} />
      ) : (
        <>
          {/* حالة سريعة */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="ثيمك المحفوظ" value={currentDef?.nameAr ?? "—"} tone="good" hint="من إعداداتك على السيرفر" />
            <StatCard label="الباليتات المتاحة" value={CATALOG.length} hint="كتالوج الثيمات" />
            <StatCard label="الحفظ" value="per-user" hint="PATCH /selena/api/settings" />
            <StatCard label="الافتراضي" value={CATALOG.find((t) => t.id === DEFAULT_THEME_ID)?.nameAr ?? "—"} />
          </div>

          {/* الثيم الحالي */}
          <SectionCard
            title="ثيمك الحالي"
            actions={<StatusBadge status="محفوظ · فعّال" />}
          >
            <div
              aria-label={`معاينة ثيم ${currentDef?.nameAr ?? "الحالي"}`}
              className="mb-4 h-20 rounded-2xl border border-sl-line"
              style={{
                background: currentDef
                  ? `linear-gradient(135deg, ${currentDef.colors[0]}33, ${currentDef.colors[1]}33), ${currentDef.colors[2]}`
                  : undefined,
              }}
            >
              {currentDef ? (
                <div className="flex h-full items-center justify-center gap-2">
                  {currentDef.colors.map((c) => (
                    <span
                      key={c}
                      className="h-8 w-8 rounded-full border border-white/20"
                      style={{ backgroundColor: c }}
                      aria-label={`لون ${c}`}
                    />
                  ))}
                </div>
              ) : (
                <div className="sl-grad-bg flex h-full items-center justify-center text-sm font-extrabold text-white">
                  تدرّج سيلينا
                </div>
              )}
            </div>
            <DataRow label="الثيم" value={currentDef?.nameAr ?? "—"} />
            <DataRow label="المعرف" value={<code dir="ltr" className="font-mono text-xs">{current}</code>} />
            <DataRow label="الوصف" value={currentDef?.descAr ?? "—"} />
            <DataRow label="مصدر الحقيقة" value={<span dir="ltr" className="font-mono text-[11px]">GET/PATCH /selena/api/settings</span>} />
          </SectionCard>

          {/* الباليتات المتاحة */}
          <SectionCard title="الباليتات المتاحة — اختار شكل واجهتك">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {CATALOG.map((t) => {
                const active = t.id === current;
                const busy = saving === t.id;
                return (
                  <div
                    key={t.id}
                    className={cn(
                      "flex flex-col gap-3 rounded-2xl border p-4 transition-colors",
                      active
                        ? "border-violet-400/60 bg-violet-400/10 shadow-[0_0_20px_var(--sl-glow)]"
                        : "border-sl-line bg-sl-surface2 hover:border-violet-400/40"
                    )}
                  >
                    <div
                      aria-hidden="true"
                      className="h-14 rounded-xl border border-white/10"
                      style={{
                        background: `linear-gradient(135deg, ${t.colors[0]}, ${t.colors[1]})`,
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-sl-ink">{t.nameAr}</h3>
                        <p className="mt-0.5 text-[11px] leading-5 text-sl-dim">{t.descAr}</p>
                      </div>
                      {active ? (
                        <span className="sl-grad-bg shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold text-white">
                          المفعّل
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      disabled={active || saving !== null}
                      onClick={() => void apply(t)}
                      aria-label={`تطبيق ثيم ${t.nameAr}`}
                      className={cn(
                        "flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-violet-400 disabled:cursor-default",
                        active
                          ? "border border-sl-line text-sl-dim"
                          : "sl-grad-bg text-white hover:opacity-90 disabled:opacity-60"
                      )}
                    >
                      {active ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          المفعّل حاليًا
                        </>
                      ) : busy ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                          بيحفظ على السيرفر…
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          تطبيق الثيم
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الثيم ده بتاع مين؟</strong> بتاعك أنت — بيتحفظ في إعدادات
            حسابك على السيرفر (PATCH /selena/api/settings) وكل مستخدم ليه ثيمه المستقل: تغييرك هنا
            مش بيأثر على حد غيرك. زر «تطبيق» بيعمل نداء شبكة حقيقي ومبي عرض نجاح غير بعد ما السيرفر
            يؤكد الحفظ بالقيمة الجديدة.
          </p>
        </>
      )}
    </PageFrame>
  );
}
