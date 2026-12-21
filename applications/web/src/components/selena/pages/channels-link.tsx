// ═══════════════════════════════════════════════════════════════════
// صفحة القنوات (📡) — ربط واتساب وتليجرام بسيلينا. بتقرأ رموز الربط
// بتاعت المستخدم نفسه من GET /api/channels/link-codes (نداء حقيقي عبر
// platform.call على الإنتاج) وبتعرض:
// قايمة الرموز بحالتها وانتهائها + مربع QR توضيحي (CSS خالص، مفيش
// مكتبة) + زرار إصدار رمز ربط جديد لكل قناة.
// FIX-B2: «إصدار رمز» بقى نداء حقيقي — POST /api/channels/link-code
// (كود لمرة واحدة · ١٠ دقايق · من السيرفر). ممنوع تلفيق رموز محليًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Copy, KeyRound } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  usePlatformData,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── العقد (شكل رد الإنتاج + شكل الـdemo) ─────────────────────────
interface LinkCodeEntry {
  code: string;
  user_masked?: string | null;
  provider?: string | null; // whatsapp | telegram
  state?: string | null; // active | used | expired
  created_at?: string | null;
  used_at?: string | null;
  expires_at?: string | null;
}

interface LinkCodesPayload {
  preview?: boolean;
  codes?: LinkCodeEntry[];
}

// ─── مساعدات عرض ──────────────────────────────────────────────────
const PROVIDERS: { id: string; labelAr: string; icon: string; howAr: string }[] = [
  { id: "whatsapp", labelAr: "واتساب", icon: "💬", howAr: "ابعت الكود في رسالة لرقم المنصة على واتساب" },
  { id: "telegram", labelAr: "تليجرام", icon: "✈️", howAr: "ابعت الكود للبوت من تطبيق تليجرام" },
];

function providerOf(id?: string | null) {
  return PROVIDERS.find((p) => p.id === String(id ?? "").toLowerCase()) ?? null;
}

function stateInfo(state?: string | null): { labelAr: string; cls: string } {
  const s = String(state ?? "").toLowerCase();
  if (s === "active") return { labelAr: "نشط", cls: "bg-violet-400/15 text-violet-300" };
  if (s === "used") return { labelAr: "استُخدم", cls: "bg-emerald-400/15 text-emerald-300" };
  if (s === "expired" || s === "revoked") return { labelAr: "منتهي", cls: "bg-red-400/15 text-red-300" };
  return { labelAr: s || "—", cls: "bg-white/10 text-sl-dim" };
}

function timeAgo(iso?: string | null): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "—";
  const suffix = ms >= 0 ? "منذ" : "بعد";
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 1) return `${suffix} أقل من دقيقة`;
  if (m === 1) return `${suffix} دقيقة`;
  if (m === 2) return `${suffix} دقيقتين`;
  if (m < 60) return `${suffix} ${m} دقائق`;
  const h = Math.floor(m / 60);
  if (h === 1) return `${suffix} ساعة`;
  if (h === 2) return `${suffix} ساعتين`;
  if (h < 24) return `${suffix} ${h} ساعات`;
  return `${suffix} ${Math.floor(h / 24)} يوم`;
}

function expiryInfo(c: LinkCodeEntry): string {
  const state = String(c.state ?? "").toLowerCase();
  if (state === "used" && c.used_at) return `استُخدم ${timeAgo(c.used_at)}`;
  if (!c.expires_at) return "بدون انتهاء";
  const ms = new Date(c.expires_at).getTime() - Date.now();
  if (!Number.isFinite(ms)) return "—";
  if (ms <= 0) return "انتهت صلاحيته";
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `ينتهي بعد ${m} دقيقة`;
  return `ينتهي بعد ${Math.floor(m / 60)} ساعة`;
}

// ─── مربع QR توضيحي (CSS خالص — نمط شبه عشوائي ثابت من البذرة) ────
function QrPlaceholder({ seed, caption }: { seed: string; caption: string }) {
  const size = 13;
  const cells = useMemo(() => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const out: boolean[] = [];
    for (let i = 0; i < size * size; i++) {
      h = (h ^ (h << 13)) >>> 0;
      h = (h ^ (h >>> 17)) >>> 0;
      h = (h ^ (h << 5)) >>> 0;
      out.push(((h >>> 3) & 7) === 0);
    }
    return out;
  }, [seed]);

  const finder = "absolute flex h-5 w-5 items-center justify-center rounded-[5px] border-[3px] border-sl-ink";
  return (
    <div className="mx-auto flex w-full max-w-[190px] flex-col items-center gap-2">
      <div
        dir="ltr"
        role="img"
        aria-label="مربع QR توضيحي لرمز ربط القناة — للعرض فقط"
        className="relative aspect-square w-full rounded-2xl border border-sl-line bg-sl-surface2 p-3"
      >
        <div className="grid h-full w-full gap-[2px]" style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }}>
          {cells.map((on, i) => (
            <span key={i} className={cn("aspect-square rounded-[1px]", on ? "bg-sl-ink/90" : "bg-transparent")} />
          ))}
        </div>
        {/* محدّدات الموضع (finder patterns) — تمثيل تخطيطي */}
        <span className={cn(finder, "left-2 top-2")} aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-sl-ink" />
        </span>
        <span className={cn(finder, "right-2 top-2")} aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-sl-ink" />
        </span>
        <span className={cn(finder, "bottom-2 left-2")} aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-sl-ink" />
        </span>
        <span className="sl-grad-bg absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full" aria-hidden="true" />
      </div>
      <p className="text-center text-[11px] leading-5 text-sl-dim">{caption}</p>
    </div>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ChannelsLinkPage() {
  // WA-LINK-USER (2026-11-08): القايمة بتقرأ رموز المستخدم نفسه بس —
  // GET /api/channels/link-codes (user-scoped) بدل مسار الأدمن اللي كان
  // بيرجع 403 للمستخدم العادي. إصدار الرمز زي ما هو: POST /api/channels/link-code.
  const { data, loading, error, preview, refresh } = usePlatformData<LinkCodesPayload>(
    "dashboard",
    "/api/channels/link-codes",
    "GET"
  );

  const [provId, setProvId] = useState<string>("whatsapp");
  const [filter, setFilter] = useState<string>("all");
  // FIX-B2 — الرمز الصادر فعليًا من السيرفر (وليس ملفقًا محليًا)
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<{
    code: string;
    provider: string;
    expiresIn: number;
    deepLink: string;
    botUsername: string;
  } | null>(null);

  // V36: داتا حقيقية بس — المعاينة/الفشل = فراغ صادق (مفيش ?? DEMO)
  const isPreview = preview || Boolean(data?.preview);
  // ── تحصين: الرموز لازم مصفوفة فعلًا — أي شكل تاني (خريطة/عدد)
  // بيتسقط لفاضي بدل ما .filter/.map يوقعوا الصفحة.
  const codes: LinkCodeEntry[] = Array.isArray(data)
    ? (data as LinkCodeEntry[])
    : (Array.isArray(data?.codes) ? data.codes : []);
  const visible = filter === "all" ? codes : codes.filter((c) => String(c.provider ?? "").toLowerCase() === filter);

  const activeCount = codes.filter((c) => String(c.state ?? "").toLowerCase() === "active").length;
  const usedCount = codes.filter((c) => String(c.state ?? "").toLowerCase() === "used").length;
  const expiredCount = codes.length - activeCount - usedCount;

  const prov = providerOf(provId) ?? PROVIDERS[0];

  // ── إصدار رمز حقيقي: POST /api/channels/link-code عبر platform.call ──
  // السيرفر بيرفض بصدق (409) لو القناة مش مهيأة/الويب هوك مش مركّب،
  // و429 لو طلبت أكواد كتير (حد ١٠/ساعة). ممنوع أي تلفيق محلي.
  const generate = async () => {
    if (issuing) return;
    setIssuing(true);
    try {
      const res = (await selenaApi.rpc("platform.call", {
        service: "dashboard",
        path: "/api/channels/link-code",
        method: "POST",
        body: { provider: provId },
      })) as {
        preview?: boolean;
        ok?: boolean;
        status?: number;
        data?: {
          ok?: boolean;
          code?: string;
          provider?: string;
          expires_in?: number;
          deep_link?: string;
          bot_username?: string;
          error?: string;
          detail?: string;
        };
      };
      if (res?.preview) {
        // معاينة — مفيش رمز اتصدر: من غير أي ادعاء نجاح
        toast({
          title: "وضع معاينة — مفيش رمز اتصدر",
          description: "إصدار الرموز بيتم على سيرفر الإنتاج (POST /api/channels/link-code) — جرّبه هناك.",
        });
        return;
      }
      const d = res?.data;
      if (res?.ok && d?.ok && d.code) {
        setIssued({
          code: String(d.code),
          provider: String(d.provider ?? provId),
          expiresIn: Number(d.expires_in ?? 600),
          deepLink: typeof d.deep_link === "string" ? d.deep_link : "",
          botUsername: typeof d.bot_username === "string" ? d.bot_username : "",
        });
        toast({
          title: `رمز ربط ${prov.labelAr} اتصدر فعليًا 🔗`,
          description: `${d.code} — لمرة واحدة وصلاحيته ${Math.round((d.expires_in ?? 600) / 60)} دقايق.`,
        });
        refresh();
      } else {
        const msg = d?.error ?? d?.detail ?? `الباك-إند رجّع ${res?.status ?? "خطأ"}`;
        toast({ title: "السيرفر رفض إصدار الرمز", description: String(msg), variant: "destructive" });
      }
    } catch (err) {
      toast({
        title: "إصدار الرمز فشل",
        description: (err as Error).message ?? "مفيش اتصال — جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setIssuing(false);
    }
  };

  const copyCode = async (code: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        toast({ title: "الكود اتنسخ ✓", description: code });
        return;
      }
    } catch {
      /* نسخ يدوي */
    }
    toast({ title: "انسخ الكود يدويًا", description: code });
  };

  const chip = (id: string, label: string, icon?: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={filter === id}
      onClick={() => setFilter(id)}
      className={cn(
        "flex h-10 items-center gap-1.5 rounded-full border px-4 text-xs font-bold transition-colors",
        filter === id
          ? "border-violet-400/60 bg-violet-400/10 text-sl-ink"
          : "border-sl-line bg-sl-surface2 text-sl-dim hover:bg-white/5 hover:text-sl-ink"
      )}
    >
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      {label}
    </button>
  );

  return (
    <PageFrame
      title="القنوات"
      icon="📡"
      subtitle="اربط حسابك في واتساب أو تليجرام بسيلينا — رسائلك هناك توصل لمساعدك بنفس جلساتك"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={isPreview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات سريعة */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الرموز الصادرة" value={codes.length} hint="إجمالي رموز الربط" />
        <StatCard label="نشطة الآن" value={activeCount} tone="good" hint="في انتظار الربط" />
        <StatCard label="استُخدمت" value={usedCount} hint="ربط اكتمل" />
        <StatCard label="منتهية" value={expiredCount} tone={expiredCount > 0 ? "bad" : "default"} />
      </div>

      {loading ? (
        <PageSkeleton rows={4} />
      ) : (
        <>
          {/* اقتران قناة جديدة */}
          <SectionCard title="اقتران قناة جديدة">
            <div className="grid items-center gap-5 sm:grid-cols-[auto_1fr]">
              <QrPlaceholder
                seed={issued?.code ?? "SLN-PAIRING"}
                caption={issued ? `رمزك الصادر: ${issued.code} — ${issued.deepLink ? "الرابط تحت مربع الـQR" : "ابعت الكود من تطبيق القناة"} (مربع الـQR توضيحي)` : "مربع QR توضيحي — الرمز الحقيقي بيتصدر من الزرار وبيظهر جنب مربع الـQR"}
              />
              <div className="flex min-w-0 flex-col gap-3">
                <p className="text-xs leading-6 text-sl-dim">
                  اختار القناة، اضغط «إصدار رمز»، وابعت الكود من تطبيقك للبوت خلال ١٠ دقايق — الرموز
                  لمرة واحدة وبتربط حسابك أنت بس بجلساتك.
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="اختار القناة">
                  {PROVIDERS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={provId === p.id}
                      onClick={() => setProvId(p.id)}
                      className={cn(
                        "flex h-10 items-center gap-2 rounded-full border px-4 text-xs font-bold transition-colors",
                        provId === p.id
                          ? "border-violet-400/60 bg-violet-400/10 text-sl-ink"
                          : "border-sl-line bg-sl-surface2 text-sl-dim hover:bg-white/5 hover:text-sl-ink"
                      )}
                    >
                      <span aria-hidden="true">{p.icon}</span>
                      {p.labelAr}
                    </button>
                  ))}
                </div>
                <p className="rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2 text-[11px] leading-5 text-sl-dim">
                  {prov.howAr} — الكود شغال مرة واحدة وبينتهي تلقائيًا بعد ١٠ دقايق.
                </p>
                <Button
                  onClick={() => void generate()}
                  disabled={issuing}
                  className="h-11 gap-2 rounded-full px-6 sl-grad-bg text-white hover:opacity-90 disabled:opacity-60"
                  aria-label={`إصدار رمز ربط جديد لقناة ${prov.labelAr}`}
                >
                  <KeyRound className={cn("h-4 w-4", issuing && "animate-spin")} aria-hidden="true" />
                  {issuing ? "بيصدر من السيرفر…" : "إصدار رمز ربط جديد"}
                </Button>
                {/* الرمز الصادر فعليًا من السيرفر */}
                {issued ? (
                  <div className="flex flex-col gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <code dir="ltr" className="rounded-lg bg-black/30 px-3 py-1.5 font-mono text-base font-extrabold tracking-[0.15em] text-emerald-200">
                        {issued.code}
                      </code>
                      <span className="text-[11px] font-bold text-emerald-200">
                        {providerOf(issued.provider)?.labelAr ?? issued.provider} · صالح {Math.round(issued.expiresIn / 60)} دقيقة · لمرة واحدة
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyCode(issued.code)}
                        aria-label={`نسخ الرمز ${issued.code}`}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-emerald-300/40 text-emerald-200 transition-colors hover:bg-emerald-400/10"
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {issued.deepLink ? (
                      <a
                        href={issued.deepLink}
                        target="_blank"
                        rel="noreferrer"
                        dir="ltr"
                        className="truncate font-mono text-[11px] font-bold text-emerald-300 underline decoration-transparent hover:decoration-current"
                      >
                        {issued.deepLink}
                      </a>
                    ) : (
                      <p className="text-[11px] leading-5 text-emerald-200/80">
                        {prov.howAr} — الكود ده بيتقال في أول رسالة خلال ١٠ دقايق عشان يربط حسابك.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </SectionCard>

          {/* الرموز الصادرة */}
          <SectionCard
            title={`رموز الربط الصادرة (${visible.length})`}
            actions={
              <div className="flex flex-wrap gap-2">
                {chip("all", "الكل")}
                {chip("whatsapp", "واتساب", "💬")}
                {chip("telegram", "تليجرام", "✈️")}
              </div>
            }
          >
            {visible.length === 0 ? (
              <EmptyState
                icon="🔑"
                text="مفيش رموز ربط في الفلتر ده — أصدر رمزًا جديدًا من فوق وهيظهر هنا بحالته وانتهائه."
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {visible.map((c) => {
                  const p = providerOf(c.provider);
                  const st = stateInfo(c.state);
                  return (
                    <li
                      key={c.code}
                      className="flex flex-wrap items-center gap-3 rounded-2xl border border-sl-line bg-sl-surface2 p-3.5"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sl-line bg-sl-bg text-lg"
                      >
                        {p?.icon ?? "🔗"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <code
                            dir="ltr"
                            className="font-mono text-base font-extrabold tracking-[0.18em] text-sl-ink"
                          >
                            {c.code}
                          </code>
                          <button
                            type="button"
                            onClick={() => void copyCode(c.code)}
                            aria-label={`نسخ الرمز ${c.code}`}
                            title="نسخ الرمز"
                            className="flex h-10 w-10 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                          >
                            <Copy className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-5 text-sl-dim">
                          {p?.labelAr ?? c.provider ?? "قناة"} · المالك {c.user_masked ?? "—"} · صدر {timeAgo(c.created_at)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", st.cls)}>{st.labelAr}</span>
                        <span className="text-[11px] font-semibold tabular-nums text-sl-dim">{expiryInfo(c)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إزاي الربط بيشتغل؟</strong> كل رمز بيتولد لحسابك أنت وبيتبعت من
            تطبيق القناة (واتساب على رقم المنصة / بوت تليجرام) — أول رسالة بتحوّل الرمز لربط دائم بين
            حسابك الخارجي وجلسات سيلينا. الرموز لمرة واحدة، اللي انتهى من أكتر من ٢٤ ساعة بيتنضف تلقائيًا،
            والإدارة تقدر تبطل أي رمز نشط من لوحة التدقيق.
          </p>
        </>
      )}
    </PageFrame>
  );
}
