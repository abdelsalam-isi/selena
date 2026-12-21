// ═══════════════════════════════════════════════════════════════════
// عرض الشات — قائمة الرسائل (تمرير ذكي) + شاشة الترحيب + الكومبوزر
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Flame, Globe, FileSearch, Layers, X } from "lucide-react";
import { useSelena, DRAFT_KEY } from "@/lib/selena/store";
import { MessageItem } from "./message-item";
import { AnnouncementCard } from "./announcement-card"; // ANNOUNCE-2026-11-15 (CANDIDATE)
import { SuggestionChips } from "./suggestion-chips"; // V35 (§24) — اقتراحات الخطوة الجاية
import { Composer, prefillComposer, openAttachPicker } from "./composer";
import ClarifyCard from "./clarify-card";
import { QuickActionChips } from "./quick-actions";
import { FilesBox } from "./files-box";
import { Skeleton } from "@/components/ui/skeleton";
import { MascotStatus } from "./mascot-status";

function QuickAction({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Search;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/qa flex w-full items-center justify-between rounded-xl px-4 py-4 text-start text-[15px] font-semibold text-sl-ink transition-colors hover:bg-white/[0.05]"
    >
      <span>{label}</span>
      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-all group-hover/qa:border-violet-400/50 group-hover/qa:text-violet-300">
        <Icon className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
    </button>
  );
}

/** B5-PATCH (٤ — إزالة الشات العادي): شاشة ترحيب السريع — التجربة
 * الافتراضية (شاشة الشات العادي القديمة اتشالت معه). */
function FastHero() {
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-6 px-4 py-10 text-center">
      <div className="sl-grad-bg flex h-[76px] w-[76px] items-center justify-center rounded-[24px] text-4xl shadow-[0_0_30px_var(--sl-glow)]">
        ⚡
      </div>
      <div className="space-y-2">
        <h1 className="text-3xl font-extrabold text-sl-ink">السريع</h1>
        <p className="text-base text-sl-dim">اسأل أي حاجة وخد رد فوري مختصر — من غير انتظار</p>
      </div>
      <div className="flex w-full flex-col gap-1">
        <QuickAction icon={Search} label="سؤال سريع" onClick={() => prefillComposer("باختصار: ")} />
        <QuickAction icon={Flame} label="الوضع الحي" onClick={() => setLiveOpen(true)} />
      </div>
    </div>
  );
}

/** شاشة ترحيب شات الشغل — كل القدرات مفتوحة + MoA */
function WorkHero() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-6 px-4 py-10 text-center">
      <div className="sl-grad-bg flex h-[76px] w-[76px] items-center justify-center rounded-[24px] text-4xl shadow-[0_0_30px_var(--sl-glow)]">
        💼
      </div>
      <div className="space-y-2">
        <h1 className="text-3xl font-extrabold text-sl-ink">شات الشغل</h1>
        <p className="text-base leading-7 text-sl-dim">
          سيلينا بكامل قدراتها: كل الأدوات والمهارات وبوابات MCP مفتوحة — وخلطة وكلاء (MoA) بتفكر وتنفذ وتدقق
          قبل التسليم
        </p>
      </div>
      <div className="flex w-full flex-col gap-1">
        <QuickAction icon={Globe} label="ابحث ونفّذ مهمة كاملة" onClick={() => prefillComposer("نفّذي لي مهمة كاملة: ")} />
        <QuickAction icon={FileSearch} label="حلّل ملفات (محرك الملفات تلقائي مع ٢+ ملف)" onClick={openAttachPicker} />
        <QuickAction icon={Layers} label="شغّل فريق وكلاء (سوارم)" onClick={() => prefillComposer("شغّلي فريق وكلاء على: ")} />
      </div>
      <QuickActionChips />
    </div>
  );
}

// ASK-AND-CHOOSE (W08/F7 2026-11-15) — كارت الاختيار فوق صندوق
// الكتابة مباشرة (جنب VaultPromptOverlay؛ مفيش أي زرار اتحرك):
// الـstore بيحمل clarifyRequest من SSE clarify.request؛ التأكيد
// بيبعت الإجابات المهيكلة لمسار الـprompt وبيعرض إيصال التسوية
// والتقرير جوّه الكارت؛ الفشل بيخلّي الكارت حي والخطأ جواه.
function ClarifyCardMount() {
  const clarifyRequest = useSelena((s) => s.clarifyRequest);
  const clarifyError = useSelena((s) => s.clarifyError);
  const answerClarify = useSelena((s) => s.answerClarify);
  const skipClarify = useSelena((s) => s.skipClarify);
  if (!clarifyRequest) return null;
  return (
    <div className="mx-auto w-full max-w-3xl px-3 pb-2 sm:px-4">
      <ClarifyCard
        request={clarifyRequest}
        onConfirm={answerClarify}
        onSkip={skipClarify}
        error={clarifyError}
      />
    </div>
  );
}

// VAULT-PROMPT (2026-10-07) — كارت البرومبت الآمن (خزنة/كود/2FA): البوابة
// بتبعت طلب سيرفر→عميل والـstore بيحوّله لـpromptRequest؛ هنا المستخدم بيكتب
// القيمة اللي بتتخزّن مشفّرة في الخزنة ومش بتشوفها الأداة.
function VaultPromptOverlay() {
  const promptRequest = useSelena((s) => s.promptRequest);
  const answerPrompt = useSelena((s) => s.answerPrompt);
  const [identifier, setIdentifier] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);

  // إعادة ضبط الحقول لما ييجي طلب جديد — المفتاح key على المكوّن الأب
  // بيعمل ده تلقائيًا، فمفيش setState جوه effect (react-hooks/set-state-in-effect).
  const [lastReqId, setLastReqId] = useState(promptRequest?.requestId);
  if (promptRequest?.requestId !== lastReqId) {
    setLastReqId(promptRequest?.requestId);
    setIdentifier("");
    setSecret("");
    setBusy(false);
  }

  if (!promptRequest) return null;
  const params = (promptRequest.params ?? {}) as {
    site?: unknown; origin?: unknown; backend?: unknown; display_name?: unknown;
  };
  const isSaveLogin = promptRequest.method === "vault.save_login";
  const isUnlock = promptRequest.method === "vault.unlock_prompt";
  const site = String(params.site ?? params.display_name ?? params.backend ?? "");
  const origin = String(params.origin ?? "");

  const submit = async (skip: boolean) => {
    if (busy) return;
    let value: string | null = null;
    if (!skip) {
      if (!secret) return;
      value = isSaveLogin ? JSON.stringify({ identifier: identifier.trim(), password: secret }) : secret;
    }
    setBusy(true);
    await answerPrompt(value);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-4 sm:items-center" dir="rtl">
      <div className="w-full max-w-md rounded-2xl border border-sl-line bg-[#15151f] p-5 shadow-xl">
        <div className="mb-1 text-[15px] font-bold text-sl-ink">
          {isSaveLogin ? "حفظ دخول في الخزنة 🔐" : isUnlock ? "فتح مدير كلمات السر 🔓" : "كود التحقق 🔢"}
        </div>
        <div className="mb-4 text-[13px] leading-6 text-sl-dim">
          {isSaveLogin
            ? `الموقع: ${site || origin} — اكتب بيانات الدخول؛ بتتخزّن مشفّرة ومش بتظهر للمساعد.`
            : isUnlock
              ? `اكتب كلمة السر الرئيسية لفتح ${site} (بتفضل في الذاكرة بس).`
              : `اكتب الكود اللي وصلك${site ? ` لـ${site}` : ""}.`}
        </div>
        {isSaveLogin && (
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="اسم المستخدم / الرقم"
            dir="ltr"
            className="mb-2 w-full rounded-xl border border-sl-line bg-transparent px-3 py-2 text-[14px] text-sl-ink outline-none focus:border-violet-400/60"
          />
        )}
        <input
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void submit(false); }}
          placeholder={isSaveLogin ? "كلمة السر" : isUnlock ? "كلمة السر الرئيسية" : "الكود"}
          dir="ltr"
          autoFocus
          className="mb-4 w-full rounded-xl border border-sl-line bg-transparent px-3 py-2 text-[14px] text-sl-ink outline-none focus:border-violet-400/60"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit(false)}
            className="flex-1 rounded-xl bg-violet-600 px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "..." : isSaveLogin ? "حفظ وتعبئة" : "إرسال"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit(true)}
            className="rounded-xl border border-sl-line px-4 py-2.5 text-[14px] font-semibold text-sl-dim disabled:opacity-50"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChatView() {
  const activeId = useSelena((s) => s.activeConversationId);
  const chatMode = useSelena((s) => s.chatMode);
  // HIDE-QUICK-CHAT: شاشة السريع للسوبر أدمن فقط — أي مستخدم عادي يرى
  // شاشة الشغل حتى لو وصل chatMode سريع لأي سبب.
  const isSuperAdmin = useSelena((s) => s.user?.role === "superadmin");
  const messages = useSelena((s) => s.messages);
  const messagesLoading = useSelena((s) => s.messagesLoading);
  const list = activeId ? messages[activeId] : messages[DRAFT_KEY];
  // EXECUTION-R3: F6 truncation banner — data loading is unchanged
  // (still newest-first cap server-side); this only surfaces the
  // total/truncated the API already returned, so a long conversation
  // no longer looks silently cut off at the top.
  // SURVEY-REPLY-TO-CHAT — الرد الصريح المجهّز + التقاط حي لرسالة الرد.
  const replyTarget = useSelena((s) => s.replyTarget);
  // ANNOUNCE-2026-11-15 (CANDIDATE): بطاقة إعلان العرض — يعيّنها
  // AnnouncementGate من حالة السيرفر؛ null = لا بطاقة.
  const announcement = useSelena((s) => s.announcement);
  const setReplyTarget = useSelena((s) => s.setReplyTarget);
  // آخر updatedAt شوفناه للجلسة النشطة — ref مش selector: الـselector
  // كان بيعيد تشغيل الـeffect (ويوقف الـtick الجاري) لحظة ما
  // refreshConversations يحدّث القايمة — فكان الـtick بيلغي نفسه دايمًا.
  const lastSeenUpdatedAt = useRef<string | null>(null);
  const conversationMeta = useSelena((s) => s.conversationMeta);
  const meta = activeId ? conversationMeta[activeId] : undefined;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [list, activeId]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  };

  // SURVEY-REPLY-TO-CHAT — التقاط حي لرسالة رد الاستطلاع: فحص خفيف كل
  // 15 ثانية (قايمة المحادثات بس، بلا رسايل): لو updatedAt الجلسة النشطة
  // اتغيّر — يعني رسالة جديدة دخلتها من السيرفر — نعيد جلب رسايلها
  // (الدمج الموجود بيحافظ على الصفوف المحلية). بلا تدخّل أثناء بث شغال.
  // + فحص فوري لما التاب يرجع ظاهر (الرد اللي وصل والمستخدم في تاب تاني
  // يظهر أول ما يرجع). الـeffect بيتعلّق بـactiveId بس — أي اعتماد على
  // updatedAt كان بيعيد تشغيله ويلغي الـtick الجاري (انظر الـref فوق).
  useEffect(() => {
    if (!activeId) return;
    lastSeenUpdatedAt.current =
      useSelena.getState().conversations.find((c) => c.id === activeId)?.updatedAt ?? null;
    let stopped = false;
    const tick = async () => {
      if (stopped || document.hidden) return;
      const st = useSelena.getState();
      const listNow = st.messages[activeId] ?? [];
      if (listNow.some((m) => m.status === "streaming")) return;
      try {
        await st.refreshConversations();
        if (stopped) return;
        const cur = useSelena.getState().conversations.find((c) => c.id === activeId)?.updatedAt ?? null;
        if (cur !== lastSeenUpdatedAt.current) {
          lastSeenUpdatedAt.current = cur;
          await useSelena.getState().refreshConversationMessages(activeId);
        }
      } catch {
        // best-effort — المحاولة الجاية بعد 15 ثانية.
      }
    };
    const t = window.setInterval(() => void tick(), 15_000);
    const onVis = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="slim-scroll min-h-0 flex-1 overflow-y-auto"
      >
        <MascotStatus />
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-3 pb-6 pt-[120px] sm:px-4">
          {messagesLoading && !list ? (
            <div className="flex flex-col gap-4 pt-4">
              <Skeleton className="ms-auto h-12 w-56 rounded-2xl bg-white/5" />
              <Skeleton className="h-4 w-72 rounded-full bg-white/5" />
              <Skeleton className="h-4 w-48 rounded-full bg-white/5" />
            </div>
          ) : !list || list.length === 0 ? (
            chatMode === "work" || !isSuperAdmin ? <WorkHero /> : <FastHero />
          ) : (
            <>
              {meta?.truncated ? (
                <p role="status" className="mx-auto mb-4 rounded-xl border border-sl-line bg-white/5 px-3 py-2 text-center text-xs leading-5 text-sl-dim">
                  عرض أحدث {list.length} من {meta.total} رسالة — الرسائل الأقدم غير معروضة حاليًا.
                </p>
              ) : null}
              {list.map((m) => (
                <MessageItem key={m.id} msg={m} convKey={activeId ?? DRAFT_KEY} />
              ))}
              {/* V35 (§24) — اقتراحات ذكية تحت آخر رد مكتمل (آخر رسالة
                  مساعدة + مش شغال/منتظر) — مولّدة من السياق الفعلي */}
              {(() => {
                const last = list[list.length - 1];
                const convId = activeId;
                if (
                  convId &&
                  last &&
                  last.role === "assistant" &&
                  last.status === "done" &&
                  !last.id.startsWith("tmp-") &&
                  (last.content ?? "").trim().length > 0
                ) {
                  return <SuggestionChips sessionId={convId} messageId={last.id} />;
                }
                return null;
              })()}
            </>
          )}
        </div>
      </div>
      <FilesBox sessionId={activeId} />
      <VaultPromptOverlay />
      <ClarifyCardMount />
      {replyTarget && replyTarget.conversationId === activeId ? (
        <div
          className="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 pb-1 sm:px-4"
          data-testid="survey-reply-chip"
        >
          <span className="min-w-0 flex-1 truncate text-xs leading-5 text-sl-dim">
            ردًا على: {replyTarget.excerpt}
          </span>
          <button
            type="button"
            onClick={() => setReplyTarget(null)}
            aria-label="إلغاء الرد"
            title="إلغاء"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {/* ANNOUNCE-2026-11-15 (CANDIDATE): بطاقة إعلان العرض فوق الـComposer. */}
      {announcement && announcement.show ? (
        <AnnouncementCard announcement={announcement} />
      ) : null}
      <Composer />
    </div>
  );
}
