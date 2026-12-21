// ═══════════════════════════════════════════════════════════════════
// وكيل الكتالوج (🔄) — صفحة إدارية تعرض حالة التحديث الدوري للكتالوج
// من /api/admin/model-catalog-agent/status (وكيل الكتالوج في هيرمس):
// آخر تحديث + إجمالي الموديلات + المجاني لكل قدرة + حالة المستوى
// المجاني + أي ادعاء متنازع عليه. صفحة مراقبة إدارية فقط — لا تغيّر
// قائمة الموديلات في المحادثة ولا تعرض أي بيانات وهمية.
// IDEA2-SURFACE (2026-11-06, Option A).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface CatalogAgentStatus {
  ok: boolean;
  error?: string;
  generated_at_iso?: string;
  total?: number;
  counts?: Record<string, number>;
  free_counts?: Record<string, number>;
  benchmark_fresh?: Record<string, boolean>;
  liveness?: { alive: number; dead: number; unchecked: number };
  free_tier?: {
    counts: Record<string, number>;
    providers: Record<string, string>;
    contested: string[];
    limits_unverified: string[];
    recheck?: Record<string, string>;
  } | null;
}

// ─── التسميات العربية ─────────────────────────────────────────────
const CAPABILITY_AR: Record<string, string> = {
  chat: "محادثة",
  reasoning: "استدلال",
  vision: "رؤية",
  stt: "تحويل الصوت إلى نص",
  tts: "تحويل النص إلى صوت",
  image: "صور",
  video: "فيديو",
  embeddings: "تضمـينات",
  ocr: "قراءة نصوص من الصور",
  translation: "ترجمة",
  music: "موسيقى",
  tool_calling: "استدعاء أدوات",
};
const CAPABILITY_ORDER = [
  "chat", "reasoning", "vision", "stt", "tts", "image",
  "video", "embeddings", "ocr", "translation", "music", "tool_calling",
];

const FREE_TIER_AR: Record<string, { label: string; tone: "good" | "warn" | "bad" | "dim" }> = {
  verified: { label: "مؤكد", tone: "good" },
  contested: { label: "متنازع عليه", tone: "warn" },
  stale: { label: "قديم", tone: "warn" },
  unverified: { label: "غير مؤكد", tone: "bad" },
  unknown: { label: "غير معروف", tone: "dim" },
  skipped: { label: "متخطّى", tone: "dim" },
};

const PROVIDER_AR: Record<string, string> = {
  gemini: "جيميني",
  groq: "جروك",
  openrouter: "أوبن روتر",
  deepseek: "ديب سيك",
  "opencode-zen": "أوبن كود زِن",
  "cloudflare-workers-ai": "كلاودفلير",
  video_api_free: "فيديو مجاني",
};

function fmtDate(iso: string | undefined): string {
  if (!iso) return "غير معروف";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "غير معروف";
  return d.toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
}

function StatusBadge({ status }: { status: string }) {
  const meta = FREE_TIER_AR[status] ?? FREE_TIER_AR.unknown;
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-0.5 text-[11px] font-bold",
        meta.tone === "good" && "bg-emerald-400/15 text-emerald-300",
        meta.tone === "warn" && "bg-amber-300/15 text-amber-200",
        meta.tone === "bad" && "bg-red-400/15 text-red-300",
        meta.tone === "dim" && "bg-white/10 text-sl-dim"
      )}
    >
      {meta.label}
    </span>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function CatalogAgentPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<CatalogAgentStatus>(
    "dashboard", "/api/admin/model-catalog-agent/status", "GET"
  );

  const ready = data?.ok === true;
  const freeTotal = useMemo(
    () => Object.values(data?.free_counts ?? {}).reduce((a, b) => a + (b || 0), 0),
    [data]
  );
  const freshBench = useMemo(
    () => Object.values(data?.benchmark_fresh ?? {}).filter(Boolean).length,
    [data]
  );
  const contested = data?.free_tier?.contested ?? [];
  const limitsUnverified = useMemo(
    () => new Set(data?.free_tier?.limits_unverified ?? []),
    [data]
  );
  const freeTierProviders = useMemo(() => {
    const providers = data?.free_tier?.providers ?? {};
    // TRACK-2 SURFACE (2026-11-07): a provider whose last live
    // re-check outcome was "skipped" was never re-checked live — its
    // stored claim still reads "verified" from the seed, so show it
    // as "متخطّى" instead of "مؤكد" (idea2-surface TESTER cond. 2).
    const recheck = data?.free_tier?.recheck ?? {};
    return Object.entries(providers)
      .map(([p, s]): [string, string] => [p, recheck[p] === "skipped" ? "skipped" : s])
      .sort(([a], [b]) => a.localeCompare(b));
  }, [data]);

  return (
    <PageFrame
      title="وكيل الكتالوج"
      icon="🔄"
      subtitle="التحديث الدوري لقائمة الموديلات — آخر تحديث، والمجاني لكل قدرة، وحالة المستوى المجاني"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !ready ? (
        <EmptyState
          text="لسه مفيش تحديث للكتالوج — الوظيفة المجدولة لسه ما اشتغلتش أول مرة. بعد أول تحديث هتظهر هنا الأرقام."
          icon="🔄"
        />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إجمالي الموديلات" value={(data.total ?? 0).toLocaleString("ar-EG")} hint="في الكتالوج المحدَّث" />
            <StatCard label="مجاني" value={freeTotal.toLocaleString("ar-EG")} tone="good" hint="موديلات مجانية" />
            <StatCard label="آخر تحديث" value={fmtDate(data.generated_at_iso)} hint="التحديث الدوري اليومي" />
            <StatCard label="قياسات طازجة" value={`${freshBench.toLocaleString("ar-EG")} / ٤`} hint="للقدرات الثقيلة" />
          </div>

          {/* حالة الفحص الحي */}
          <SectionCard title="حالة الفحص الحي">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-xl font-extrabold tabular-nums text-emerald-300">
                  {(data.liveness?.alive ?? 0).toLocaleString("ar-EG")}
                </p>
                <p className="text-[11px] text-sl-dim">شغّال ومتأكد منه</p>
              </div>
              <div>
                <p className="text-xl font-extrabold tabular-nums text-red-300">
                  {(data.liveness?.dead ?? 0).toLocaleString("ar-EG")}
                </p>
                <p className="text-[11px] text-sl-dim">متوقف ومستبعد من التوجيه</p>
              </div>
              <div>
                <p className="text-xl font-extrabold tabular-nums text-sl-ink">
                  {(data.liveness?.unchecked ?? 0).toLocaleString("ar-EG")}
                </p>
                <p className="text-[11px] text-sl-dim">لم يُفحص بعد — مش متوقف</p>
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-sl-dim">
              «لم يُفحص بعد» معناها إن الموديل لسه ما اتجرّبش حيًا — بيتعامل كملاذ أخير مش كموقوف.
              الفحص الحي بيغطي المزودين اللي هيرمس يعرف يختبرهم؛ باقي الموديلات بتفضل غير مفحوصة لحد ما يتوفّر لها مسار اختبار.
            </p>
          </SectionCard>

          {/* ادعاءات متنازع عليها */}
          {contested.length > 0 ? (
            <div className="rounded-2xl border border-amber-300/25 bg-amber-300/5 p-4">
              <p className="text-sm font-extrabold text-amber-200">⚠️ ادعاءات متنازع عليها — حدودها لا تُقدَّم</p>
              <p className="mt-1 text-xs leading-6 text-sl-dim">
                {contested.map((p) => PROVIDER_AR[p] ?? p).join("، ")}: آخر فحص حي خالف الأرقام
                المحفوظة، فالحدود المحفوظة متوقفة عن العرض لحد ما يتأكد رقم جديد.
              </p>
            </div>
          ) : null}

          {/* المجاني حسب القدرة */}
          <SectionCard title="الموديلات المجانية حسب القدرة">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CAPABILITY_ORDER.map((cap) => {
                const free = data.free_counts?.[cap] ?? 0;
                const total = data.counts?.[cap] ?? 0;
                if (!total && !free) return null;
                return (
                  <div key={cap} className="rounded-2xl border border-sl-line bg-sl-surface px-3 py-2.5">
                    <p className="text-xs font-bold text-sl-dim">{CAPABILITY_AR[cap] ?? cap}</p>
                    <p className="mt-1 text-lg font-extrabold tabular-nums text-sl-ink">
                      {free.toLocaleString("ar-EG")}
                      <span className="text-xs font-bold text-sl-dim"> / {total.toLocaleString("ar-EG")}</span>
                    </p>
                    <p className="text-[10px] text-sl-dim">مجاني من الإجمالي</p>
                  </div>
                );
              })}
            </div>
          </SectionCard>

          {/* حالة المستوى المجاني */}
          <SectionCard title="حالة المستوى المجاني">
            {freeTierProviders.length === 0 ? (
              <p className="text-xs leading-6 text-sl-dim">
                جدول المستوى المجاني لسه ما اتبنتش — هيظهر بعد أول تحديث مع إعادة فحص المستوى المجاني.
              </p>
            ) : (
              <div className="divide-y divide-sl-line/60">
                {freeTierProviders.map(([provider, status]) => (
                  <div key={provider} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-sl-ink">
                        {PROVIDER_AR[provider] ?? provider}
                      </p>
                      {limitsUnverified.has(provider) ? (
                        <p className="text-[11px] leading-5 text-amber-200/90">
                          المجانية مؤكدة، لكن الحدود غير مؤكدة — لا تُعرض أرقام حدود.
                        </p>
                      ) : null}
                    </div>
                    <StatusBadge status={status} />
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-[11px] leading-5 text-sl-dim">
              أي ادعاء يعدّي عليه ٧ أيام من غير إعادة فحص بيتوقف تقديمه تلقائيًا — الأرقام القديمة لا تُعرض كحقيقة.
            </p>
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            التحديث بيتم تلقائيًا كل يوم من الوظيفة المجدولة، وآخر تحديث كان{" "}
            <span className="font-bold text-sl-ink">{fmtDate(data.generated_at_iso)}</span>.
            الصفحة دي للمراقبة الإدارية — مبتغيّرش قائمة الموديلات اللي بيشوفها المستخدم في المحادثة.
          </p>
        </>
      )}
    </PageFrame>
  );
}
