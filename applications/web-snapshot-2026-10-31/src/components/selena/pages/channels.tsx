// ═══════════════════════════════════════════════════════════════════
// صفحة قنوات الأدمن (📡) — V36-6c: إعادة بناء على شكل الرد الحقيقي.
//
// المصدر الحقيقي: GET /api/admin/channels/whatsapp (hermes_cli/
// selena_channels_whatsapp.py:2747 «admin_whatsapp_status») — بيرجّع
// **كائن حالة واحد** للبوابة (مش مصفوفة قنوات):
//   {webhook_url, verify_token, access_token_set, phone_number_id,
//    waba_id, waba_id_set, app_secret_set, configured, ready,
//    linked_identities, inbound_messages, last_inbound_at,
//    graph_version, reminders{pending,sent}, groups{…}, provider}
// الصفحة القديمة كانت تتوقع {channels:[{phone,connected,…}]} → كانت
// تعرض «مفيش قنوات مسجلة» و0/0/0/0 رغم ٢٤ هوية حية في الإنتاج.
//
// «إعادة الاتصال» اتشالت: مفيش مسار أدمن حقيقي للاختبار/إعادة وصل
// واتساب (البديل الوحيد POST بيحفظ access_token/phone_number_id —
// ده حفظ credentials مش test). ربط المستخدمين الحقيقي = رموز الربط
// (صفحة رموز الربط / channels-link — نفس تدفق الإنتاج).
//
// تيليجرام: GET /api/admin/channels/telegram/status موجود فعلاً لكنه
// superadmin-only في هرمس (_require_role((superadmin",))) — الأدمن
// العادي بياخد 403 → قسم صادق «يتطلب مشرفًا عامًا»، والسوبر أدمن
// بيشوف البوت/الويب هوك/الإحصائيات الحقيقية.
//
// W2-C (2026-10-19) — إتمام تدفّق تهيئة الـQR: الزرار القديم «بدء تهيئة»
// كان بيبدأ pairing session في هرمس ويموت هناك (سيلينا كانت بتعمل
// proxy لـ start/status/cancel بس — مفيش apply). دلوقتي الصفحة بتعمل
// التدفق الكامل: بدء (POST .../onboarding/start) ← متابعة واحدة
// (GET .../onboarding/{pairing_id}) ← عرض بيانات الاقتران/الرابط ←
// «تفعيل» (POST /selena/api/channels/onboarding/apply → هرمس
// messaging.py:625/775) اللي بيحفظ .env + يفعّل المنصة + بيعيد تشغيل
// البوابة. ملاحظة أمانة: تدفق الـQR ده لجسر واتساب المحلي (plugin)
// وبوت تيليجرام — منفصل عن بوابة Cloud API المعروضة فوق.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, Check, Copy, ExternalLink, KeyRound, MessageCircle, PlugZap, QrCode, RotateCw, Send, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import {
  DataRow,
  EmptyState,
  ErrorBanner,
  PageFrame,
  PageSkeleton,
  PreviewNote,
  RefreshBtn,
  SectionCard,
  StatCard,
  StatusBadge,
  usePlatformData,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية (من snapshot هرمس نفسه) ─────────────────────
/** رد GET /api/admin/channels/whatsapp — selena_channels_whatsapp.py:2798 */
interface WaStatus {
  preview?: boolean;
  provider?: string;
  webhook_url?: string;
  verify_token?: string;
  access_token_set?: boolean;
  access_token_fp?: string | null;
  phone_number_id?: string | null;
  waba_id?: string | null;
  waba_id_set?: boolean;
  app_secret_set?: boolean;
  configured?: boolean;
  ready?: boolean;
  linked_identities?: number;
  inbound_messages?: number;
  last_inbound_at?: number; // يونكس ثواني (0 = مفيش رسايل لسه)
  graph_version?: string;
  reminders?: { pending?: number; sent?: number };
  groups?: {
    intake?: string;
    mention_gating?: boolean;
    reply_routing?: string;
    reply_to_bot_detection?: string;
    live_verified?: string;
    note?: string;
  };
}

/** رد GET /api/admin/channels/telegram/status — selena_channels.py:2159 */
interface TgStatus {
  preview?: boolean;
  configured?: boolean;
  configured_env_var?: string;
  webhook_path?: string;
  bot?: { id?: number; username?: string; first_name?: string } | null;
  webhook?: {
    url?: string | null;
    matches_our_path?: boolean;
    pending_update_count?: number;
    last_error_message?: string | null;
    error?: string;
  } | null;
  stats?: {
    linked_users?: number;
    messages_total?: number;
    audit_events_24h?: number;
    active_session_mappings?: number;
    error?: string;
  };
  error?: string | null;
}

// ─── أدوات مساعدة ─────────────────────────────────────────────────
/** يونكس ثواني → تاريخ عربي منسّق (أو نص أمين لو 0/فاضي) */
function fmtUnix(sec: number | null | undefined): string {
  const n = Number(sec ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "لسه مفيش رسايل واردة";
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
}

/** تقنيع توكن/معرّف حساس للعرض (القيمة الكاملة متاحة للنسخ للأدمن) */
function maskSecret(v: string | null | undefined): string {
  const s = String(v ?? "").trim();
  if (!s) return "غير مضبوط";
  if (s.length <= 6) return `${s.slice(0, 1)}•••`;
  return `${s.slice(0, 4)}•••${s.slice(-3)}`;
}

/** نسخ قيمة للحافظة بتوست صادق */
async function copyText(value: string, okTitle: string) {
  if (!value) {
    toast({ title: "مفيش قيمة تتنسخ — القيمة مش مضبوطة على السيرفر" });
    return;
  }
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(value);
      toast({ title: okTitle });
    } else {
      toast({ title: "النسخ مش متاح هنا", description: "انسخ القيمة يدويًا", variant: "destructive" });
    }
  } catch {
    toast({ title: "النسخ فشل", description: "انسخ القيمة يدويًا", variant: "destructive" });
  }
}

/** صف قيمة لاتينية (dir=ltr) أو بديل «غير مضبوط» */
function LtrValue({ v, mono = true }: { v: string | null | undefined; mono?: boolean }) {
  const s = String(v ?? "").trim();
  if (!s) return <span className="text-[11px] text-sl-dim">غير مضبوط</span>;
  return (
    <span dir="ltr" className={cn("text-[11px] text-sl-ink", mono && "font-mono")}>
      {s}
    </span>
  );
}

// ─── تهيئة QR (W2-C) — الأشكال الحقيقية من هرمس ────────────────────
/** رد POST/GET /api/messaging/whatsapp/onboarding/… — messaging.py:582-663
 *  + web_server_messaging.py:361-362 (_whatsapp_onboarding_payload). */
interface WaObPayload {
  pairing_id?: string;
  /** starting|installing|waiting|connected|error|expired|cancelled */
  status?: string;
  qr_payload?: string | null;
  expires_at?: string;
  mode?: string;
  allowed_users?: string;
  account_id?: string | null;
  account_name?: string | null;
  account_phone?: string | null;
  error?: string | null;
}

/** رد POST /api/messaging/telegram/onboarding/start — messaging.py:713-733. */
interface TgObStart {
  pairing_id?: string;
  suggested_username?: string;
  deep_link?: string;
  qr_payload?: string;
  expires_at?: string;
}

/** رد GET /api/messaging/telegram/onboarding/{id} — messaging.py:736-772
 *  (waiting | ready — ready بيرجع bot_username/owner_user_id). */
interface TgObStatus {
  status?: string;
  expires_at?: string;
  bot_username?: string;
  owner_user_id?: string;
}

/** رد apply للمنصتين — messaging.py:653, 809-812. */
interface ObApplyResult {
  ok?: boolean;
  platform?: string;
  bot_username?: string;
  needs_restart?: boolean;
  restart_started?: boolean;
  restart_error?: string | null;
}

/** جلسة اقتران حية واحدة في الصفحة (واتساب أو تيليجرام). */
type ObPlatform = "whatsapp" | "telegram";
type ObPhase = "starting" | "waiting" | "connected" | "applying";
interface ObSession {
  platform: ObPlatform;
  pairingId: string;
  phase: ObPhase;
  expiresAt: string | null;
  qrPayload: string | null;
  /** واتساب */
  waStatus?: string;
  mode?: string;
  allowedUsers?: string;
  accountPhone?: string | null;
  accountName?: string | null;
  accountId?: string | null;
  /** تيليجرام */
  deepLink?: string | null;
  botUsername?: string | null;
  ownerUserId?: string | null;
}

/** استخراج نص الخطأ من أي شكل رد (هرمس {detail} أو سيلينا {error:{message}}). */
function hermesDetail(d: unknown, status: number): string {
  const o = (d ?? {}) as { detail?: unknown; error?: { message?: unknown }; message?: unknown };
  const txt = String(o.detail ?? o.error?.message ?? o.message ?? "").trim();
  const fallback =
    status === 404 ? "جلسة التهيئة مش موجودة (غالبًا انتهت) — ابدأ تهيئة جديدة"
    : status === 410 ? "جلسة التهيئة انتهت أو اتكلايمت — ابدأ تهيئة جديدة"
    : status === 409 ? "التهيئة لسه مش جاهزة للتفعيل — استنى حالة «متصل/جاهز» الأول"
    : status === 403 ? "الفعل ده للإدارة بس"
    : status === 400 ? "طلب غير صالح"
    : status === 502 || status === 504 ? "تعذر الوصول لبوابة هيرمس"
    : `فشل النداء (${status})`;
  // أمانة كاملة: الترجمة العربية أولًا + النص الأصلي من البوابة لو موجود.
  return txt && txt !== fallback ? `${fallback} — ${txt}` : fallback;
}

/** خطأ جسر واتساب (record.error من الجسر نفسه). */
function hermesErrText(raw: unknown): string {
  const t = String(raw ?? "").trim();
  return t ? `فشل اقتران واتساب — وصل من الجسر: ${t}` : "فشل اقتران واتساب من غير تفاصيل من الجسر";
}

/** تسميات حالة واتساب بالعربي (من هرمس: starting/installing/waiting/…). */
function waStatusLabel(s: string | undefined): string {
  switch (s) {
    case "starting": return "بيبدأ الجسر";
    case "installing": return "بيجهّز اعتماديات الجسر";
    case "waiting": return "في انتظار المسح";
    case "connected": return "متصل";
    case "error": return "خطأ";
    case "expired": return "منتهية";
    case "cancelled": return "ملغاة";
    default: return "بيبدأ";
  }
}

/** تسمية مرحلة الجلسة الحالية. */
function obPhaseAr(ob: ObSession): string {
  if (ob.phase === "starting") return "بيبدأ";
  if (ob.phase === "applying") return "بيفعّل";
  if (ob.platform === "whatsapp") return ob.phase === "connected" ? "متصل" : waStatusLabel(ob.waStatus);
  return ob.phase === "connected" ? "جاهز" : "في انتظار التأكيد";
}

/** عدّاد صلاحية الجلسة بالعربي (~١٠ دقايق من هرمس). */
function expiryAr(expiresAt: string | null | undefined, now: number): string {
  const ms = expiresAt ? Date.parse(expiresAt) - now : NaN;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "انتهت الصلاحية";
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `تنتهي بعد ${m} دقيقة`;
  return `تنتهي بعد ${Math.floor(m / 60)} ساعة و${m % 60} دقيقة`;
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ChannelsAdminPage() {
  const [chBusy, setChBusy] = useState<string | null>(null);
  const chAction = async (key: string, url: string, method: string, body?: unknown) => {
    setChBusy(key);
    try {
      const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(String((d as { error?: { message?: string } })?.error?.message ?? `فشل (${res.status})`));
      toast({ title: "تم" });
      refresh();
    } catch (e) {
      toast({ title: "فشل الإجراء", description: (e as Error).message, variant: "destructive" });
    } finally { setChBusy(null); }
  };

  const openPage = useSelena((s) => s.openPage);

  // واتساب: متاح للأدمن + السوبر أدمن (هرمس بيسمح بالاثنين)
  const { data: wa, loading, error, preview, refresh } = usePlatformData<WaStatus>(
    "dashboard",
    "/api/admin/channels/whatsapp",
    "GET"
  );

  // تيليجرام: superadmin-only في هرمس — الأدمن العادي بياخد 403 صادق
  const tg = usePlatformData<TgStatus>("dashboard", "/api/admin/channels/telegram/status", "GET");
  const tgNeedsSuper = Boolean(tg.error && tg.error.includes("403"));

  // ── W2-C: حالة جلسة تهيئة QR حية واحدة (مفيش داتا ملفقة — كله من هرمس) ──
  const [ob, setOb] = useState<ObSession | null>(null);
  const [obErr, setObErr] = useState<string | null>(null);
  const [obDone, setObDone] = useState<string | null>(null);
  const [obPollNote, setObPollNote] = useState<string | null>(null);
  const [tgIds, setTgIds] = useState<string[]>([]);
  const [tgNewId, setTgNewId] = useState("");
  const [nowMs, setNowMs] = useState(Date.now());

  const obTerminal = (msg: string) => {
    setObErr(msg);
    setOb(null);
    setObPollNote(null);
    setTgIds([]);
    setTgNewId("");
  };

  // بدء جلسة اقتران: POST /selena/api/channels/{platform}/onboarding/start
  // (بروكسي موجود) → هرمس يفتح thread اقتران (واتساب) أو خدمة الاستضافة
  // (تيليجرام) ويرجّع pairing_id + بيانات الرابط/QR.
  const obStart = async (platform: ObPlatform) => {
    if (ob) return; // فيه جلسة شغالة — أمانة: مش بنفتح اتنين ورا بعض
    setObErr(null);
    setObDone(null);
    setObPollNote(null);
    setTgIds([]);
    setTgNewId("");
    setOb({ platform, pairingId: "", phase: "starting", expiresAt: null, qrPayload: null });
    try {
      const res = await fetch(`/selena/api/channels/${platform}/onboarding/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // هوية سيلينا أولًا (SELENA-FIRST) — اسم البوت اللي هيظهر في تيليجرام.
        body: JSON.stringify(platform === "telegram" ? { bot_name: "Selena" } : {}),
      });
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(hermesDetail(d, res.status));
      if (platform === "whatsapp") {
        const p = d as unknown as WaObPayload;
        if (!p.pairing_id) throw new Error(hermesDetail(d, res.status));
        if (p.status === "error") { obTerminal(hermesErrText(p.error)); return; }
        if (p.status === "expired") { obTerminal("جلسة الاقتران انتهت فورًا — ابدأ تهيئة جديدة"); return; }
        setOb({
          platform, pairingId: p.pairing_id,
          phase: p.status === "connected" ? "connected" : "waiting",
          waStatus: p.status, qrPayload: p.qr_payload ?? null, expiresAt: p.expires_at ?? null,
          mode: p.mode, allowedUsers: p.allowed_users,
          accountPhone: p.account_phone ?? null, accountName: p.account_name ?? null, accountId: p.account_id ?? null,
        });
      } else {
        const p = d as unknown as TgObStart;
        if (!p.pairing_id) throw new Error(hermesDetail(d, res.status));
        setOb({
          platform, pairingId: p.pairing_id, phase: "waiting",
          qrPayload: p.qr_payload ?? null, deepLink: p.deep_link ?? null, expiresAt: p.expires_at ?? null,
        });
      }
      setNowMs(Date.now());
    } catch (e) {
      obTerminal((e as Error).message || "فشل بدء التهيئة");
    }
  };

  // متابعة الحالة — آلية واحدة بس (سلسلة setTimeout طول ما الجلسة في
  // الانتظار؛ بتتوقف عند متصل/جاهز أو أي حالة نهائية). مفيش interval
  // مكرر في الصفحة.
  useEffect(() => {
    if (!ob || ob.phase !== "waiting" || !ob.pairingId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const expiresMs = ob.expiresAt ? Date.parse(ob.expiresAt) : NaN;

    const finish = (msg: string) => {
      setObErr(msg);
      setOb(null);
      setObPollNote(null);
      setTgIds([]);
      setTgNewId("");
    };

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/selena/api/channels/${ob.platform}/onboarding/${encodeURIComponent(ob.pairingId)}`, { cache: "no-store" });
        const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (cancelled) return;
        setNowMs(Date.now());
        if (!res.ok) {
          if (res.status === 404 || res.status === 410) { finish(hermesDetail(d, res.status)); return; }
          // خطأ عابر (مثلًا 502 من البروكسي) — الجلسة لسه في هرمس، بنعيد.
          setObPollNote(`تعذّر مؤقت في المتابعة — بنعيد المحاولة (${hermesDetail(d, res.status)})`);
          timer = setTimeout(poll, 4000);
          return;
        }
        setObPollNote(null);
        if (Number.isFinite(expiresMs) && Date.now() >= expiresMs) {
          finish("انتهت صلاحية جلسة الاقتران — ابدأ تهيئة جديدة");
          return;
        }
        if (ob.platform === "whatsapp") {
          const p = d as unknown as WaObPayload;
          const st = String(p.status ?? "");
          if (st === "connected") {
            // الجسر وصل — الزرار «تفعيل» بس اللي بيكمل (مفيش تفعيل تلقائي).
            setOb((cur) => cur && cur.platform === "whatsapp" ? {
              ...cur, phase: "connected", waStatus: "connected",
              qrPayload: p.qr_payload ?? cur.qrPayload,
              accountPhone: p.account_phone ?? null, accountName: p.account_name ?? null, accountId: p.account_id ?? null,
              mode: p.mode ?? cur.mode, allowedUsers: p.allowed_users ?? cur.allowedUsers,
            } : cur);
            return;
          }
          if (st === "error" || st === "expired" || st === "cancelled") {
            finish(st === "error" ? hermesErrText(p.error) : "جلسة الاقتران انتهت/اتلغت — ابدأ تهيئة جديدة");
            return;
          }
          // starting/installing/waiting — كمّل متابعة وحدّث بيانات الاقتران لو اتغيرت.
          setOb((cur) => (cur && cur.platform === "whatsapp" && cur.phase === "waiting"
            ? { ...cur, waStatus: st || cur.waStatus, qrPayload: p.qr_payload ?? cur.qrPayload }
            : cur));
          return;
        }
        const p = d as unknown as TgObStatus;
        if (String(p.status ?? "") === "ready") {
          const owner = String(p.owner_user_id ?? "").trim();
          if (/^\d{1,32}$/.test(owner)) setTgIds([owner]);
          setOb((cur) => cur && cur.platform === "telegram" ? {
            ...cur, phase: "connected", botUsername: p.bot_username ?? null, ownerUserId: owner || null,
          } : cur);
          return;
        }
        setOb((cur) => (cur && cur.platform === "telegram" && cur.phase === "waiting"
          ? { ...cur, expiresAt: p.expires_at ?? cur.expiresAt }
          : cur));
      } catch {
        if (cancelled) return;
        setObPollNote("تعذّر مؤقت في المتابعة — بنعيد المحاولة");
        timer = setTimeout(poll, 4000);
      }
    };

    timer = setTimeout(poll, 2000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // نعمل سلسلة المتابعة على هوية الجلسة نفسها (ob) — كل تحديث بيعمل
    // جلسة جديدة فيعيد تشغيل الأثر بشكل نظيف.
  }, [ob]);

  // إضافة معرّف مستخدم تيليجرام مسموح (أرقام بس — زي هرمس بالظبط).
  const addTgId = () => {
    const v = tgNewId.trim();
    if (!/^\d{1,32}$/.test(v)) { setObErr("معرّف مستخدم تيليجرام لازم يكون أرقام بس"); return; }
    setObErr(null);
    setTgIds((ids) => (ids.includes(v) ? ids : [...ids, v]));
    setTgNewId("");
  };

  // التفعيل: POST /selena/api/channels/onboarding/apply (W2-C) → هرمس
  // يحفظ .env (WHATSAPP_MODE/DM_POLICY/… أو TELEGRAM_BOT_TOKEN/…) + يفعّل
  // المنصة + يبيعيد تشغيل البوابة.
  const obApply = async () => {
    if (!ob || ob.phase !== "connected") return;
    if (ob.platform === "telegram" && tgIds.length === 0) {
      setObErr("لازم معرّف مستخدم تيليجرام رقمي واحد على الأقل قبل التفعيل");
      return;
    }
    setObErr(null);
    setOb({ ...ob, phase: "applying" });
    const platAr = ob.platform === "whatsapp" ? "واتساب" : "تيليجرام";
    try {
      const payload: Record<string, unknown> = { platform: ob.platform, pairingId: ob.pairingId };
      if (ob.platform === "whatsapp") {
        if (ob.mode) payload.mode = ob.mode;
        if (ob.allowedUsers) payload.allowedUsers = ob.allowedUsers;
      } else {
        payload.allowedUserIds = tgIds;
      }
      const res = await fetch("/selena/api/channels/onboarding/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(hermesDetail(d, res.status));
      const r = d as unknown as ObApplyResult;
      const bot = ob.platform === "telegram" && r.bot_username ? ` (@${r.bot_username})` : "";
      const msg = r.restart_started
        ? `${platAr} اتفعّل وحُفظت الإعدادات ✓${bot} — بوابة هيرمس بتُعيد التشغيل دلوقتي؛ استنى ثواني قبل أول رسالة.`
        : `${platAr} اتفعّل وحُفظت الإعدادات ✓${bot} — بس إعادة تشغيل البوابة ما بدأتش${r.restart_error ? ` (${r.restart_error})` : ""} — استخدم زر «إعادة تشغيل البوابة» فوق.`;
      setObDone(msg);
      setOb(null);
      setTgIds([]);
      setTgNewId("");
      toast({ title: "تم التفعيل", description: msg });
      refresh();
      tg.refresh();
    } catch (e) {
      const m = (e as Error).message || "فشل التفعيل";
      setObErr(m);
      // الجلسة لسه موجودة في هرمس (409 = لسه مش جاهزة) — رجّع زر التفعيل.
      setOb((cur) => (cur ? { ...cur, phase: "connected" } : cur));
      toast({ title: "فشل التفعيل", description: m, variant: "destructive" });
    }
  };

  // إلغاء الجلسة: DELETE .../onboarding/{pairingId} (بروكسي موجود) —
  // التنظيف المحلي بيكسب لو النداء فشل؛ هرمس بينضّف بالصلاحية برضه.
  const obCancel = async () => {
    if (!ob || ob.phase === "applying") return;
    const { platform, pairingId } = ob;
    setOb(null);
    setObErr(null);
    setObPollNote(null);
    setTgIds([]);
    setTgNewId("");
    if (!pairingId) return;
    try {
      await fetch(`/selena/api/channels/${platform}/onboarding/${encodeURIComponent(pairingId)}`, { method: "DELETE" });
      toast({ title: "اتلغت جلسة التهيئة" });
    } catch {
      // هرمس هينضّف الجلسة بانتهاء الصلاحية — مفيش حاجة نكذب بيها هنا.
    }
  };

  return (
    <PageFrame
      title="قنوات الأدمن"
      icon="📡"
      subtitle="حالة بوابة واتساب (Cloud API) وتيليجرام الحقيقية — التهيئة والهويات المرتبطة والرسايل الواردة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب حالة بوابة واتساب: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !wa ? (
        <PageSkeleton rows={4} />
      ) : !wa ? (
        <EmptyState text="مفيش حالة راجعة من بوابة واتساب — حدّث الصفحة." icon="📡" />
      ) : (
        <>
          {/* إحصائيات البوابة — من كائن الحالة الواحد (مش مصفوفة قنوات) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="بوابة Cloud API"
              value={wa.configured ? "مضبوطة" : "غير مضبوطة"}
              tone={wa.configured ? "good" : "warn"}
              hint="access_token + phone_number_id"
            />
            <StatCard
              label="جاهزة للعمل"
              value={wa.ready ? "جاهزة" : "ناقصة"}
              tone={wa.ready ? "good" : "warn"}
              hint="توكن + رقم + verify token"
            />
            <StatCard
              label="هويات مرتبطة"
              value={Number(wa.linked_identities ?? 0)}
              hint="مستخدمين واتساب مرتبطين"
              tone={Number(wa.linked_identities ?? 0) > 0 ? "good" : "default"}
            />
            <StatCard
              label="رسايل واردة"
              value={Number(wa.inbound_messages ?? 0)}
              hint="إجمالي من بدء التشغيل"
            />
          </div>

          {/* تفاصيل البوابة */}
          <SectionCard
            title="حالة بوابة واتساب (Cloud API)"
            desc="القيم دي هي اللي بوابة Meta بتستقبل عليها الرسايل — من الـendpoint الأدمني الحقيقي"
          >
            <DataRow
              label="رابط الويب هوك"
              value={
                wa.webhook_url ? (
                  <span className="flex min-w-0 items-center justify-end gap-1.5">
                    <span dir="ltr" className="truncate font-mono text-[11px] text-sl-dim">
                      {wa.webhook_url}
                    </span>
                    <button
                      type="button"
                      aria-label="نسخ رابط الويب هوك"
                      title="نسخ الرابط"
                      onClick={() => void copyText(String(wa.webhook_url ?? ""), "اتنسخ رابط الويب هوك ✓")}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <span className="text-[11px] text-sl-dim">غير مضبوط</span>
                )
              }
            />
            <DataRow
              label="verify token (للصق في Meta)"
              value={
                wa.verify_token ? (
                  <span className="flex min-w-0 items-center justify-end gap-1.5">
                    <span dir="ltr" className="font-mono text-[11px] text-sl-dim">
                      {maskSecret(wa.verify_token)}
                    </span>
                    <button
                      type="button"
                      aria-label="نسخ verify token"
                      title="نسخ القيمة الكاملة"
                      onClick={() => void copyText(String(wa.verify_token ?? ""), "اتنسخ الـverify token ✓")}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <span className="text-[11px] text-sl-dim">غير مضبوط</span>
                )
              }
            />
            <DataRow
              label="access token"
              value={
                <span className="flex items-center gap-2">
                  <StatusBadge status={wa.access_token_set ? "ok" : "warn"} />
                  <span className="text-[11px] text-sl-dim">
                    {wa.access_token_set ? "مضبوط" : "غير مضبوط"}
                  </span>
                  {wa.access_token_fp ? (
                    <span dir="ltr" className="font-mono text-[10px] text-sl-dim">
                      ({String(wa.access_token_fp).slice(0, 14)})
                    </span>
                  ) : null}
                </span>
              }
            />
            <DataRow label="phone_number_id" value={<LtrValue v={wa.phone_number_id} />} />
            <DataRow
              label="waba_id"
              value={
                <span className="flex items-center gap-2">
                  <LtrValue v={wa.waba_id} />
                  {wa.waba_id ? <StatusBadge status={wa.waba_id_set ? "ok" : "warn"} /> : null}
                </span>
              }
            />
            <DataRow
              label="app secret"
              value={
                <span className="flex items-center gap-2">
                  <StatusBadge status={wa.app_secret_set ? "ok" : "warn"} />
                  <span className="text-[11px] text-sl-dim">
                    {wa.app_secret_set ? "مضبوط" : "غير مضبوط"}
                  </span>
                </span>
              }
            />
            <DataRow label="إصدار Graph API" value={<LtrValue v={wa.graph_version} />} />
            <DataRow
              label="آخر رسالة واردة"
              value={<span className="text-[11px] font-semibold text-sl-dim">{fmtUnix(wa.last_inbound_at)}</span>}
            />
          </SectionCard>

          {/* التذكيرات */}
          <SectionCard title="تذكيرات واتساب" desc="المجدول الدائم للمستخدمين (⏰ «فكرني بعد…»)">
            <DataRow
              label="تذكيرات في الانتظار"
              value={<span className="tabular-nums">{Number(wa.reminders?.pending ?? 0)}</span>}
            />
            <DataRow
              label="تذكيرات اتبعتت"
              value={<span className="tabular-nums">{Number(wa.reminders?.sent ?? 0)}</span>}
            />
          </SectionCard>

          {/* المجموعات */}
          <SectionCard title="دعم المجموعات (WhatsApp Groups)" desc="حالة قدرات الجروبات الفعلية على السيرفر">
            <DataRow
              label="استقبال رسايل الجروبات"
              value={
                <span className="flex items-center gap-2">
                  <StatusBadge status={wa.groups?.intake === "implemented" ? "ok" : "warn"} />
                  <span className="text-[11px] text-sl-dim">{String(wa.groups?.intake ?? "غير معروف")}</span>
                </span>
              }
            />
            <DataRow
              label="النداء بالاسم (mention gating)"
              value={<StatusBadge status={wa.groups?.mention_gating ? "ok" : "warn"} />}
            />
            <DataRow
              label="توجيه الردود"
              value={<span className="text-[11px] text-sl-dim">{String(wa.groups?.reply_routing ?? "—")}</span>}
            />
            <DataRow
              label="كشف الردود على البوت"
              value={<span className="text-[11px] text-sl-dim">{String(wa.groups?.reply_to_bot_detection ?? "—")}</span>}
            />
            {wa.groups?.note ? (
              <DataRow label="ملاحظة" value={<span className="text-[11px] leading-5 text-sl-dim">{wa.groups.note}</span>} />
            ) : null}
          </SectionCard>

          {/* ربط قنوات جديدة — الرموز هي التدفق الحقيقي (مش QR) */}
          <SectionCard title="اقتران أرقام جديدة — رموز الربط">
            <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-sl-line bg-sl-surface2 p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-sl-line bg-sl-bg">
                <KeyRound className="h-7 w-7 text-violet-300" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-sl-ink">ربط الأرقام الجديدة بيتعمل برموز ربط لمرة واحدة</p>
                <p className="mx-auto mt-1 max-w-md text-xs leading-6 text-sl-dim">
                  واتساب Cloud API بيقترن بـlink-codes مش QR — المستخدم بيطلب رمزًا وبيبعت
                  «/link الكود» لرقم المنصة من تطبيقه. إصدار الرموز ومتابعتها في صفحة رموز الربط.
                </p>
              </div>
              <Button
                onClick={() => openPage("channels-link")}
                className="h-11 gap-2 rounded-full px-6 text-xs font-extrabold sl-grad-bg text-white hover:opacity-90"
                aria-label="افتح صفحة رموز الربط"
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                افتح صفحة رموز الربط
              </Button>
              <p className="text-[11px] leading-5 text-sl-dim">
                (مفيش مسار QR في بوابة Cloud API — الزرار القديم المعطّل اتشال عشان ما يبقاش فيه وهم.)
              </p>
            </div>
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إيه اللي بتحصل هنا؟</strong> البوابة واحدة (مش قنوات
            متعددة): بيانات دخول Meta (access token + phone_number_id) بتحدد الرقم اللي المنصة
            بترد منه، وكل مستخدم بيربط رقمه هو برمز ربط زيادة. الهويات المرتبطة والرسايل
            الواردة أرقام حقيقية من قاعدة القنوات في هرمس.
          </p>
        </>
      )}

      {/* ═══ تيليجرام — superadmin-only في هرمس ═══ */}
      <div className="mt-4">
        {tg.loading && !tg.data ? (
          <SectionCard title="تيليجرام (حالة الخدمة)">
            <PageSkeleton rows={2} />
          </SectionCard>
        ) : tgNeedsSuper ? (
          <SectionCard
            title="تيليجرام (حالة الخدمة)"
            actions={<StatusBadge status="مقفول" />}
          >
            <p className="flex items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-xs font-bold leading-6 text-amber-200">
              <Send className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              حالة تيليجرام التفصيلية (البوت/الويب هوك/الإحصائيات) تتطلب صلاحية مشرف عام
              (superadmin) في هرمس — صلاحيتك الحالية أدمن. الربط نفسه شغال لكل المستخدمين
              من صفحة ربط الحسابات برموز الربط.
            </p>
          </SectionCard>
        ) : tg.error ? (
          <SectionCard title="تيليجرام (حالة الخدمة)">
            <ErrorBanner error={`تعذر جلب حالة تيليجرام: ${tg.error}`} onRetry={tg.refresh} />
          </SectionCard>
        ) : tg.data ? (
          <SectionCard
            title="تيليجرام (حالة الخدمة)"
            actions={<StatusBadge status={tg.data.configured ? "ok" : "warn"} />}
          >
            <DataRow
              label="الخدمة"
              value={
                <span className="flex items-center gap-2">
                  <MessageCircle className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                  <span className="text-[11px] text-sl-dim">
                    {tg.data.configured ? "مهيأة" : "غير مهيأة"}
                  </span>
                </span>
              }
            />
            {tg.data.bot?.username ? (
              <DataRow
                label="البوت"
                value={<LtrValue v={`@${tg.data.bot.username}`} />}
              />
            ) : null}
            {tg.data.webhook?.url ? (
              <DataRow
                label="الويب هوك"
                value={
                  <span className="flex min-w-0 items-center justify-end gap-1.5">
                    <span dir="ltr" className="truncate font-mono text-[11px] text-sl-dim">
                      {tg.data.webhook.url}
                    </span>
                    <button
                      type="button"
                      aria-label="نسخ رابط ويب هوك تيليجرام"
                      title="نسخ الرابط"
                      onClick={() => void copyText(String(tg.data?.webhook?.url ?? ""), "اتنسخ رابط الويب هوك ✓")}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </span>
                }
              />
            ) : null}
            {tg.data.webhook && typeof tg.data.webhook.pending_update_count === "number" ? (
              <DataRow
                label="تحديثات معلّقة"
                value={<span className="tabular-nums">{tg.data.webhook.pending_update_count}</span>}
              />
            ) : null}
            {tg.data.error ? (
              <DataRow
                label="خطأ الخدمة"
                value={<span dir="ltr" className="font-mono text-[10px] text-red-300">{tg.data.error}</span>}
              />
            ) : null}
            {tg.data.stats && !tg.data.stats.error ? (
              <>
                <DataRow
                  label="مستخدمون مرتبطون"
                  value={<span className="tabular-nums">{Number(tg.data.stats.linked_users ?? 0)}</span>}
                />
                <DataRow
                  label="إجمالي الرسايل"
                  value={<span className="tabular-nums">{Number(tg.data.stats.messages_total ?? 0)}</span>}
                />
                <DataRow
                  label="أحداث تدقيق (٢٤س)"
                  value={<span className="tabular-nums">{Number(tg.data.stats.audit_events_24h ?? 0)}</span>}
                />
              </>
            ) : null}
          </SectionCard>
        ) : null}
      </div>
      {/* PARITY (2026-10-05): أدوات القنوات من هيرمس — التهيئة اتنقلت
          لقسمها الكامل تحت (W2-C) عشان الزرار القديم كان بينهي dead-end. */}
      <SectionCard title={`أدوات القنوات`} desc={`اختبار المنصات وإعادة تشغيل البوابة — مباشرة من هيرمس`}>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={chBusy !== null} onClick={() => void chAction("t-wa", "/selena/api/channels/whatsapp/test", "POST")} className="flex h-11 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
            <PlugZap className="h-4 w-4" aria-hidden="true" />{chBusy === "t-wa" ? "بيختبر..." : "اختبار واتساب"}
          </button>
          <button type="button" disabled={chBusy !== null} onClick={() => void chAction("t-tg", "/selena/api/channels/telegram/test", "POST")} className="flex h-11 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
            <PlugZap className="h-4 w-4" aria-hidden="true" />{chBusy === "t-tg" ? "بيختبر..." : "اختبار تيليجرام"}
          </button>
          <button type="button" disabled={chBusy !== null} onClick={() => void chAction("gw", "/selena/api/channels/gateway/restart", "POST")} className="flex h-11 items-center gap-1.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3.5 text-xs font-bold text-amber-200 hover:bg-amber-400/20 disabled:opacity-50">
            <RotateCw className={cn("h-4 w-4", chBusy === "gw" && "animate-spin")} aria-hidden="true" />{chBusy === "gw" ? "بيعيد التشغيل..." : "إعادة تشغيل البوابة"}
          </button>
        </div>
      </SectionCard>

      {/* ═══ W2-C (2026-10-19): تدفّق تهيئة QR الكامل ═══
          بدء ← متابعة تلقائية ← عرض بيانات الاقتران/الرابط ← تفعيل.
          الحالة كلها من هرمس — مفيش تفعيل غير لما هرمس يقول متصل/جاهز. */}
      <SectionCard
        title="تهيئة القنوات برمز QR (واتساب · تيليجرام)"
        desc="تدفق هرمس الكامل: جلسة اقتران مؤقتة ← بيانات الاقتران/الرابط ← «تفعيل» يحفظ الإعدادات وبيعيد تشغيل البوابة — لجسر واتساب المحلي وبوت تيليجرام (منفصل عن بوابة Cloud API فوق)"
      >
        {/* أزرار البدء — معطّلة بصدق طول ما فيه جلسة حية */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={ob !== null}
            onClick={() => void obStart("whatsapp")}
            className="flex h-11 items-center gap-1.5 rounded-2xl border border-violet-400/40 px-3.5 text-xs font-bold text-violet-200 hover:bg-violet-400/10 disabled:opacity-50"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            {ob?.platform === "whatsapp" && ob.phase === "starting" ? "بيبدأ الجلسة..." : "بدء تهيئة واتساب (QR)"}
          </button>
          <button
            type="button"
            disabled={ob !== null}
            onClick={() => void obStart("telegram")}
            className="flex h-11 items-center gap-1.5 rounded-2xl border border-violet-400/40 px-3.5 text-xs font-bold text-violet-200 hover:bg-violet-400/10 disabled:opacity-50"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            {ob?.platform === "telegram" && ob.phase === "starting" ? "بيبدأ الجلسة..." : "بدء تهيئة تيليجرام (QR)"}
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-5 text-sl-dim">
          {ob
            ? "فيه جلسة تهيئة شغالة — كمّلها أو الغيها قبل ما تبدأ واحدة جديدة."
            : "التهيئة بتفتح جلسة اقتران مؤقتة (صلاحيتها ~١٠ دقايق) وبتتابع حالتها تلقائيًا لحد ما الحساب يتوصل، وبعدها بتتفعّل بحفظ الإعدادات وإعادة تشغيل البوابة."}
        </p>

        {/* نجاح التفعيل — من الرد الحقيقي بتاع apply */}
        {obDone ? (
          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-xs font-bold leading-6 text-emerald-200">
            <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">{obDone}</p>
          </div>
        ) : null}

        {/* أخطاء عربية صادقة (نص هرمس الأصلي مرفق لو موجود) */}
        {obErr ? (
          <div className="mt-3">
            <ErrorBanner error={obErr} />
          </div>
        ) : null}

        {/* الجلسة الحية */}
        {ob ? (
          <div className="mt-3 rounded-2xl border border-sl-line bg-sl-surface2 p-4">
            {/* رأس الجلسة: المنصة + المرحلة + الصلاحية + المعرف */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                  ob.phase === "connected"
                    ? "bg-emerald-400/15 text-emerald-300"
                    : ob.phase === "applying"
                      ? "bg-violet-400/15 text-violet-300"
                      : ob.phase === "waiting"
                        ? "bg-amber-400/15 text-amber-300"
                        : "bg-white/10 text-sl-dim"
                )}
              >
                {obPhaseAr(ob)}
              </span>
              <span className="text-xs font-extrabold text-sl-ink">
                {ob.platform === "whatsapp" ? "واتساب — جسر محلي" : "تيليجرام — بوت جديد"}
              </span>
              {expiryAr(ob.expiresAt, nowMs) ? (
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
                  {expiryAr(ob.expiresAt, nowMs)}
                </span>
              ) : null}
              {ob.pairingId ? (
                <span dir="ltr" className="min-w-0 truncate font-mono text-[10px] text-sl-dim/70">
                  {ob.pairingId}
                </span>
              ) : null}
            </div>

            {obPollNote ? (
              <p className="mt-2 text-[11px] leading-5 text-amber-300/90">{obPollNote}</p>
            ) : null}

            {/* واتساب — في الانتظار: بيانات الاقتران (QR payload) للنسخ */}
            {ob.platform === "whatsapp" && ob.phase === "waiting" ? (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] leading-5 text-sl-dim">
                  افتح واتساب على الموبايل ← «الأجهزة المرتبطة» ← «ربط جهاز». بيانات الاقتران الحقيقية من
                  الجسر تحت — سيلينا بتعرضها كنص قابل للنسخ (رسمها كصورة QR لسه مش متاح في سيلينا)،
                  وبيانات واتساب بيتجددت فبيتحدث النص هنا تلقائيًا.
                </p>
                {ob.qrPayload ? (
                  <div className="flex items-stretch gap-2">
                    <code
                      dir="ltr"
                      className="max-h-28 min-w-0 flex-1 overflow-y-auto break-all rounded-xl border border-sl-line bg-sl-bg p-3 font-mono text-[10px] leading-4 text-sl-ink"
                    >
                      {ob.qrPayload}
                    </code>
                    <button
                      type="button"
                      aria-label="نسخ بيانات اقتران واتساب"
                      title="نسخ بيانات الاقتران"
                      onClick={() => void copyText(ob.qrPayload ?? "", "اتنسخت بيانات اقتران واتساب ✓")}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-sl-line p-3 text-[11px] leading-5 text-sl-dim">
                    {ob.waStatus === "installing"
                      ? "بيجهّز اعتماديات جسر واتساب (Node/npm) — بيانات الاقتران هتظهر هنا أول ما تجهز."
                      : "بيبدأ جسر الاقتران — بيانات الاقتران هتظهر هنا أول ما الجسر يطلعها."}
                  </p>
                )}
              </div>
            ) : null}

            {/* واتساب — متصل: بيانات الحساب + التفعيل */}
            {ob.platform === "whatsapp" && (ob.phase === "connected" || ob.phase === "applying") ? (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] leading-5 text-sl-dim">
                  الحساب اتوصل بالجسر ✓ (حالة «متصل» من هرمس) — اضغط «تفعيل» عشان هرمس يحفظ
                  الوضع/سياسة الرسايل، يفعّل المنصة، ويعيد تشغيل البوابة.
                </p>
                {ob.accountPhone || ob.accountName || ob.accountId ? (
                  <div className="rounded-xl border border-sl-line bg-sl-surface px-3 py-2">
                    {ob.accountPhone ? <DataRow label="رقم الحساب" value={<LtrValue v={`+${ob.accountPhone}`} />} /> : null}
                    {ob.accountName ? <DataRow label="اسم الحساب" value={<LtrValue v={ob.accountName} mono={false} />} /> : null}
                    {ob.accountId ? <DataRow label="معرّف الحساب" value={<LtrValue v={ob.accountId} />} /> : null}
                  </div>
                ) : (
                  <p className="text-[11px] leading-5 text-sl-dim">
                    هرمس مش رجّع بيانات الحساب تفصيليًا — الحساب اللي مسح بيانات الاقتران هو المتوصل.
                  </p>
                )}
              </div>
            ) : null}

            {/* تيليجرام — في الانتظار: الرابط + بيانات الاقتران */}
            {ob.platform === "telegram" && ob.phase === "waiting" ? (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] leading-5 text-sl-dim">
                  افتح الرابط من جهاز فيه تيليجرام واكّد إنشاء البوت — الحالة بتتحدث تلقائيًا لحد ما
                  يبقى جاهز للتفعيل (هرمس بيرجّع توكن البوت وقتها).
                </p>
                {ob.deepLink ? (
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={ob.deepLink}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-11 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-ink hover:bg-white/10"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" /> افتح في تيليجرام
                    </a>
                    <button
                      type="button"
                      onClick={() => void copyText(ob.deepLink ?? "", "اتنسخ رابط الاقتران ✓")}
                      className="flex h-11 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-ink hover:bg-white/10"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" /> انسخ الرابط
                    </button>
                  </div>
                ) : null}
                {ob.qrPayload ? (
                  <div className="flex items-stretch gap-2">
                    <code
                      dir="ltr"
                      className="max-h-24 min-w-0 flex-1 overflow-y-auto break-all rounded-xl border border-sl-line bg-sl-bg p-3 font-mono text-[10px] leading-4 text-sl-ink"
                    >
                      {ob.qrPayload}
                    </code>
                    <button
                      type="button"
                      aria-label="نسخ بيانات اقتران تيليجرام"
                      title="نسخ بيانات الاقتران"
                      onClick={() => void copyText(ob.qrPayload ?? "", "اتنسخت بيانات اقتران تيليجرام ✓")}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* تيليجرام — جاهز: البوت + المعرّفات المسموحة + التفعيل */}
            {ob.platform === "telegram" && (ob.phase === "connected" || ob.phase === "applying") ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  <span className="text-xs font-bold text-sl-ink">البوت جاهز للتفعيل (حالة «ready» من هرمس)</span>
                  {ob.botUsername ? (
                    <span dir="ltr" className="font-mono text-[11px] text-sl-dim">@{ob.botUsername}</span>
                  ) : null}
                </div>
                {ob.ownerUserId ? (
                  <p className="text-[11px] leading-5 text-sl-dim">
                    معرّفك في تيليجرام اتكشف تلقائيًا (
                    <span dir="ltr" className="font-mono">{ob.ownerUserId}</span>
                    ) واتضاف للمسموحين — تقدر تضيف/تشيل معرّفات تانية قبل التفعيل.
                  </p>
                ) : (
                  <p className="text-[11px] leading-5 text-sl-dim">
                    هرمس ماكشفش معرّفك — اكتب معرّف مستخدم تيليجرام رقمي واحد على الأقل (هو اللي هيعرف يكلم البوت).
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {tgIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      title="شيل المعرّف من المسموحين"
                      onClick={() => setTgIds((ids) => ids.filter((x) => x !== id))}
                      disabled={ob.phase === "applying"}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface px-3 font-mono text-[11px] text-sl-ink transition-colors hover:border-red-400/50 hover:text-red-200 disabled:opacity-50"
                    >
                      <span dir="ltr">{id}</span>
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ))}
                  {tgIds.length === 0 ? (
                    <span className="text-[11px] font-bold text-amber-300">
                      لازم معرّف رقمي واحد على الأقل قبل التفعيل
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    value={tgNewId}
                    disabled={ob.phase === "applying"}
                    onChange={(e) => setTgNewId(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTgId();
                      }
                    }}
                    placeholder="Telegram user ID (أرقام بس)"
                    className="h-11 w-full min-w-0 rounded-2xl border border-sl-line bg-sl-bg px-4 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={addTgId}
                    disabled={ob.phase === "applying"}
                    className="flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> إضافة
                  </button>
                </div>
              </div>
            ) : null}

            {/* أزرار التفعيل/الإلغاء — التفعيل مرئي بس لما هرمس قال جاهز */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {ob.phase === "connected" || ob.phase === "applying" ? (
                <Button
                  onClick={() => void obApply()}
                  disabled={ob.phase === "applying" || (ob.platform === "telegram" && tgIds.length === 0)}
                  className="h-11 gap-2 rounded-full px-6 text-xs font-extrabold sl-grad-bg text-white hover:opacity-90"
                  aria-label="تفعيل القناة وحفظ الإعدادات وإعادة تشغيل البوابة"
                >
                  <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                  {ob.phase === "applying"
                    ? "بيفعّل..."
                    : ob.platform === "whatsapp"
                      ? "تفعيل وحفظ إعدادات واتساب"
                      : "تفعيل وحفظ إعدادات تيليجرام"}
                </Button>
              ) : null}
              <button
                type="button"
                onClick={() => void obCancel()}
                disabled={ob.phase === "applying"}
                className="flex h-11 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3.5 text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" /> إلغاء الجلسة
              </button>
            </div>
          </div>
        ) : null}
      </SectionCard>

    </PageFrame>
  );
}
