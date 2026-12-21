// ═══════════════════════════════════════════════════════════════════
// الإعدادات — كروت: الموديل الافتراضي · الصوت الشخصي (V28: live +
// TTS منفصلين per-user من /voice-settings) · مزودين الصوت (V26 أدمن) ·
// اللغة · الوضع الحي · حول. الحفظ عبر PATCH /selena/api/settings.
//
// V28 (أمر المالك نقطة ٢٠): «كل مستخدم يختار صوته بنفسه» — صوت
// المحادثة الحية وصوت نطق الرسائل، نفس الصوت أو منفصلين، محفوظين
// على حساب المستخدم في الداتابيز (voice.user.<uid>) والمحرك
// (اللايف + الـTTS) بيقراهم من هناك مباشرة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check, Loader2, Mic, Play, Settings as SettingsIcon, Flame, Info, Sparkles,
  Users, Volume2, Languages, Zap, Headphones, TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { selenaApi, type VoiceProviderUi } from "@/lib/selena/client";
import { ModelPicker, usePlanModels } from "../chat/model-picker";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

function SettingCard({
  icon: Icon,
  title,
  desc,
  children,
}: {
  icon: LucideIcon;
  title: string;
  desc?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-sl-line bg-sl-surface p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-violet-300">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-sl-ink">{title}</p>
          {desc ? <p className="text-[11px] leading-5 text-sl-dim">{desc}</p> : null}
        </div>
      </div>
      {children}
    </div>
  );
}

// ── الصوت الشخصي (V28 — لكل المستخدمين): live + TTS منفصلين ─────
interface VoiceSettingsPayload {
  userId: string;
  liveVoice: string | null;
  ttsVoice: string | null;
  voices: { id: string; labelAr?: string }[];
  provider: { id: string; name: string } | null;
}

function VoiceChip({
  id,
  label,
  active,
  disabled,
  onSelect,
}: {
  id: string;
  label: string;
  active: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={active}
      aria-label={`اختيار ${label}`}
      className={cn(
        "flex h-11 w-full items-center gap-2 rounded-xl border px-3 text-start text-xs font-bold transition-colors disabled:opacity-50",
        active
          ? "border-violet-400/60 bg-violet-400/15 text-violet-200"
          : "border-sl-line bg-sl-bg text-sl-ink hover:border-violet-400/40"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
          active ? "border-violet-400/60 bg-violet-400/20" : "border-sl-line"
        )}
      >
        {active ? <Check className="h-3 w-3 text-violet-300" /> : null}
      </span>
      <span className="min-w-0 truncate">{label}</span>
      <span dir="ltr" className="ms-auto shrink-0 font-mono text-[10px] font-normal text-sl-dim">
        {id}
      </span>
    </button>
  );
}

function VoicePersonalSection() {
  const [payload, setPayload] = useState<VoiceSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // المسودة (لين ما يدوس حفظ): صوت اللايف + صوت الـTTS
  const [live, setLive] = useState<string | null>(null);
  const [tts, setTts] = useState<string | null>(null);
  const [same, setSame] = useState(true); // «استخدم نفس الصوت للاثنين»
  const [saving, setSaving] = useState(false);
  const [savedTick, setSavedTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/selena/api/voice-settings", {
        cache: "no-store",
        credentials: "include",
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
      }
      const d = (await res.json()) as VoiceSettingsPayload;
      setPayload(d);
      setLive(d.liveVoice ?? null);
      setTts(d.ttsVoice ?? null);
      setSame(!d.liveVoice || !d.ttsVoice || d.liveVoice === d.ttsVoice);
      setSavedTick(0);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "تعذر جلب إعدادات الصوت");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const voices = payload?.voices ?? [];
  const labelOf = (id: string): string =>
    voices.find((v) => v.id === id)?.labelAr ?? id;

  // صوت محفوظ بس مش في كتالوج المزود الحالي (أمانة كاملة: بنعرضه)
  const missingSaved = [live, tts].filter(
    (x, i, arr): x is string => Boolean(x) && !voices.some((v) => v.id === x) && arr.indexOf(x) === i
  );

  const changed = Boolean(payload && (live !== payload.liveVoice || tts !== payload.ttsVoice));

  const save = async () => {
    if (saving || !payload) return;
    setSaving(true);
    try {
      const body: { liveVoice?: string; ttsVoice?: string } = {};
      if (live) body.liveVoice = live;
      if (tts) body.ttsVoice = tts;
      const res = await fetch("/selena/api/voice-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const d = (await res.json().catch(() => ({}))) as {
        saved?: boolean;
        liveVoice?: string | null;
        ttsVoice?: string | null;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !d.saved) {
        throw new Error(d.error?.message ?? `الحفظ فشل (${res.status})`);
      }
      // الحالة المحفوظة الجديدة من رد السيرفر نفسه
      setPayload({ ...payload, liveVoice: d.liveVoice ?? null, ttsVoice: d.ttsVoice ?? null });
      setSavedTick((t) => t + 1);
      toast({ title: "صوتك اتحفظ ✓", description: d.messageAr ?? "هيتستخدم في اللايف والرسائل المنطوقة" });
    } catch (e) {
      toast({
        title: "تعذر حفظ الصوت",
        description: e instanceof Error ? e.message.slice(0, 140) : "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const chips = (mode: "live" | "tts" | "both") => (
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {voices.map((v) => {
        const active =
          mode === "both"
            ? live === v.id && tts === v.id
            : mode === "live"
              ? live === v.id
              : tts === v.id;
        return (
          <VoiceChip
            key={v.id}
            id={v.id}
            label={v.labelAr ?? v.id}
            active={active}
            onSelect={() => {
              if (mode === "both") {
                setLive(v.id);
                setTts(v.id);
              } else if (mode === "live") setLive(v.id);
              else setTts(v.id);
            }}
          />
        );
      })}
    </div>
  );

  return (
    <SettingCard
      icon={Headphones}
      title="الصوت"
      desc="صوتك الشخصي في المحادثة الحية ونطق الرسائل — بيتحفظ على حسابك"
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-sl-dim">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          بيجيب أصواتك من المزود…
        </div>
      ) : err ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-400/25 bg-red-400/5 p-3 text-xs text-red-300">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{err}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 rounded-full border border-red-300/40 px-3 py-1 text-[10px] font-bold text-red-200 hover:bg-red-400/10"
          >
            إعادة
          </button>
        </div>
      ) : !payload ? null : (
        <div className="flex flex-col gap-3">
          {/* المزود (صادق) + العدد */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sl-line bg-sl-bg px-3 py-1 text-[11px] font-bold text-sl-dim">
              <Volume2 className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
              المزود: {payload.provider?.name ?? "معاينة"}
            </span>
            <span className="rounded-full border border-sl-line bg-sl-bg px-3 py-1 text-[11px] font-bold text-sl-dim tabular-nums">
              {voices.length.toLocaleString("ar-EG")} صوت
            </span>
            {savedTick > 0 && !changed ? (
              <span className="rounded-full bg-emerald-400/15 px-3 py-1 text-[11px] font-bold text-emerald-300">
                محفوظ ✓
              </span>
            ) : null}
          </div>

          {/* نفس الصوت للاثنين؟ */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-sl-line bg-sl-bg px-3 py-2">
            <label htmlFor="same-voice" className="text-xs font-bold text-sl-ink">
              استخدم نفس الصوت للاثنين
            </label>
            <Switch
              id="same-voice"
              checked={same}
              onCheckedChange={(v) => {
                setSame(v);
                if (v) setTts(live); // الدمج بياخد صوت اللايف
              }}
              aria-label="استخدام نفس الصوت للمحادثة الحية ونطق الرسائل"
            />
          </div>

          {voices.length === 0 ? (
            <p className="rounded-xl border border-dashed border-sl-line p-3 text-center text-xs text-sl-dim">
              مفيش أصوات متاحة من المزود دلوقتي — جرّب تاني بعدين
            </p>
          ) : same ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] font-bold text-sl-dim">
                🎙 صوت المحادثة الحية + نطق الرسائل (نفس الصوت)
              </p>
              {chips("both")}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-1.5 rounded-xl border border-sl-line bg-sl-bg p-2.5">
                <p className="text-[11px] font-bold text-sl-dim">
                  🎙 صوت المحادثة الحية (Live)
                  {live ? (
                    <span className="ms-1.5 rounded-full bg-violet-400/15 px-2 py-0.5 text-[10px] font-bold text-violet-300">
                      {labelOf(live)}
                    </span>
                  ) : null}
                </p>
                {chips("live")}
              </div>
              <div className="flex flex-col gap-1.5 rounded-xl border border-sl-line bg-sl-bg p-2.5">
                <p className="text-[11px] font-bold text-sl-dim">
                  🔊 صوت نطق الرسائل (TTS)
                  {tts ? (
                    <span className="ms-1.5 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      {labelOf(tts)}
                    </span>
                  ) : null}
                </p>
                {chips("tts")}
              </div>
            </div>
          )}

          {/* صوت محفوظ خارج الكتالوج الحالي — أمانة */}
          {missingSaved.length > 0 ? (
            <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-[11px] leading-5 text-amber-200">
              صوتك المحفوظ الحالي (<span dir="ltr" className="font-mono">{missingSaved.join(" / ")}</span>) مش في كتالوج
              المزود الحالي — هيفضل مستخدم لحد ما تختار وتحفظ صوت من القايمة.
            </p>
          ) : null}

          {/* الحفظ */}
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !changed}
            aria-label="حفظ اختيار الصوت"
            className={cn(
              "flex h-11 items-center justify-center gap-1.5 rounded-xl px-5 text-xs font-extrabold transition-opacity disabled:opacity-50",
              changed ? "sl-grad-bg text-white hover:opacity-90" : "border border-sl-line bg-sl-bg text-sl-dim"
            )}
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                بيحفظ…
              </>
            ) : changed ? (
              <>
                <Headphones className="h-4 w-4" aria-hidden="true" />
                احفظ صوتك
              </>
            ) : (
              "الحالة الحالية محفوظة"
            )}
          </button>

          <p className="text-[11px] leading-5 text-sl-dim">
            الصوت ده هيتستخدم في المحادثة الحية والرسائل المنطوقة — بيتحفظ على حسابك.
          </p>
        </div>
      )}
    </SettingCard>
  );
}

// ── كارت الموديلات الودّي (ISO-LOGIN 20261005) — أمر المالك: «بتظهر
// بيانات مش عاوزها تظهر أصلاً للمستخدم». بدل الـIDs الخام
// (deepseek/deepseek-v4-flash-0731:free…) المستخدم يشوف أسماء براند بس:
// سيلين/التدوير الذكي/ديب سيك فلاش — الـIDs للسوبر أدمن في صفحاته. ──
function friendlyModelName(id: string | null | undefined): string {
  if (!id) return "سيلين — التدوير الذكي";
  const v = id.toLowerCase();
  if (v.includes("deepseek")) return v.includes("4.1") ? "ديب سيك 4.1 فلاش" : "ديب سيك فلاش";
  if (v.includes("gpt")) return "سيلين";
  if (v.includes("gemini")) return "سيلين فلاش";
  if (v.includes("grok")) return "جروك";
  if (v.includes("claude")) return "كلاود";
  return "موديل من إدارة سيلينا";
}

function FriendlyPlanModelsCard() {
  const paying = useSelena((s) => s.paying);
  const { plan, loading } = usePlanModels();

  const row = (label: string, hint: string, value: string | null | undefined) => (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-sl-line bg-sl-bg px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-sl-ink">{label}</p>
        <p className="mt-0.5 text-[10px] leading-4 text-sl-dim">{hint}</p>
      </div>
      <p className="min-w-0 max-w-[55%] text-end text-[11px] font-bold text-violet-300">
        {loading ? "…" : friendlyModelName(value)}
      </p>
    </div>
  );

  const chatValue = loading ? undefined : paying ? plan?.paidUser ?? null : plan?.freeUser ?? null;

  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="text-[10px] leading-5 text-sl-dim">
        الإدارة بتحدد الموديل اللي بيرد عليك حسب باقتك — ولو الموديل وقع، التدوير الذكي بيكمل تلقائيًا من غير ما تحس.
      </p>
      {row("الشات العادي", paying ? "للباقات المدفوعة" : "للباقة المجانية", chatValue)}
      {row("شات الشغل", "كل قدرات المنصة — أدوات ومهارات وملفات", plan?.workUser ?? null)}
    </div>
  );
}

// ── مزودين الصوت من OpenRouter (أدمن) — تيست/تثبيت/أسعار ──────────
// (V28: اختيار صوت المستخدم الشخصي بقى في VoicePersonalSection فوق —
// الكارت هنا للأدمن بس: تيست المزودين + تثبيت افتراضيات المنصة.)
function VoicesSection() {
  const user = useSelena((s) => s.user);
  const refreshVoicesLocal = useSelena((s) => s.refreshVoices);
  const isOwner = user?.role === "superadmin";

  type VTab = "tts" | "stt" | "music";
  const [providers, setProviders] = useState<{ tts: VoiceProviderUi[]; stt: VoiceProviderUi[]; music: VoiceProviderUi[] } | null>(null);
  const [defaults, setDefaults] = useState<{ tts: string | null; ttsVoice: string | null; stt: string | null; music: string | null }>({ tts: null, ttsVoice: null, stt: null, music: null });
  const [tab, setTab] = useState<VTab>("tts");
  const [q, setQ] = useState("");
  const [testing, setTesting] = useState<string | null>(null);
  const [latency, setLatency] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [modelVoices, setModelVoices] = useState<{ id: string; labelAr: string }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await selenaApi.voices();
      setProviders(r.providers);
      setDefaults(r.defaults);
      // أصوات الموديل الكلامي المثبت — لاختيار الصوت الافتراضي
      if (r.defaults.tts) {
        const vs = await selenaApi.voicesFor(r.defaults.tts).catch(() => []);
        setModelVoices(vs);
      } else {
        setModelVoices([]);
      }
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "تعذر جلب مزودين الصوت");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // تيست مزود (اسمع صوته + اللاتنسي) — أمر المالك: «بعد م اختبره واسمع صوته»
  const testProvider = async (p: VoiceProviderUi) => {
    setTesting(p.id);
    try {
      const r = await selenaApi.voiceTest({ model: p.id, voice: "default", kind: p.kind === "music" ? "music" : undefined });
      if (!r.audioBase64) throw new Error("المزود رجع صوت فاضي");
      setLatency((l) => ({ ...l, [p.id]: r.latencyMs ?? null }));
      const audio = new Audio(`data:${r.mime || "audio/wav"};base64,${r.audioBase64}`);
      audio.onended = () => setTesting(null);
      audio.onerror = () => setTesting(null);
      void audio.play().catch(() => setTesting(null));
      toast({
        title: p.kind === "music" ? "عينة الغناء جاهزة 🎵" : `عينة ${p.name} بتشتغل 🔊`,
        description: r.latencyMs != null ? `اللاتنسي: ${(r.latencyMs / 1000).toFixed(1)} ثانية` : undefined,
      });
    } catch (e) {
      toast({
        title: p.kind === "music" ? "الغناء مش شغال من المزود ده" : "المزود مش شغال",
        description: e instanceof Error ? e.message.slice(0, 140) : "جرّب مزود تاني",
        variant: "destructive",
      });
      setTesting(null);
    }
  };

  // تثبيت افتراضي (السوبر أدمن): الموديل الافتراضي للاسبيكر/المايك/الغناء
  const makeDefault = async (p: VoiceProviderUi) => {
    setSaving(p.id);
    try {
      await selenaApi.voiceDefaults(
        p.kind === "tts" ? { tts: p.id } : p.kind === "stt" ? { stt: p.id } : { music: p.id }
      );
      await refreshVoicesLocal();
      await load();
      toast({
        title:
          p.kind === "tts"
            ? `${p.name} بقى مزود النطق الافتراضي ✓`
            : p.kind === "stt"
              ? `${p.name} بقى مزود المايك الافتراضي ✓`
              : `${p.name} بقى موديل الغناء الافتراضي 🎵`,
      });
    } catch (e) {
      toast({
        title: "التثبيت فشل",
        description: e instanceof Error ? e.message.slice(0, 140) : "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setSaving(null);
    }
  };

  // تثبيت الصوت الافتراضي (السوبر أدمن) — من أصوات الموديل الكلامي المثبت
  const makeDefaultVoice = async (voiceId: string) => {
    setSaving(`voice:${voiceId}`);
    try {
      await selenaApi.voiceDefaults({ ttsVoice: voiceId });
      await load();
      toast({ title: `صوت ${voiceId} بقى الافتراضي للمنصة ✓` });
    } catch (e) {
      toast({
        title: "تثبيت الصوت فشل",
        description: e instanceof Error ? e.message.slice(0, 140) : "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setSaving(null);
    }
  };

  const list: VoiceProviderUi[] = providers
    ? tab === "tts"
      ? providers.tts
      : tab === "stt"
        ? providers.stt
        : providers.music
    : [];
  const filtered = q.trim()
    ? list.filter((p) => `${p.name} ${p.id}`.toLowerCase().includes(q.trim().toLowerCase()))
    : list;

  const TAB_META: Record<VTab, { label: string; icon: LucideIcon; hint: string }> = {
    tts: { label: "النطق (TTS كلامي)", icon: Volume2, hint: "موديلات نطق كلامي حقيقية بس — بتستخدمها المنصة افتراضيًا للاسبيكر" },
    stt: { label: "المايك (STT)", icon: Mic, hint: "موديلات تفريغ الصوت — بتستخدمها المنصة افتراضيًا للمايك" },
    music: { label: "الغناء والموسيقى 🎵", icon: Flame, hint: "موديلات توليد الموسيقى/الغناء — لنظام الغناء في الوضع الحي (مش للاسبيكر!)" },
  };

  return (
    <div className="flex flex-col gap-3">
      {/* مزودين الصوت الموحّدين — السوبر أدمن بس (هرمس للنطق + OpenRouter للمايك/الغناء) */}
      {isOwner ? (
        <SettingCard
          icon={Users}
          title="مزودين الصوت — موحّدين على هرمس (النطق) + OpenRouter (المايك/الغناء)"
          desc="النطق الكلامي من كتالوج هرمس /api/audio (edge مجاني وفوري) · التفريغ والموسيقى من OpenRouter. اختبر واسمع + ثبّت الافتراضي — وأصوات المزود المثبت بتظهر لكل المستخدمين."
        >
          {/* الافتراضيات الحالية */}
          <div className="flex flex-col gap-1.5 rounded-xl border border-sl-line bg-sl-bg p-2.5">
            <p className="text-[10px] font-bold text-sl-dim">المثبت حاليًا</p>
            <div className="flex items-center gap-2 text-[11px]">
              <Volume2 className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
              <span className="text-sl-dim">الاسبيكر:</span>
              <span className="font-bold text-sl-ink" dir="ltr">{defaults.tts ?? "الافتراضي (جوجل كلامي)"}</span>
              {defaults.ttsVoice ? (
                <span className="rounded-full bg-violet-400/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-300" dir="ltr">
                  صوت: {defaults.ttsVoice}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <Mic className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              <span className="text-sl-dim">المايك:</span>
              <span className="font-bold text-sl-ink" dir="ltr">{defaults.stt ?? "الافتراضي (جوجل)"}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <Flame className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span className="text-sl-dim">الغناء:</span>
              <span className="font-bold text-sl-ink" dir="ltr">{defaults.music ?? "أداء غنائي بنفس الصوت (الهوية محفوظة)"}</span>
            </div>
          </div>

          {/* الصوت الافتراضي للموديل الكلامي المثبت */}
          {defaults.tts && modelVoices.length > 1 ? (
            <div className="flex flex-col gap-1.5 rounded-xl border border-violet-400/25 bg-violet-400/5 p-2.5">
              <p className="text-[10px] font-bold text-sl-dim">
                الصوت الافتراضي للمنصة — بيتطبق على كل المستخدمين اللي مختاروش صوت بنفسهم
              </p>
              <div className="slim-scroll flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                {modelVoices.slice(0, 30).map((v) => {
                  const isDef = defaults.ttsVoice === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => void makeDefaultVoice(v.id)}
                      disabled={saving === `voice:${v.id}` || isDef}
                      aria-pressed={isDef}
                      aria-label={`تثبيت ${v.labelAr} صوت افتراضي`}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[10px] font-bold transition-colors disabled:opacity-50",
                        isDef ? "bg-violet-400/25 text-violet-200" : "border border-sl-line text-sl-dim hover:border-violet-400/50 hover:text-violet-200"
                      )}
                      dir="ltr"
                    >
                      {saving === `voice:${v.id}` ? "…" : v.labelAr}
                      {isDef ? " ✓" : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* تابات + بحث */}
          <div className="flex items-center gap-1.5">
            <div role="tablist" aria-label="نوع المزود" className="flex flex-1 items-center gap-1 rounded-xl bg-black/25 p-1">
              {(Object.keys(TAB_META) as VTab[]).map((t) => {
                const M = TAB_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => setTab(t)}
                    title={M.hint}
                    className={cn(
                      "flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-[10px] font-bold transition-colors",
                      tab === t ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                    )}
                  >
                    <M.icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {M.label}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="px-1 text-[10px] text-sl-dim">{TAB_META[tab].hint}</p>
          <div className="relative">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ابحث في مزودين OpenRouter…"
              aria-label="بحث في المزودين"
              className="h-9 w-full rounded-xl border border-sl-line bg-sl-bg px-3 text-xs text-sl-ink placeholder:text-sl-dim focus:border-violet-400/50 focus:outline-none"
            />
          </div>

          {/* قائمة المزودين بالأسعار */}
          <div className="slim-scroll max-h-72 overflow-y-auto">
            {!loaded ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-sl-dim">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                بيجيب المزودين من الكتالوج الموحّد…
              </div>
            ) : err ? (
              <p className="rounded-xl border border-red-400/25 bg-red-400/5 px-3 py-2.5 text-xs text-red-300">{err}</p>
            ) : filtered.length === 0 ? (
              <p className="py-6 text-center text-xs text-sl-dim">مفيش نتائج</p>
            ) : (
              <>
                <p className="px-1 pb-1 text-[10px] text-sl-dim">{filtered.length.toLocaleString("en")} مزود</p>
                {filtered.slice(0, 80).map((p) => {
                  const isDefault =
                    (tab === "tts" ? defaults.tts : tab === "stt" ? defaults.stt : defaults.music) === p.id;
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "mb-1 flex flex-col gap-1 rounded-xl border px-2.5 py-2",
                        isDefault ? "border-violet-400/60 bg-violet-400/10" : "border-sl-line bg-sl-bg"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-sl-ink">
                            {p.name}
                            {p.free ? (
                              <span className="ms-1.5 rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">مجاني</span>
                            ) : null}
                            {p.source === "hermes" ? (
                              <span className="ms-1.5 rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300">هرمس</span>
                            ) : null}
                            {p.available === false ? (
                              <span className="ms-1.5 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">يتطلب مفتاح API</span>
                            ) : null}
                            {isDefault ? (
                              <span className="ms-1.5 rounded-full bg-violet-400/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">افتراضي</span>
                            ) : null}
                          </p>
                          <p className="truncate text-[10px] text-sl-dim" dir="ltr">{p.id}</p>
                        </div>
                        {/* تيست — اسمع صوته */}
                        <button
                          type="button"
                          onClick={() => void testProvider(p)}
                          disabled={testing === p.id}
                          aria-label={`تيست ${p.name}`}
                          title="اختبره واسمع صوته"
                          className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-sl-line px-2.5 text-[10px] font-bold text-sl-dim transition-colors hover:border-violet-400/50 hover:text-violet-300 disabled:opacity-40"
                        >
                          {testing === p.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                          اسمعه
                        </button>
                        {/* تثبيت افتراضي */}
                        <button
                          type="button"
                          onClick={() => void makeDefault(p)}
                          disabled={saving === p.id || isDefault}
                          aria-label={`تعيين ${p.name} افتراضي`}
                          title={isDefault ? "المزود الافتراضي حاليًا" : "عيّنه افتراضي"}
                          className={cn(
                            "flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[10px] font-bold transition-colors disabled:opacity-40",
                            isDefault
                              ? "bg-violet-400/20 text-violet-200"
                              : "sl-grad-bg text-white hover:opacity-90"
                          )}
                        >
                          {saving === p.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Zap className="h-3 w-3" aria-hidden="true" />}
                          {isDefault ? "مثبت" : "افتراضي"}
                        </button>
                      </div>
                      <p className="text-[10px] text-sl-dim">
                        سياق {(p.contextLength || 0).toLocaleString("en")} · دخل {p.inputCost} · خرج {p.outputCost} ·{" "}
                        {p.kind === "tts"
                          ? `${p.voiceCount} صوت`
                          : p.kind === "music"
                            ? "أنماط غناء"
                            : "تفريغ صوتي"}
                        {latency[p.id] != null ? (
                          <span className="ms-1.5 rounded-full bg-emerald-400/15 px-1.5 py-0.5 font-bold text-emerald-300">
                            {(latency[p.id]! / 1000).toFixed(1)}ث
                          </span>
                        ) : null}
                      </p>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </SettingCard>
      ) : null}
    </div>
  );
}

export function SettingsView() {
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  const capabilities = useSelena((s) => s.capabilities);
  const user = useSelena((s) => s.user);
  // T5 — المنتقي بقى للجميع: كل مستخدم بيشوف كتالوج هيرمس الحقيقي
  // وبيختار جوّه المتاح لباقته (المقفول شايفه بقفل صادق). غير السوبر
  // أدمن بيفضل يشوف «موديلات باقتك» (المثبّتة أدمنيًا) كمان — الصدق
  // الكامل عن الفولباك.
  const isSuperAdmin = user?.role === "superadmin";

  return (
    <SheetContent
      side="right"
      className="slim-scroll w-full overflow-y-auto border-sl-line bg-sl-bg p-0 sm:max-w-md"
    >
      <SheetHeader className="px-4 pt-4 pb-2">
        <SheetTitle className="flex items-center gap-2 text-base text-sl-ink">
          <SettingsIcon className="h-5 w-5 text-violet-300" aria-hidden="true" />
          الإعدادات
        </SheetTitle>
      </SheetHeader>

      <div className="flex flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* الموديل الافتراضي — T5: منتقي كتالوج هيرمس للجميع (اختيار
            ضمن المتاح للباقة) + موديلات باقتك لغير الأدمن (fallback) */}
        <SettingCard
          icon={Sparkles}
          title="الموديل الافتراضي"
          desc="الموديل اللي سيلينا بتررد بيه في الشات — اختار من كتالوج هيرمس (المتاح لباقتك)."
        >
          <ModelPicker />
          {!isSuperAdmin ? <FriendlyPlanModelsCard /> : null}
        </SettingCard>

        {/* الصوت — الشخصي لكل مستخدم (V28: live + TTS) */}
        <VoicePersonalSection />

        {/* مزودين الصوت (OpenRouter — أدمن) */}
        <VoicesSection />

        {/* اللغة */}
        <SettingCard icon={Languages} title="اللغة" desc="العربية هي لغة الواجهة الأساسية.">
          <div className="flex gap-2">
            <span className="h-11 rounded-xl border border-violet-400/60 bg-violet-400/10 px-4 text-xs font-bold leading-[44px] text-violet-200">
              العربية
            </span>
            <span className="h-11 rounded-xl border border-sl-line px-4 text-xs font-bold leading-[44px] text-sl-dim opacity-60">
              English — قريبًا
            </span>
          </div>
        </SettingCard>

        {/* الوضع الحي */}
        <SettingCard
          icon={Flame}
          title="الوضع الحي"
          desc="اتكلم مع سيلينا بالصوت — بتسمعك وترد فورًا، ولو كلمتها وهي بتتكلم بتقف تسمعك وتكمّل."
        >
          <button
            type="button"
            onClick={() => setLiveOpen(true)}
            className="sl-grad-bg h-11 rounded-xl px-5 text-xs font-bold text-white"
            aria-label="افتح الوضع الحي"
          >
            افتح الوضع الحي
          </button>
        </SettingCard>

        {/* حول — بيانات داخلية (إصدار/وضع الباك-إند): للسوبر أدمن بس
            (ISO-LOGIN 20261005 — أمر المالك: البيانات دي ماتتعرضش للمستخدم) */}
        {isSuperAdmin ? (
          <SettingCard icon={Info} title="حول" desc="سيلينا — FYG · أوجد عظمتك · Find Your Greatness">
            <div className="flex flex-col gap-1 text-[11px] text-sl-dim">
              <p>الإصدار: v26</p>
              <p>
                وضع الباك-إند:{" "}
                <span className="font-bold text-sl-ink">
                  {capabilities?.backendMode === "prod" ? "إنتاج" : "معاينة"}
                </span>
              </p>
            </div>
          </SettingCard>
        ) : null}
      </div>
    </SheetContent>
  );
}
