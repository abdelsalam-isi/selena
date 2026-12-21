// ═══════════════════════════════════════════════════════════════════
// صفحة ربط الحسابات (🔌) — V36-6c: تدفق رموز الربط الحقيقي.
//
//   • الحالة الحقيقية: GET /selena/api/connections (الاستحقاق/الباقة)
//     + GET /api/channels عبر platform.call (selena_platform.py:1187 —
//     هويات المتصل نفسه + حالة المنصات، endpoint للمستخدم مش أدمن).
//   • الربط: POST /selena/api/connections/link-code → هرمس
//     POST /api/channels/link-code (1285) بيرجّع كودًا لمرة واحدة
//     (١٠ دقايق) + deep_link للبوت — المستخدم بيبعته من تطبيقه
//     والربط بيتفع في هرمس فعليًا. المسار القديم (user-link الأدمني
//     المستحيل + TELEGRAM_BOT_TOKEN في بيئة الويب) اتشال.
//   • الفصل: POST /selena/api/connections/unlink → هرمس
//     DELETE /api/channels/{identity_id} (1437 — هوية المتصل نفسه).
//   • واتساب = Pro/Ultra (استحقاق السيرفر إجباري) · تيليجرام = للكل.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Lock, Loader2, MessageCircle, Send, Unplug, BadgeCheck,
  TriangleAlert, ArrowRight, KeyRound, Copy,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import {
  PageFrame, RefreshBtn, SectionCard, PageSkeleton, ErrorBanner, StatCard,
  EmptyState, PreviewNote, usePlatformData,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── عقد الـAPI ───────────────────────────────────────────────────
interface ProviderConnection {
  status: string; // connected | pending | disconnected | failed
  phone?: string | null;
  handle?: string | null;
  connectedAt?: string | null;
  meta?: Record<string, unknown> | null;
}

interface ConnectionsPayload {
  plan: string;
  whatsapp: {
    visible: boolean;
    entitlement: { allowed: boolean; reasonAr: string; minPlans: string[] };
    connection: ProviderConnection | null;
  };
  telegram: {
    visible: boolean;
    service: { available: boolean; missing: string[]; noteAr: string };
    connection: ProviderConnection | null;
  };
  environment: string; // production | sandbox
}

/** رد GET /api/channels (هرمس) — هويات المتصل + حالة المنصات */
interface MyIdentity {
  id: number;
  provider: string;
  status: string;
  external_account_id_masked?: string;
  display_name?: string;
  last_message_at?: number | null; // يونكس ثواني
  created_at?: number | null;
}
interface ChannelsMePayload {
  preview?: boolean;
  platforms?: {
    telegram?: {
      platform_configured?: boolean;
      gateway_running?: boolean;
      bot_username?: string;
      webhook_url?: string;
      receiver_mounted?: boolean;
    };
    whatsapp?: { platform_configured?: boolean; gateway_running?: boolean; paired?: boolean };
  };
  identities?: MyIdentity[];
  gateway?: { running?: boolean };
}

interface IssuedCode {
  provider: string;
  code: string;
  expiresIn: number;
  deepLink: string;
  botUsername: string;
}

const PLAN_AR: Record<string, string> = {
  free: "المجانية",
  plus: "Plus",
  pro: "Pro",
  trial: "تجربة مجانية",
  ultra: "Ultra",
};

// ─── مساعدات ──────────────────────────────────────────────────────
function fmtUnix(sec: number | null | undefined): string {
  const n = Number(sec ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const d = new Date(n * 1000);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("ar-EG", { dateStyle: "medium" });
}

function ConnBadge({ linked }: { linked: boolean }) {
  return linked ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
      مرتبط فعليًا
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
      غير مرتبط
    </span>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function IntegrationsPage() {
  const [payload, setPayload] = useState<ConnectionsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [waBusy, setWaBusy] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [inlineError, setInlineError] = useState<{ provider: string; message: string } | null>(null);

  const openPage = useSelena((s) => s.openPage);
  const user = useSelena((s) => s.user);

  // هويات المتصل الحقيقية + حالة المنصات — من هرمس مباشرة
  const {
    data: chans,
    loading: chansLoading,
    error: chansError,
    preview: chansPreview,
    refresh: chansRefresh,
  } = usePlatformData<ChannelsMePayload>("dashboard", "/api/channels", "GET");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/selena/api/connections", {
        cache: "no-store",
        credentials: "include",
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
      }
      setPayload((await res.json()) as ConnectionsPayload);
    } catch (err) {
      setPayload(null);
      setError((err as Error).message ?? "تعذر تحميل الوصلات");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // ── طلب رمز ربط حقيقي (POST /api/channels/link-code عبر سيلينا) ──
  const requestLinkCode = async (provider: "whatsapp" | "telegram") => {
    const setBusy = provider === "whatsapp" ? setWaBusy : setTgBusy;
    if ((provider === "whatsapp" ? waBusy : tgBusy)) return;
    setBusy(true);
    setInlineError(null);
    try {
      const res = await fetch("/selena/api/connections/link-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ provider }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        preview?: boolean;
        ok?: boolean;
        code?: string;
        provider?: string;
        expires_in?: number;
        deep_link?: string;
        bot_username?: string;
        messageAr?: string;
        error?: { message?: string };
      };
      if (d.preview) {
        toast({ title: "وضع معاينة — مفيش رمز اتصدر", description: d.messageAr ?? "" });
        return;
      }
      if (!res.ok || !d.ok || !d.code) {
        const msg = d.error?.message ?? `فشل إصدار الرمز (${res.status})`;
        setInlineError({ provider, message: msg });
        toast({ title: "بوابة القنوات رفضت إصدار الرمز", description: msg, variant: "destructive" });
        return;
      }
      setIssued({
        provider: String(d.provider ?? provider),
        code: String(d.code),
        expiresIn: Number(d.expires_in ?? 600),
        deepLink: typeof d.deep_link === "string" ? d.deep_link : "",
        botUsername: typeof d.bot_username === "string" ? d.bot_username : "",
      });
      toast({
        title: `رمز ربط ${provider === "whatsapp" ? "واتساب" : "تيليجرام"} اتصدر فعليًا 🔗`,
        description: `${d.code} — لمرة واحدة وصلاحيته ${Math.round(Number(d.expires_in ?? 600) / 60)} دقايق.`,
      });
    } catch {
      setInlineError({ provider, message: "مفيش اتصال بالسيرفر — جرّب تاني" });
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  // ── فصل حقيقي (DELETE /api/channels/{id} عبر سيلينا) ─────────────
  const unlink = async (provider: "whatsapp" | "telegram") => {
    if (unlinking) return;
    setUnlinking(provider);
    setInlineError(null);
    try {
      const res = await fetch("/selena/api/connections/unlink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ provider }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        preview?: boolean;
        ok?: boolean;
        unlinked?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (d.preview) {
        toast({ title: "وضع معاينة — مفيش فصل", description: d.messageAr ?? "" });
        return;
      }
      if (!res.ok || !d.ok) {
        const msg = d.error?.message ?? `تعذر الفصل (${res.status})`;
        setInlineError({ provider, message: msg });
        toast({ title: "تعذر الفصل", description: msg, variant: "destructive" });
        return;
      }
      toast({
        title: provider === "whatsapp" ? "واتساب اتفصل فعليًا" : "تيليجرام اتفصل فعليًا",
        description: d.messageAr ?? "",
      });
      setIssued(null);
      chansRefresh();
      await load();
    } catch {
      setInlineError({ provider, message: "مفيش اتصال بالسيرفر — جرّب تاني" });
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setUnlinking(null);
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

  // ── مشتقات ──────────────────────────────────────────────────────
  const waEnt = payload?.whatsapp.entitlement;
  const waLocked = waEnt ? !waEnt.allowed : false;
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";

  const identities = Array.isArray(chans?.identities) ? chans.identities : [];
  const waIds = identities.filter((i) => String(i.provider ?? "").toLowerCase() === "whatsapp");
  const tgIds = identities.filter((i) => String(i.provider ?? "").toLowerCase() === "telegram");
  const tgPlatform = chans?.platforms?.telegram;

  const planLabel = PLAN_AR[payload?.plan ?? user?.plan ?? "free"] ?? (payload?.plan ?? "—");
  const isProduction = payload?.environment === "production";

  // هوية الربط المعروضة (أول هوية لكل مزوّد)
  const renderIdentity = (ident: MyIdentity, provider: "whatsapp" | "telegram") => (
    <div key={ident.id} className="rounded-2xl border border-sl-line bg-sl-surface2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-sl-ink">
            {provider === "whatsapp" ? (
              <MessageCircle className="me-1 inline h-4 w-4 text-emerald-300" aria-hidden="true" />
            ) : (
              <Send className="me-1 inline h-4 w-4 text-violet-300" aria-hidden="true" />
            )}
            الحساب المرتبط:{" "}
            <span dir="ltr" className="font-mono tabular-nums">
              {ident.external_account_id_masked ?? "—"}
            </span>
          </p>
          <p className="mt-1 text-[11px] leading-5 text-sl-dim">
            {ident.display_name ? `${ident.display_name} · ` : ""}مرتبط من {fmtUnix(ident.created_at)}
            {ident.last_message_at ? ` · آخر رسالة ${fmtUnix(ident.last_message_at)}` : ""}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={unlinking === provider}
          onClick={() => void unlink(provider)}
          className="h-11 gap-1.5 rounded-xl border-red-300/40 bg-transparent px-4 text-xs font-bold text-red-200 hover:bg-red-400/10"
          aria-label={`فصل ${provider === "whatsapp" ? "واتساب" : "تيليجرام"}`}
        >
          {unlinking === provider ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Unplug className="h-4 w-4" aria-hidden="true" />
          )}
          فصل
        </Button>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-sl-dim">
        الفصل بيمسح الهوية من بوابة القنوات فعليًا (ودا كمان متاح من جوه المحادثة بأمر «فك الربط» / /unlink).
      </p>
    </div>
  );

  // ── صندوق الرمز الصادر فعليًا ────────────────────────────────────
  const issuedBox = issued ? (
    <div className="mt-3 flex flex-col gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <KeyRound className="h-4 w-4 text-emerald-300" aria-hidden="true" />
        <p className="text-xs font-extrabold text-emerald-200">
          رمز ربط {issued.provider === "whatsapp" ? "واتساب" : "تيليجرام"} صدر فعليًا من السيرفر:
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code dir="ltr" className="rounded-lg bg-black/30 px-3 py-1.5 font-mono text-base font-extrabold tracking-[0.15em] text-emerald-200">
          {issued.code}
        </code>
        <span className="text-[11px] font-bold text-emerald-200">
          لمرة واحدة · صالح {Math.round(issued.expiresIn / 60)} دقايق
        </span>
        <button
          type="button"
          onClick={() => void copyCode(issued.code)}
          aria-label={`نسخ الرمز ${issued.code}`}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-emerald-300/40 text-emerald-200 transition-colors hover:bg-emerald-400/10"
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
      ) : null}
      <p className="text-[11px] leading-5 text-emerald-200/90">
        {issued.provider === "whatsapp"
          ? "ابعت الكود ده في رسالة لرقم المنصة على واتساب خلال ١٠ دقايق — أول رسالة بتحوّله لربط دائم بحسابك."
          : issued.botUsername
            ? `ابعت /start ${issued.code} للبوت @${issued.botUsername} من تطبيق تيليجرام — أو افتح الرابط فوق مباشرة.`
            : `ابعت الكود ${issued.code} للبوت من تطبيق تيليجرام خلال ١٠ دقايق.`}
      </p>
    </div>
  ) : null;

  return (
    <PageFrame
      title="ربط الحسابات"
      icon="🔌"
      subtitle="اربط واتساب وتيليجرام بحسابك — برموز ربط لمرة واحدة من بوابة القنوات الحقيقية"
      actions={<RefreshBtn onClick={() => { void load(); chansRefresh(); }} loading={loading || chansLoading} />}
    >
      <PreviewNote show={chansPreview} />
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}

      {loading && !payload ? (
        <PageSkeleton rows={4} />
      ) : !payload ? (
        <ErrorBanner error="مفيش بيانات — حدّث الصفحة" onRetry={() => void load()} />
      ) : (
        <>
          {/* شارات الباقة والبيئة */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="باقتك"
              value={planLabel}
              hint={user?.paying ? "اشتراك مدفوع" : undefined}
              tone={payload.plan === "pro" || payload.plan === "ultra" ? "good" : "default"}
            />
            <StatCard
              label="هويات مرتبطة فعليًا"
              value={identities.length}
              hint="من بوابة القنوات"
              tone={identities.length > 0 ? "good" : "default"}
            />
            <StatCard
              label="واتساب"
              value={waLocked ? "مقفول بالباقة" : waIds.length ? "مرتبط" : "متاح للربط"}
              tone={waIds.length ? "good" : waLocked ? "default" : "default"}
            />
            <StatCard
              label="تيليجرام"
              value={tgIds.length ? "مرتبط" : tgPlatform?.platform_configured ? "متاح للربط" : "غير مهيأ"}
              tone={tgIds.length ? "good" : "default"}
            />
          </div>

          {/* شريط البيئة (صادق — من السيرفر) */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold",
                isProduction
                  ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
                  : "border-amber-400/40 bg-amber-400/10 text-amber-300"
              )}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
              البيئة: {isProduction ? "الإنتاج" : "السندبوكس (معاينة)"}
            </span>
            {waEnt?.minPlans?.length ? (
              <span className="rounded-full border border-sl-line bg-sl-surface2 px-3 py-1 text-[11px] font-bold text-sl-dim">
                واتساب: باقات {waEnt.minPlans.map((p) => PLAN_AR[p] ?? p).join(" / ")}
              </span>
            ) : null}
          </div>

          {/* خطأ قراءة الهويات الحقيقية — صادق من غير أي تلفيق */}
          {chansError ? (
            <div className="mt-3">
              <ErrorBanner
                error={`تعذر قراءة هوياتك من بوابة القنوات: ${chansError}`}
                onRetry={chansRefresh}
              />
            </div>
          ) : null}

          {/* ═══ كارت واتساب ═══ */}
          <SectionCard
            title="واتساب"
            desc="اطلب رمز ربط وابعته لرقم المنصة من تطبيقك — سيلينا بترسل وبتستقبل منك فعليًا"
            actions={<ConnBadge linked={waIds.length > 0} />}
          >
            {waIds.length > 0 ? (
              <>
                {waIds.map((i) => renderIdentity(i, "whatsapp"))}
                {issued?.provider === "whatsapp" ? issuedBox : null}
              </>
            ) : waLocked ? (
              /* مقفول — السبب من الباك-إند حرفيًا */
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
                <p className="flex items-start gap-2 text-sm font-bold leading-6 text-amber-200">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {waEnt?.reasonAr || "ربط واتساب متاح لباقتي Pro و Ultra."}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    disabled
                    className="h-11 min-w-[140px] gap-1.5 rounded-xl bg-white/10 text-xs font-bold text-sl-dim"
                    aria-label="ربط واتساب مقفول"
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    الربط مقفول
                  </Button>
                  <Button
                    onClick={() => openPage("subscriptions")}
                    className="h-11 gap-1.5 rounded-xl sl-grad-bg px-4 text-xs font-extrabold text-white hover:opacity-90"
                    aria-label="افتح صفحة الاشتراكات"
                  >
                    طوّر باقتك
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-xs leading-6 text-sl-dim">
                  اضغط «اطلب رمز ربط واتساب» — السيرفر بيبعت كود لمرة واحدة (١٠ دقايق).
                  ابعت الكود في رسالة لرقم المنصة على واتساب والربط بيتفع فعليًا في بوابة القنوات.
                </p>
                <Button
                  disabled={waBusy}
                  onClick={() => void requestLinkCode("whatsapp")}
                  className="h-11 w-fit gap-1.5 rounded-xl sl-grad-bg px-5 text-xs font-extrabold text-white hover:opacity-90"
                  aria-label="اطلب رمز ربط واتساب"
                >
                  {waBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      بيتصدر من السيرفر…
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      اطلب رمز ربط واتساب
                    </>
                  )}
                </Button>
                {issued?.provider === "whatsapp" ? issuedBox : null}
                {inlineError?.provider === "whatsapp" ? (
                  <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-semibold leading-5 text-red-200">
                    {inlineError.message}
                  </p>
                ) : null}
              </div>
            )}
          </SectionCard>

          {/* ═══ كارت تيليجرام ═══ */}
          <SectionCard
            title="تيليجرام"
            desc="اطلب رمز ربط وابعته للبوت — متاح لكل الباقات"
            actions={<ConnBadge linked={tgIds.length > 0} />}
          >
            {tgIds.length > 0 ? (
              <>
                {tgIds.map((i) => renderIdentity(i, "telegram"))}
                {issued?.provider === "telegram" ? issuedBox : null}
              </>
            ) : (
              <div className="flex flex-col gap-3">
                {/* حالة المنصة الحقيقية من هرمس */}
                {tgPlatform ? (
                  tgPlatform.platform_configured ? (
                    <p className="flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-bold text-emerald-200">
                      <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
                      خدمة تيليجرام شغالة على المنصة
                      {tgPlatform.bot_username ? (
                        <span dir="ltr" className="font-mono">@{tgPlatform.bot_username}</span>
                      ) : null}
                    </p>
                  ) : (
                    <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
                      <p className="flex items-start gap-2 text-xs font-bold leading-6 text-amber-200">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        بوابة تيليجرام لسه مش مهيأة على السيرفر — طلب الرمز هيترفض برسالة
                        صادقة من البوابة لما تحاول.
                      </p>
                    </div>
                  )
                ) : null}

                <p className="text-xs leading-6 text-sl-dim">
                  اضغط «اطلب رمز ربط تيليجرام» — السيرفر بيبعت كودًا لمرة واحدة مع رابط مباشر
                  للبوت. افتح الرابط (أو ابعت /start بالكود) والربط بيتفع فعليًا.
                </p>
                <Button
                  disabled={tgBusy}
                  onClick={() => void requestLinkCode("telegram")}
                  className="h-11 w-fit gap-1.5 rounded-xl sl-grad-bg px-5 text-xs font-extrabold text-white hover:opacity-90"
                  aria-label="اطلب رمز ربط تيليجرام"
                >
                  {tgBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      بيتصدر من السيرفر…
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      اطلب رمز ربط تيليجرام
                    </>
                  )}
                </Button>
                {issued?.provider === "telegram" ? issuedBox : null}
                {inlineError?.provider === "telegram" ? (
                  <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-semibold leading-5 text-red-200">
                    {inlineError.message}
                  </p>
                ) : null}
              </div>
            )}
          </SectionCard>

          {/* فراغ صادق لو مفيش هويات خالص */}
          {!chansError && !chansLoading && identities.length === 0 && !issued ? (
            <EmptyState
              icon="🔌"
              text="مفيش حسابات مرتبطة دلوقتي — اطلب رمز ربط من فوق وهتلاقي حسابك هنا أول ما تبعته."
            />
          ) : null}

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">ملاحظة أمينة:</strong> الربط الحقيقي بيتفع أول ما تبعت
            الكود من تطبيق القناة — هويتك المرتبطة فوق بتتقرا من بوابة القنوات مباشرة. واتساب متاح
            لباقتي <strong className="text-sl-ink">Pro و Ultra</strong> وتيليجرام متاح للكل
            {isAdmin ? " — ولك صلاحية الإدارة، الاستحقاق مفتوح ليك" : ""}. فك الربط متاح كمان من
            جوه المحادثة بأمر «فك الربط».
          </p>
        </>
      )}
    </PageFrame>
  );
}
