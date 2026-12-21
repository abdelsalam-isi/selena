// ═══════════════════════════════════════════════════════════════════
// بوابة الإعلان — تُركَّب في AppShell بجانب SurveyGate.
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم تُنشر، لم تُركَّب حيًا.
// على نمط SurveyGate تمامًا:
// • فحص GET /selena/api/announcements/status عند التحميل + كل 60 ثانية
//   + عند التركيز + بعد رسالة/دور (السيرفر مصدر الحقيقة).
// • لا ظهور إطلاقًا أثناء دور شغال: كل زناد يمر عبر حارس واحد — لو أي
//   رسالة مساعد streaming أو waiting في أي محادثة، يُحفَظ الطلب معلّقًا
//   حتى انتهاء الدور (isTurnInFlight من survey-gate-logic).
// • الظهور الفعلي وحده يُسجَّل انطباعًا عبر POST /announcements/impression.
// • الحالة تعيش في zustand (announcement) فيرسمها ChatView فوق الـComposer.
// • فشل الشبكة/401 = لا بطاقة، بلا خطأ للمستخدم.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef } from "react";
import { useSelena, DRAFT_KEY } from "@/lib/selena/store";
import { isTurnInFlight } from "@/lib/selena/survey-gate-logic";
import { ANNOUNCEMENT_ID, type AnnouncementState } from "@/lib/selena/announcement-gate-logic";

type Trigger = "load" | "poll" | "focus" | "post-message" | "post-turn";

type PendingShow = { state: AnnouncementState; userCount: number };

function countUserMessages(messages: Record<string, { role?: string }[]>): number {
  let n = 0;
  for (const [key, list] of Object.entries(messages ?? {})) {
    if (key === DRAFT_KEY) continue;
    for (const m of list ?? []) if (m?.role === "user") n += 1;
  }
  return n;
}

export function AnnouncementGate() {
  const busyRef = useRef(false);
  const pendingRef = useRef<PendingShow | null>(null);
  const lastCountRef = useRef(-1);
  const shownRef = useRef(false);
  const checkRef = useRef<(trigger: Trigger) => void>(() => {});

  const showWith = useCallback((state: AnnouncementState, trigger: Trigger) => {
    pendingRef.current = null;
    useSelena.getState().setAnnouncement(state);
    if (!shownRef.current) {
      shownRef.current = true;
      // انطباع عند الظهور الفعلي فقط — فشل التسجيل لا يمنع العرض.
      void fetch("/selena/api/announcements/impression", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ announcementId: ANNOUNCEMENT_ID, trigger }),
      }).catch(() => undefined);
    }
  }, []);

  const check = useCallback(
    async (trigger: Trigger) => {
      try {
        const res = await fetch("/selena/api/announcements/status", { cache: "no-store" });
        if (!res.ok) return; // غير مسجّل أو خطأ شبكة — لا نظهر شيئًا.
        const data = (await res.json()) as AnnouncementState;
        if (data.show !== true) {
          pendingRef.current = null;
          shownRef.current = false;
          useSelena.getState().clearAnnouncement();
          return;
        }
        if (busyRef.current) {
          // دور شغال: لا نظهر إطلاقًا — يُعلَّق حتى انتهائه.
          if (!pendingRef.current) {
            pendingRef.current = { state: data, userCount: lastCountRef.current };
          }
          return;
        }
        showWith(data, trigger);
      } catch {
        /* شبكة واقعة — لا نحجب المستخدم بخطأ */
      }
    },
    [showWith],
  );

  useEffect(() => {
    checkRef.current = check;
  }, [check]);

  useEffect(() => {
    lastCountRef.current = countUserMessages(
      (useSelena.getState().messages ?? {}) as Record<string, { role?: string }[]>,
    );
    void check("load");
    const t = window.setInterval(() => void check("poll"), 60_000);
    const onFocus = () => void check("focus");
    window.addEventListener("focus", onFocus);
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
        lastCountRef.current === pendingRef.current.userCount
      ) {
        const p = pendingRef.current;
        showWith(p.state, "post-turn");
      }
    });
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [check, showWith]);

  // البطاقة نفسها يرسمها ChatView من الـstore — البوابة بلا واجهة.
  return null;
}
