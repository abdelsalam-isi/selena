// ═══════════════════════════════════════════════════════════════════
// بوابة الاستطلاع — تُركَّب في AppShell بعد الإقلاع.
// ثبت 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط، بلا نشر).
// التغييرات عن النسخة السابقة:
//   • لا فتح إطلاقًا أثناء دور شغال: كل زناد (تحميل، 60 ثانية، تركيز،
//     بعد رسالة) يمر عبر حارس واحد — لو أي رسالة مساعد streaming أو
//     waiting في أي محادثة، يُحفَظ الطلب معلّقًا (pending) بدل الفتح.
//     عند انتهاء الدور (busy→idle) يُفتح إن لم يرسل المستخدم رسالة
//     جديدة في الأثناء (إرسال جديد = مهمة جديدة → يُلغى المعلق).
//   • التسجيل: الفتح الفعلي وحده يُسجَّل انطباعًا (shownAt + السبب +
//     المتغير + الزناد) عبر POST /survey/impression — لا استدعاء status.
//   • المتغير من status يمرَّر للمودال (full/satisfaction/intent_followup)
//     فيُسأل Q5 فقط عند الاستخدام المستدام.
//   • بعد إرسال ناجح: النافذة تختفي والسيرفر لن يعيد إظهار الإجابة
//     الكاملة أبدًا. النافذة إجبارية (أمر المالك 2026-11-11): بلا
//     إغلاق/تأجيل — تُغلق فقط بالإرسال الناجح.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSelena, DRAFT_KEY } from "@/lib/selena/store";
import { isTurnInFlight } from "@/lib/selena/survey-gate-logic";
import type { SurveyVariant } from "@/lib/selena/survey-gate-logic";
import { SurveyModal } from "./survey-modal";

type StatusData = {
  show?: boolean;
  reason?: string;
  variant?: SurveyVariant | null;
};

type Trigger = "load" | "poll" | "focus" | "post-message" | "post-turn";

type PendingShow = { variant: SurveyVariant; reason: string; userCount: number };

function countUserMessages(messages: Record<string, { role?: string }[]>): number {
  let n = 0;
  for (const [key, list] of Object.entries(messages ?? {})) {
    if (key === DRAFT_KEY) continue;
    for (const m of list ?? []) if (m?.role === "user") n += 1;
  }
  return n;
}

export function SurveyGate() {
  const [open, setOpen] = useState(false);
  const [variant, setVariant] = useState<SurveyVariant>("satisfaction");
  const openRef = useRef(false);
  const busyRef = useRef(false);
  const pendingRef = useRef<PendingShow | null>(null);
  const lastCountRef = useRef(-1);
  const checkRef = useRef<(trigger: Trigger) => void>(() => {});

  const openWith = useCallback((v: SurveyVariant, reason: string, trigger: Trigger) => {
    if (openRef.current) return;
    openRef.current = true;
    pendingRef.current = null;
    setVariant(v);
    setOpen(true);
    // انطباع عند الفتح الفعلي فقط — فشل التسجيل لا يمنع العرض.
    void fetch("/selena/api/survey/impression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, variant: v, trigger }),
    }).catch(() => undefined);
  }, []);

  const check = useCallback(
    async (trigger: Trigger) => {
      try {
        const res = await fetch("/selena/api/survey/status", { cache: "no-store" });
        if (!res.ok) return; // غير مسجّل أو خطأ شبكة — لا نظهر شيئًا.
        const data = (await res.json()) as StatusData;
        if (data.show !== true || !data.variant) {
          pendingRef.current = null;
          return;
        }
        if (openRef.current) return;
        if (busyRef.current) {
          // دور شغال: لا نفتح إطلاقًا — يُعلَّق حتى انتهائه.
          if (!pendingRef.current) {
            pendingRef.current = {
              variant: data.variant,
              reason: data.reason ?? "unknown",
              userCount: lastCountRef.current,
            };
          }
          return;
        }
        openWith(data.variant, data.reason ?? "unknown", trigger);
      } catch {
        /* شبكة واقعة — لا نحجب المستخدم بخطأ */
      }
    },
    [openWith],
  );

  useEffect(() => {
    checkRef.current = check;
  }, [check]);

  useEffect(() => {
    // خط أساس عدد رسائل المستخدم منذ التركيب (حتى لا يُحسَب أول تغيير
    // في المخزن رسالة جديدة، وحتى يحمل أي تعليق عددًا حقيقيًا).
    lastCountRef.current = countUserMessages(
      (useSelena.getState().messages ?? {}) as Record<string, { role?: string }[]>,
    );
    void check("load");
    const t = window.setInterval(() => void check("poll"), 60_000);
    const onFocus = () => void check("focus");
    window.addEventListener("focus", onFocus);
    // مراقبة مخزن الرسائل — بلا تعديل فيه:
    // (أ) رسالة مستخدم جديدة → إعادة فحص بعد 800ms (السيرفر مصدر الحقيقة)؛
    //     إرسال جديد أثناء تعليق يُلغي المعلق (مهمة جديدة بدأت).
    // (ب) انتهاء دور شغال (busy→idle) → فتح المعلق إن وُجد ولم يرسل
    //     المستخدم رسالة جديدة في الأثناء.
    const unsub = useSelena.subscribe((s) => {
      const messages = (s.messages ?? {}) as Record<string, { role?: string; status?: string }[]>;
      const busy = isTurnInFlight(messages);
      const wasBusy = busyRef.current;
      busyRef.current = busy;
      const n = countUserMessages(messages);
      if (lastCountRef.current === -1) {
        lastCountRef.current = n;
        if (pendingRef.current) pendingRef.current.userCount = n;
        return;
      }
      if (n !== lastCountRef.current) {
        lastCountRef.current = n;
        pendingRef.current = null;
        window.setTimeout(() => void checkRef.current("post-message"), 800);
        return;
      }
      if (
        wasBusy &&
        !busy &&
        pendingRef.current &&
        !openRef.current &&
        lastCountRef.current === pendingRef.current.userCount
      ) {
        const p = pendingRef.current;
        openWith(p.variant, p.reason, "post-turn");
      }
    });
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [check, openWith]);

  const close = useCallback(() => {
    openRef.current = false;
    pendingRef.current = null;
    setOpen(false);
  }, []);

  if (!open) return null;
  return <SurveyModal variant={variant} onSubmitted={close} />;
}
