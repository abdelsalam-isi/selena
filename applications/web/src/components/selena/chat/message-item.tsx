// ═══════════════════════════════════════════════════════════════════
// صف الرسالة — فقاعة المستخدم / رد سيلينا (ماركداون + أدوات + صور)
// حالات: streaming (مؤشر وامض) · failed (إعادة المحاولة)
// V26 (أمر المالك): تحت كل رسالة (مستخدم وAI): نسخ · إعادة إرسال ·
// تشغيل صوتي — الصوت من الصوت اللي المستخدم اختاره في الإعدادات
// (مزود OpenRouter الافتراضي في الإنتاج).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { memo, useRef, useState } from "react";
import { SelenaMarkdown } from "./selena-markdown";
import { RobotStatus } from "./thinking-robot"; // V2-BUILD — روبوت سيلينا بحالاته التعبيرية (يفكر/شغّال/سعيد/متضايق) — يبقى ظاهرًا طوال الدور ثم يتلاشى بعد اكتماله
import { DelegationCard } from "./delegation-card";
import {
  Check,
  ChevronDown,
  Code,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  OctagonX,
  Plug,
  Reply,
  RotateCcw,
  Square,
  Terminal,
  Volume2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { UiMessage } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import { selenaApi } from "@/lib/selena/client";
// WORKER-C (last200 §10 item 4) — stall banner for a stalled turn.
import { StallBanner } from "./stall-banner";
import { focusComposer } from "./composer";
import { arNum } from "../ui-bits";
import { cn } from "@/lib/utils";
import { DUPLICATE_LIVE_TURN_AR, isDuplicateLiveTurnError, stripTurnErrorCode } from "@/lib/selena/turn-error";

const TOOL_ICON: Record<string, string> = {
  web_search: "🔍",
  web_read: "🌐",
  image_generate: "🎨",
  create_task: "🚀",
};

// T8 — أيقونات أدوات هيرمس الحقيقية (lucide) + 🔌 لأدوات MCP + fallback 🔧
const TOOL_LUCIDE: Record<string, LucideIcon> = {
  read_file: FileText,
  write_file: FileText,
  patch: FileText,
  terminal: Terminal,
  execute_code: Code,
};

// MMWAIT-20261115 — نص شارة الانتظار الحية: موضع في الطابور +
// منقضي + تقدير تقريبي للبدء (من /chat/queue عبر pollQueuedTurn).
// أي رقم غائب → النص الثابت القديم (بلا كسر للعرض القديم).
// الثواني أرقام عربية (arNum) زي باقي الواجهة؛ الـETA تقدير صريح
// («تقريبًا») مش وعد.
function queueChipText(msg: UiMessage): string {
  const pos = typeof msg.queuePosition === "number" ? msg.queuePosition : null;
  const elapsedS =
    typeof msg.queueElapsedMs === "number" ? Math.max(0, Math.round(msg.queueElapsedMs / 1000)) : null;
  const etaS =
    typeof msg.queueEtaMs === "number" && msg.queueEtaMs > 0
      ? Math.max(1, Math.round(msg.queueEtaMs / 1000))
      : null;
  if (pos == null && elapsedS == null && etaS == null) {
    return "⏳ في الانتظار — دورها جاي بعد الرد الشغال";
  }
  const parts: string[] = ["⏳ في الانتظار"];
  if (pos != null) parts.push(`رقم ${arNum(pos)} في الطابور`);
  if (elapsedS != null) parts.push(`مرّت ${arNum(elapsedS)} ث`);
  if (etaS != null) parts.push(`البدء المتوقع خلال ~${arNum(etaS)} ث`);
  return parts.join(" · ");
}

// Track 5 — شريحة «ردًا على…» (threading): رد المساعد مربوط برسالة
// المستخدم اللي بدأته (parentMessageId)، ورد المستخدم الصريح مربوط
// بالرسالة اللي رد عليها (replyToMessageId). المقتطف من رسائل
// المحادثة المحمّلة أصلًا — بلا أي طلب شبكة إضافي.
function ReplyChip({ msg, convKey }: { msg: UiMessage; convKey: string }) {
  const targetId = msg.role === "assistant" ? msg.parentMessageId : msg.replyToMessageId;
  const target = useSelena((s) => (targetId ? (s.messages[convKey] ?? []).find((m) => m.id === targetId) : undefined));
  if (!targetId || !target) return null;
  const text = (target.content ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const short = text.length > 60 ? text.slice(0, 59) + "…" : text;
  return (
    <div className="mb-1 flex items-center gap-1 text-[11px] leading-5 text-sl-dim">
      <span aria-hidden="true">↩</span>
      <span className="shrink-0 font-semibold">
        {msg.role === "assistant" ? "رد على رسالتك:" : "ردًا على:"}
      </span>
      <span className="min-w-0 truncate">«{short}»</span>
    </div>
  );
}

function ToolChipIcon({ tool }: { tool: string }) {
  const Lucide = TOOL_LUCIDE[tool];
  if (Lucide) return <Lucide className="h-3.5 w-3.5" aria-hidden="true" />;
  if (tool.startsWith("mcp__")) return <Plug className="h-3.5 w-3.5" aria-hidden="true" />;
  return <span aria-hidden="true">{TOOL_ICON[tool] ?? "🔧"}</span>;
}

function ToolChips({ msg }: { msg: UiMessage }) {
  const [expanded, setExpanded] = useState(false);
  const evs = msg.toolEvents;
  if (!evs.length) return null;
  const MAX = 4;
  const shown = expanded ? evs : evs.slice(0, MAX);
  const hidden = evs.length - shown.length;
  const failed = evs.filter((e) => e.status === "failed").length;
  const running = evs.some((e) => e.status === "running");
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1">
      <span className="inline-flex items-center gap-1 rounded-md border border-sl-line bg-sl-surface px-1.5 py-0.5 text-[10px] font-bold text-sl-dim">
        🛠️ {arNum(evs.length)} أداة
        {failed ? ` · ${arNum(failed)} فشلت` : ""}
        {running ? " · شغالة" : ""}
      </span>
      {shown.map((ev, i) => (
        <span
          key={`${ev.tool}-${i}`}
          title={ev.detail ? `${ev.labelAr} — ${ev.detail}` : ev.labelAr}
          className="inline-flex items-center gap-1 rounded-md border border-sl-line bg-sl-surface px-1.5 py-0.5 text-[10px] text-sl-dim"
        >
          <ToolChipIcon tool={ev.tool} />
          <span className="max-w-[8rem] truncate font-semibold text-sl-ink">{ev.labelAr}</span>
          {ev.status === "running" ? (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" aria-label="جاري التنفيذ" />
          ) : ev.status === "failed" ? (
            <X className="h-3 w-3 text-red-300" aria-label="فشلت" />
          ) : (
            <Check className="h-3 w-3 text-emerald-300" aria-label="تمت" />
          )}
        </span>
      ))}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="rounded-md border border-sl-line px-1.5 py-0.5 text-[10px] font-bold text-sl-dim hover:text-sl-ink"
        >
          +{arNum(hidden)} كمان
        </button>
      ) : expanded && evs.length > MAX ? (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="rounded-md border border-sl-line px-1.5 py-0.5 text-[10px] font-bold text-sl-dim hover:text-sl-ink"
        >
          أقل
        </button>
      ) : null}
    </div>
  );
}

// T8 — كلابس «التفكير»: نص التفكير الحقيقي (حي من hermes.thinking SSE +
// مُرسّخ من moaMeta.thinking) — زرار سهم muted صغير للطي/الفتح. البادج
// النابض «بيفكر…» حالة حقيقية مستنبطة (شغال + النص وصل + لسه مفيش
// رد — التفكير بيزيغ قبل نص الإجابة) — مش تايمر وهمي.
function ThinkingBlock({ msg, streaming }: { msg: UiMessage; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  const text = msg.thinkingText?.trim();
  if (!text) return null;
  const thinkingLive = streaming && !msg.content;
  return (
    <div className="mb-2 flex flex-col items-start gap-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs text-sl-dim transition-colors hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
          aria-expanded={open}
          aria-label={open ? "إخفاء التفكير" : "عرض التفكير"}
        >
          <ChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
          التفكير
        </button>
        {thinkingLive ? (
          <span className="animate-pulse text-[10px] text-sl-dim" role="status">
            بيفكر…
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="max-h-48 w-full overflow-y-auto rounded-xl border border-sl-line bg-sl-surface2 p-3 text-xs leading-6 whitespace-pre-wrap text-sl-dim">
          {text}
        </div>
      ) : null}
    </div>
  );
}

// T8 — سطر الاستخدام الحقيقي من هيرمس (moaMeta.usage) تحت الرد المنجز
function UsageLine({ msg }: { msg: UiMessage }) {
  const u = msg.usage;
  if (msg.status !== "done" || !u) return null;
  const parts: string[] = [];
  if (u.input != null) parts.push(`${arNum(u.input)} توكن دخل`);
  if (u.output != null) parts.push(`${arNum(u.output)} خرج`);
  if (u.reasoning != null) parts.push(`${arNum(u.reasoning)} تفكير`);
  if (!parts.length && !u.model) return null;
  return (
    <p className="mt-1 text-xs text-sl-dim">
      ⚡ {parts.join(" · ")}
      {u.model ? (
        <>
          {parts.length ? " · " : ""}
          <span dir="ltr">{u.model}</span>
        </>
      ) : null}
    </p>
  );
}

function Attachments({ msg }: { msg: UiMessage }) {
  if (!msg.attachments.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-2", msg.role === "assistant" && "mb-2")}>
      {msg.attachments.map((a, i) =>
        a.mime.startsWith("image/") && a.dataUrl ? (
          <span key={i} className="inline-flex flex-col gap-1">
            <img
              src={a.dataUrl}
              alt={a.name}
              className={cn(
                "rounded-xl border border-sl-line object-cover",
                msg.role === "assistant" ? "max-h-72 w-auto max-w-full" : "h-20 w-20"
              )}
            />
            {a.fileId ? <FileButtons fileId={a.fileId} name={a.name} /> : null}
          </span>
        ) : (
          <span
            key={i}
            className="inline-flex flex-col gap-1.5 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2 text-xs text-sl-dim"
          >
            <span className="inline-flex items-center gap-2">
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span className="max-w-40 truncate text-sl-ink">{a.name}</span>
            </span>
            {a.fileId ? <FileButtons fileId={a.fileId} name={a.name} /> : null}
          </span>
        )
      )}
    </div>
  );
}

// ── أزرار الرسائل (أمر المالك): نسخ · إعادة إرسال · تشغيل صوتي ──
// ── زرارا الملف: تحميل (attachment) + فتح (inline in new tab) ──
function FileButtons({ fileId, name }: { fileId: string; name: string }) {
  const id = encodeURIComponent(fileId);
  return (
    <span className="inline-flex items-center gap-1.5">
      <a
        href={`/selena/api/files/${id}/download`}
        download={name}
        className="inline-flex items-center gap-1 rounded-lg border border-sl-line bg-sl-surface px-2.5 py-1 text-[11px] font-medium text-sl-ink hover:bg-sl-surface2"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        تحميل
      </a>
      <a
        href={`/selena/api/files/${id}/raw`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 rounded-lg border border-sl-line bg-sl-surface px-2.5 py-1 text-[11px] font-medium text-sl-ink hover:bg-sl-surface2"
      >
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        فتح
      </a>
    </span>
  );
}

function MessageActions({ msg, convKey }: { msg: UiMessage; convKey: string }) {
  const sendMessage = useSelena((s) => s.sendMessage);
  const retryLast = useSelena((s) => s.retryLast);
  // PARITY-B3 — busy للمحادثة دي بس (إعادة الإرسال مقفولة لو دور شغال
  // هنا؛ مش لو دور شغال في محادثة تانية)
  const convBusy = useSelena((s) =>
    (s.messages[convKey] ?? []).some((m) => m.role === "assistant" && m.status === "streaming"),
  );
  const voice = useSelena((s) => s.settings.voice);
  // V29-PET — البتكس بيدخل حالة «بيتكلم» لما السبيكر يشتغل (حالة حقيقية)
  const setSpeakingMessage = useSelena((s) => s.setSpeakingMessage);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [loadingVoice, setLoadingVoice] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const busy = convBusy;
  const canSpeak = msg.content.trim().length > 1;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard محجوب — لا تفعل شيئًا صامت
    }
  };

  // AUDIT-FRONTEND: إعادة إرسال رسالة المستخدم كانت ترسل النص فقط
  // وتُسقط مرفقاتها كلها. الآن تُعاد المرفقات القابلة لإعادة البناء
  // (التي تحمل dataUrl — من الرسالة المتفائلة أو من السيرفر) مع النص؛
  // مرفق بلا dataUrl (fileId فقط بعد إعادة التحميل) لا يمكن إعادة
  // بنائه من العميل فيُرسل النص وحده كما قبل — قيد مذكور في التقرير
  // (يحتاج مسار إعادة إرفاق بالـfileId على مستوى الـstore/السيرفر).
  const resend = () => {
    if (busy) return;
    if (msg.role === "user") {
      const attachments = msg.attachments
        .filter((a) => a.dataUrl)
        .map((a) => {
          const b64 = a.dataUrl!.includes(",")
            ? a.dataUrl!.slice(a.dataUrl!.indexOf(",") + 1)
            : a.dataUrl!;
          return {
            name: a.name,
            mime: a.mime,
            dataBase64: b64,
            dataUrl: a.dataUrl!,
            ...(a.fileId ? { fileId: a.fileId } : {}),
          };
        });
      void sendMessage(
        msg.content,
        attachments.length ? attachments : undefined
      );
    } else {
      void retryLast(convKey);
    }
  };

  const stopSpeak = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    setSpeaking(false);
    setSpeakingMessage(null); // V29-PET — البتكس وقف يتكلم
  };

  const speak = async () => {
    if (speaking) {
      stopSpeak();
      return;
    }
    const text = msg.content
      .replace(/```[\s\S]*?```/g, " كود ")
      .replace(/[*_#`>|~\[\]()]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1100);
    if (!text) return;
    setLoadingVoice(true);
    try {
      const r = await selenaApi.rpcTts(text, voice);
      const b64 = r.audioBase64;
      if (!b64) throw new Error("الصوت رجع فاضي");
      const audio = new Audio(`data:${r.mime || "audio/wav"};base64,${b64}`);
      audioRef.current = audio;
      setSpeaking(true);
      setSpeakingMessage(msg.id); // V29-PET — البتكس بيتكلم
      audio.onended = () => {
        audioRef.current = null;
        setSpeaking(false);
        setSpeakingMessage(null);
      };
      audio.onerror = () => {
        audioRef.current = null;
        setSpeaking(false);
        setSpeakingMessage(null);
      };
      void audio.play().catch(() => {
        setSpeaking(false);
        setSpeakingMessage(null);
      });
    } catch {
      setSpeaking(false);
      setSpeakingMessage(null);
    } finally {
      setLoadingVoice(false);
    }
  };

  const btn =
    "flex h-8 w-8 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400";

  return (
    <div className="mt-1 flex items-center gap-0.5" role="group" aria-label="أدوات الرسالة">
      <button type="button" onClick={() => void copy()} className={btn} aria-label="نسخ الرسالة" title="نسخ">
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
      <button
        type="button"
        onClick={resend}
        disabled={busy}
        className={cn(btn, "disabled:opacity-30")}
        aria-label={msg.role === "user" ? "إعادة إرسال الرسالة" : "إعادة توليد الرد"}
        title={msg.role === "user" ? "إعادة إرسال" : "إعادة التوليد"}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {/* SURVEY-REPLY-TO-CHAT — زرار «رد» على رسالة رد فريق سيلينا فقط:
          بيجهّز الرد الصريح عليها في الصندوق (بيرجع لخيط الاستطلاع). */}
      {msg.role === "assistant" && msg.surveyReply ? (
        <button
          type="button"
          onClick={() => {
            useSelena.getState().setReplyTarget({
              conversationId: convKey,
              messageId: msg.id,
              excerpt: msg.content.slice(0, 120),
            });
            focusComposer();
          }}
          className={btn}
          aria-label="رد على رسالة فريق سيلينا"
          title="رد"
          data-testid={`reply-survey-${msg.id}`}
        >
          <Reply className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
      {canSpeak ? (
        <button
          type="button"
          onClick={() => void speak()}
          disabled={loadingVoice && !speaking}
          className={cn(btn, "disabled:opacity-40", speaking && "bg-violet-400/20 text-violet-200")}
          aria-label={speaking ? "إيقاف الصوت" : "تشغيل الرسالة صوتيًا"}
          title="اسمع الرسالة"
        >
          {loadingVoice && !speaking ? (
            <span className="sl-shimmer h-3.5 w-3.5 rounded-full" aria-hidden="true" />
          ) : speaking ? (
            <Square className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      ) : null}
      {speaking ? (
        <span className="ms-1 flex items-center gap-[2px]" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="sl-grad-bg w-[3px] animate-pulse rounded-full"
              style={{ height: `${8 + i * 4}px`, animationDelay: `${i * 140}ms` }}
            />
          ))}
          <span className="sr-only">الرسالة بتتشغل صوتيًا</span>
        </span>
      ) : null}
    </div>
  );
}

export const MessageItem = memo(function MessageItem({
  msg,
  convKey,
}: {
  msg: UiMessage;
  convKey: string;
}) {
  const streaming = msg.status === "streaming" || msg.status === "waiting";
  const waiting = msg.status === "waiting";
  const [cancelling, setCancelling] = useState(false);

  // V29 — زرار الإيقاف: إلغاء حقيقي بيتنفذ في الباك-إند (مش مجرد إخفاء)
  const stopRun = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await selenaApi.cancelRun(msg.id);
    } catch {
      // السيرفر رفض — الرسالة بتعرض حالتها الحقيقية من الـSSE/DB
    } finally {
      setCancelling(false);
    }
  };

  if (msg.role === "user") {
    // فقاعة المستخدم — على الجهة المقابلة لرد سيلينا (زي ChatGPT)
    return (
      <div className="animate-msg-in flex flex-col items-end py-1.5">
        <div className="flex max-w-[85%] flex-col gap-2 sm:max-w-[75%]">
          <ReplyChip msg={msg} convKey={convKey} />
          <div className="rounded-2xl rounded-se-md bg-sl-userbubble px-4 py-2.5 text-[15px] leading-8 text-sl-ink">
            {msg.content}
          </div>
          {/* Track 5 — رسالة مؤجلة في الطابور: شارة انتظار صادقة */}
          {msg.status === "queued" ? (
            <p role="status" className="text-[11px] leading-5 text-sl-dim">
              {queueChipText(msg)}
            </p>
          ) : null}
          <Attachments msg={msg} />
          {!streaming ? <MessageActions msg={msg} convKey={convKey} /> : null}
        </div>
      </div>
    );
  }

  // assistant row
  return (
    <div className="animate-msg-in flex gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <ReplyChip msg={msg} convKey={convKey} />
        <ToolChips msg={msg} />
        {/* (IMPL-20261017 · W2-A) كارت التفويض: الوكلاء الفرعيون اللي
        موديل هيرمس فتحهم في الدور ده (delegate_task) — بعد رقايق الأدوات
        وقبل نص الرد. آمن ضد الفراغ (null لو مفيش تفويض). */}
        {msg.role === "assistant" && msg.delegation?.tasks?.length ? (
          <DelegationCard msg={msg} convKey={convKey} />
        ) : null}
        <Attachments msg={msg} />
        {/* T8 — استرداد النقل الحقيقي (hermes.recovering): الدور شغال على
        هيرمس والجسر بناستنى النقل — بادج كهرماني نابض */}
        {msg.recovering ? (
          <div
            className="mb-2 inline-flex animate-pulse items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200"
            role="status"
            aria-live="polite"
          >
            <span aria-hidden="true">⟳</span>
            استعادة الاتصال بهيرمس…
            {typeof msg.recoveringAttempt === "number"
              ? ` (محاولة ${arNum(msg.recoveringAttempt)})`
              : ""}
          </div>
        ) : null}
        {/* WORKER-C (last200 §10 item 4) — stall signal: the turn is
        still running but produced nothing for a while (Hermes
        turn.stalled, or browser-observed SSE silence). Shown ONLY
        while streaming, next to the recovering badge, so the user
        sees the stall instead of cancelling blindly. It never
        appears on a terminal message (store clears stalled on
        delta/thinking/done/failed). */}
        {streaming && msg.stalled ? (
          <StallBanner silentS={msg.stalledSilentS} source={msg.stalledSource} />
        ) : null}
        {/* T8 — نص حالة هيرمس العابر الحقيقي (status.update) أثناء البث */}
        {streaming && msg.statusText ? (
          <p className="mb-2 text-xs text-sl-dim" role="status" aria-live="polite">
            ⏳ {msg.statusText}
          </p>
        ) : null}
        {/* T8 — كلابس التفكير (نص خام حي/مُرسّخ) فوق المحتوى */}
        <ThinkingBlock msg={msg} streaming={streaming} />
        {msg.content ? (
          <div className="selena-md text-[15px] text-sl-ink">
            <SelenaMarkdown content={msg.content} />
            {streaming ? <span className="sl-caret" aria-label="بيكتب دلوقتي" /> : null}
          </div>
        ) : null}
        {/* روبوت الحالة: ظاهر طوال الدور (بيفكر بلا محتوى، شغّال مع المحتوى)، ثم
            سعيد عند النجاح أو متضايق عند الخطأ/الإلغاء مع تلاشٍ قصير بعد الاكتمال.
            لا يظهر أبدًا لرسائل قديمة مكتملة (الغلاف يراقب الانتقال فقط). */}
        {msg.role === "assistant" ? (
          <RobotStatus status={msg.status} hasContent={!!msg.content} statusText={msg.statusText ?? null} />
        ) : null}
        {/* V30 — مؤشر الانتظار: أداة wait_continue المنظّمة خلّت المهمة شغالة في الخلفية (مش خلصت) */}
        {waiting ? (
          <div className="mt-2 flex flex-wrap items-center gap-2" role="status" aria-live="polite">
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/30 bg-violet-400/10 px-3 py-1.5 text-xs font-semibold text-violet-200">
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-300 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-violet-300" />
              </span>
              المهمة شغالة في الخلفية — سيلينا هتكمل لوحدها
            </span>
            <button
              type="button"
              onClick={() => void stopRun()}
              disabled={cancelling}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300",
                cancelling && "opacity-50"
              )}
              aria-label="إلغاء المهمة الشغالة"
              title="إلغاء المهمة"
            >
              {cancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <OctagonX className="h-3.5 w-3.5" aria-hidden="true" />}
              {cancelling ? "بيتلغى…" : "إلغاء"}
            </button>
          </div>
        ) : null}
        {msg.status === "cancelled" ? (
          <div className="mt-2 inline-flex items-center gap-2 rounded-full border border-sl-line bg-sl-surface px-3 py-1.5 text-xs text-sl-dim">
            <X className="h-3.5 w-3.5 text-red-300" aria-hidden="true" />
            اتلغت المهمة بإرادتك
          </div>
        ) : null}
        {/* T8 — سطر الاستخدام الحقيقي تحت الرد المنجز */}
        {/* سطر الاستخدام (توكن دخل/خرج/تفكير/الموديل) مخفي بأمر المالك — محدش يشوفه */}
        {msg.status === "failed" ? (
          // TEMP-ERROR-FIX (2026-11-08): رسالة مكررة أثناء دور حي — سطر
          // إشعار هادي (دهبي) من غير صندوق أحمر ومن غير زر إعادة محاولة
          // (إعادة الإرسال هتفشل تاني بنفس السبب؛ الرد الأول لسه شغال).
          // الكشف من الـflag أو من نص الخطأ نفسه عشان يفضل شغال بعد
          // إعادة تحميل الرسايل من السيرفر (الـflag محلي بس). النص
          // المعروض هو الثابت العربي دايمًا — مش msg.error — عشان بعد
          // التحديث ممكن يكون مكوَّد ([hermes-submit:unknown] ...) وممنوع
          // أي كود تقني يظهر للمستخدم.
          msg.duplicateOfLiveTurn || isDuplicateLiveTurnError(msg.error) ? (
            <div
              className="mt-1 flex w-full flex-col items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2.5"
              role="status"
              aria-live="polite"
            >
              <p className="break-words text-sm text-amber-200">ℹ️ {DUPLICATE_LIVE_TURN_AR}</p>
            </div>
          ) : (
            <div className="mt-1 flex w-full flex-col items-start gap-2 rounded-xl border border-red-400/25 bg-red-400/5 px-3 py-2.5">
              <p className="break-words text-sm text-red-300">⚠️ {stripTurnErrorCode(msg.error) || "الرد فشل"}</p>
              <button
                type="button"
                onClick={() => void useSelena.getState().retryLast(convKey)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface px-4 text-xs font-bold text-sl-ink transition-colors hover:bg-sl-surface2"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                إعادة المحاولة
              </button>
            </div>
          )
        ) : !streaming && msg.content ? (
          <MessageActions msg={msg} convKey={convKey} />
        ) : null}
      </div>
    </div>
  );
});
