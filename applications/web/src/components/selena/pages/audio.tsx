// ═══════════════════════════════════════════════════════════════════
// صفحة الصوت (مكتبة الأصوات 🔊) — GET /api/audio/voices/grouped
// كروت أصوات مجمّعة حسب الفئة (نسائي/ذكوري/أطفال) مع زرار تشغيل
// معاينة حقيقي، شارة اللغة، ومعدل العينة (kHz) + بحث بالاسم.
// FIX-B2: «تشغيل المعاينة» بقى نداء حقيقي — POST /selena/api/voices/test
// ({voice}) → audioBase64 بيتشغّل فعليًا. لو الصوت مش من قائمة
// السيرفر المتاحة بيرجّع 400 برسالة صادقة — ممنوع توست وهمي.
// ═══════════════════════════════════════════════════════════════════
"use client";

// V36-3 — التوحيد: voice_id الحقيقي من كتالوج هرمس (زي ar-EG-SalmaNeural)
// بيت Passed لـPOST /selena/api/voices/test والتنفيذ بيمر على هرمس
// /api/audio/speak — نفس المصدر الموحّد لمعمل الصوت والإعدادات.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Play, Search, Square } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import {
  EmptyState,
  ErrorBanner,
  PageFrame,
  PageSkeleton,
  RefreshBtn,
  SectionCard,
  StatCard,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface VoiceEntry {
  id: string;
  name: string;
  lang: string;
  sampleRate: number;
}
interface RawVoiceGroup {
  category: string;
  voices: VoiceEntry[];
}
interface VoicesPayload {
  preview?: boolean;
  groups: RawVoiceGroup[];
}

// ─── خرائط الترجمة ────────────────────────────────────────────────
const CATEGORY_META: Record<string, { labelAr: string; emoji: string }> = {
  female: { labelAr: "نسائي", emoji: "👩" },
  women: { labelAr: "نسائي", emoji: "👩" },
  "نسائي": { labelAr: "نسائي", emoji: "👩" },
  male: { labelAr: "ذكوري", emoji: "👨" },
  men: { labelAr: "ذكوري", emoji: "👨" },
  "ذكوري": { labelAr: "ذكوري", emoji: "👨" },
  child: { labelAr: "أطفال", emoji: "🧒" },
  children: { labelAr: "أطفال", emoji: "🧒" },
  kids: { labelAr: "أطفال", emoji: "🧒" },
  "أطفال": { labelAr: "أطفال", emoji: "🧒" },
};

const LANG_AR: Record<string, string> = {
  ar: "عربي",
  "ar-EG": "عربي · مصر",
  "ar-SA": "عربي · السعودية",
  "ar-AE": "عربي · الإمارات",
  "ar-MA": "عربي · المغرب",
  "ar-XA": "عربي فصيح",
  en: "إنجليزي",
  "en-US": "إنجليزي · أمريكي",
  "en-GB": "إنجليزي · بريطاني",
  fr: "فرنسي",
  "fr-FR": "فرنسي",
  tr: "تركي",
  de: "ألماني",
  es: "إسباني",
};

function categoryMeta(key: string): { labelAr: string; emoji: string } {
  return CATEGORY_META[key.toLowerCase().trim()] ?? { labelAr: key, emoji: "🎙" };
}

function langAr(code: string): string {
  return LANG_AR[code] ?? code;
}

/** 24000 → «24 kHz» */
function rateAr(hz: number): string {
  if (!hz || hz <= 0) return "—"; // مفيش تعقب معدل محليًا — صادق
  const k = hz / 1000;
  const s = Number.isInteger(k) ? String(k) : k.toFixed(1);
  return `${s} kHz`;
}

// ─── توحيد شكل الداتا الراجعة ─────────────────────────────────────
interface NormalGroup {
  key: string;
  labelAr: string;
  emoji: string;
  voices: VoiceEntry[];
}

function normalizeVoice(item: unknown, i: number): VoiceEntry {
  const v = (item ?? {}) as Record<string, unknown>;
  // V36-3 — شكل هرمس الحقيقي: voice_id + friendly + country_ar/gender_ar
  // (قبل كده كان بيتلمس "voice-N" الوهمي لأن voice_id مش في السلسلة)
  const hermesWhere = [v.country_ar, v.friendly].filter((x) => typeof x === "string" && x).join(" — ");
  const hermesGender = typeof v.gender_ar === "string" && v.gender_ar ? ` (${v.gender_ar})` : "";
  const hermesName = hermesWhere ? `${hermesWhere}${hermesGender}` : "";
  return {
    id: String(v.id ?? v.voiceId ?? v.voice_id ?? v.value ?? v.slug ?? `voice-${i + 1}`),
    name: String(
      v.name ?? v.displayName ?? v.label ?? v.labelAr ?? v.title ?? (hermesName || `صوت ${i + 1}`)
    ),
    lang: String(v.lang ?? v.language ?? v.locale ?? "متعدد اللغات"),
    sampleRate: Number(v.sampleRate ?? v.sample_rate ?? v.rate ?? 0) || 0,
  };
}

function normalizeGroups(raw: unknown): NormalGroup[] {
  if (!raw) return [];
  // شكل أ: {groups:[{category, voices:[…]}]} أو أرري جروبات مباشر
  let rawGroups: { category: string; voices: unknown[] }[] = [];
  if (Array.isArray(raw)) {
    rawGroups = raw as { category: string; voices: unknown[] }[];
  } else {
    const o = raw as Record<string, unknown>;
    if (Array.isArray(o.groups)) {
      rawGroups = o.groups as { category: string; voices: unknown[] }[];
    } else if (Array.isArray(o.voices)) {
      // شكل ب: قايمة أصوات مسطحة → مجموعة واحدة
      rawGroups = [{ category: "general", voices: o.voices as unknown[] }];
    } else {
      // شكل ج: قاموس مفاتيح فئات → أرريات أصوات {female:[…], male:[…]}
      const dictKeys = Object.keys(o).filter((k) => Array.isArray(o[k]));
      if (dictKeys.length > 0) {
        rawGroups = dictKeys.map((k) => ({ category: k, voices: o[k] as unknown[] }));
      }
    }
  }
  return rawGroups
    .map((g, gi) => {
      const obj = (g ?? {}) as Record<string, unknown>;
      const key = String(obj.category ?? obj.key ?? obj.name ?? obj.gender ?? `group-${gi + 1}`);
      // V36-3 — جروبات هرمس بتجي بـlabel_ar جاهز (عربي مصري…) — بنستخدمه
      // لو موجود بدل ترجمة المفتاح (اللي كانت بتطلع "egypt" خام)
      const ownLabel = String(obj.labelAr ?? obj.label_ar ?? "").trim();
      const voices = Array.isArray(obj.voices) ? (obj.voices as unknown[]).map(normalizeVoice) : [];
      const meta = categoryMeta(key);
      return { key, labelAr: ownLabel || meta.labelAr, emoji: meta.emoji, voices };
    })
    .filter((g) => g.voices.length > 0);
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function AudioLibraryPage() {
  const [q, setQ] = useState("");
  const [playingId, setPlayingId] = useState<string | null>(null);

  // V36-2c — كتالوج الأصوات المحلي الحقيقي (GET /selena/api/voices:
  // أصوات المعاينة اللي محرك TTS المحلي بيشغّلها فعليًا + كتالوج
  // مزودي OpenRouter) + إثراء هيرمس على الإنتاج لو البوابة متاحة.
  const [data, setData] = useState<VoicesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/voices", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as VoicesPayload | null;
        if (!alive) return;
        if (!res.ok || !j) throw new Error("تعذر تحميل كتالوج الأصوات");
        let payload: VoicesPayload = j;
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/audio/voices/grouped",
            method: "GET",
          })) as { ok?: boolean; data?: VoicesPayload };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...payload, ...dash.data };
          }
        } catch {
          // بوابة مش متاحة (معاينة) — الكتالوج المحلي كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الأصوات");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const groups = useMemo(() => normalizeGroups(data), [data]);
  const allVoices = useMemo(() => groups.flatMap((g) => g.voices), [groups]);
  const langCount = useMemo(() => new Set(allVoices.map((v) => v.lang)).size, [allVoices]);

  /** فلترة بالمجموعات حسب البحث */
  const filteredGroups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return groups;
    return groups
      .map((g) => ({
        ...g,
        voices: g.voices.filter(
          (v) =>
            v.name.toLowerCase().includes(needle) ||
            v.lang.toLowerCase().includes(needle) ||
            langAr(v.lang).toLowerCase().includes(needle)
        ),
      }))
      .filter((g) => g.voices.length > 0);
  }, [groups, q]);

  /**
   * FIX-B2 — تشغيل معاينة حقيقي: POST /selena/api/voices/test
   * بصوت الصوت المطلوب → الصوت المرجع بيتشغّل فعليًا من base64.
   * أي رفض من السيرفر (صوت مش متاح/حد المعدل) بيتعرض بصدق.
   */
  const playVoice = async (v: VoiceEntry) => {
    if (playingId) return;
    setPlayingId(v.id);
    try {
      const res = await selenaApi.voiceTest({ voice: v.id });
      if (!res.audioBase64) {
        setPlayingId(null);
        toast({
          title: "السيرفر رجّع صوت فاضي",
          description: "مفيش بايتات صوت للتيست ده — جرّب صوت تاني.",
          variant: "destructive",
        });
        return;
      }
      const audio = new Audio(`data:${res.mime};base64,${res.audioBase64}`);
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      try {
        await audio.play();
      } catch {
        setPlayingId(null);
        toast({ title: "المتصفح رفض تشغيل الصوت", description: "جرّب تاني أو بص الكونسول.", variant: "destructive" });
        return;
      }
      toast({
        title: `بتسمع «${v.name}» فعليًا 🔊`,
        description: `تيست حقيقي من السيرفر${res.latencyMs != null ? ` · ${Math.round(res.latencyMs / 100) / 10} ثانية` : ""}`,
      });
    } catch (err) {
      setPlayingId(null);
      toast({
        title: "السيرفر رفض تيست الصوت",
        description: (err as Error).message ?? "جرّب صوت تاني أو استنى شوية",
        variant: "destructive",
      });
    }
  };

  return (
    <PageFrame
      title="الصوت"
      icon="🔊"
      subtitle="مكتبة أصوات التوليد — مصنّفة حسب الفئة واللغة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب الأصوات: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !data ? (
        <PageSkeleton rows={5} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="أصوات متاحة" value={allVoices.length} />
            <StatCard label="فئات" value={groups.length} hint="نسائي/ذكوري/أطفال" />
            <StatCard label="لغات" value={langCount} />
          </div>

          {/* بحث */}
          <div className="relative mt-4">
            <Search
              className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
              aria-hidden="true"
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="دوّر على صوت بالاسم أو اللغة…"
              aria-label="البحث في مكتبة الأصوات"
              className="h-11 rounded-2xl border-sl-line bg-sl-surface pe-10 text-sm text-sl-ink placeholder:text-sl-dim"
            />
          </div>

          {/* المجموعات */}
          {filteredGroups.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                text={allVoices.length === 0 ? "المكتبة فاضية — مفيش أصوات رجعت من الباك-إند. جرّب التحديث." : `مفيش صوت مطابق لكلمة «${q.trim()}»`}
                icon="🔊"
              />
            </div>
          ) : (
            filteredGroups.map((g) => (
              <SectionCard
                key={g.key}
                title={`${g.emoji} أصوات ${g.labelAr}`}
                actions={
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
                    {g.voices.length} صوت
                  </span>
                }
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                  {g.voices.map((v) => {
                    const playing = playingId === v.id;
                    return (
                      <div
                        key={v.id}
                        className={cn(
                          "flex items-center gap-3 rounded-2xl border p-3 transition-colors",
                          playing
                            ? "border-violet-400/60 bg-violet-400/10"
                            : "border-sl-line bg-sl-surface2 hover:border-violet-400/40"
                        )}
                      >
                        {/* زرار التشغيل */}
                        <button
                          type="button"
                          onClick={() => void playVoice(v)}
                          disabled={playingId !== null}
                          aria-label={`تشغيل معاينة الصوت ${v.name}`}
                          title="تشغيل معاينة حقيقية من السيرفر"
                          className={cn(
                            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-white transition-all focus-visible:outline-2 focus-visible:outline-violet-400 sl-grad-bg disabled:opacity-70",
                            playing ? "animate-pulse shadow-[0_0_18px_var(--sl-glow)]" : "hover:scale-105"
                          )}
                        >
                          <span dir="ltr" className="flex items-center justify-center">
                            {playing ? (
                              <Square className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Play className="h-5 w-5 -translate-x-px" aria-hidden="true" />
                            )}
                          </span>
                        </button>

                        {/* بيانات الصوت */}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-extrabold text-sl-ink">{v.name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              dir="ltr"
                              title={langAr(v.lang)}
                              className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim"
                            >
                              {langAr(v.lang)}
                            </span>
                            <span dir="ltr" className="text-[10px] font-semibold tabular-nums text-sl-dim">
                              {rateAr(v.sampleRate)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </SectionCard>
            ))
          )}

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">عن المكتبة الصوتية:</strong> الأصوات دي هي تشكيلة أصوات
            توليد الكلام (TTS) المتاحة على المنصة، مجمّعة حسب الفئة — نسائي وذكوري وأطفال — وكل صوت
            ليه لغة ومعدل عينة (كل ما الـ kHz أعلى كل ما الصوت أنضف). اضغط زرار التشغيل تسمع عيّنة
            سريعة قبل ما تختار الصوت اللي يناسبك.
          </p>
        </>
      )}
    </PageFrame>
  );
}
