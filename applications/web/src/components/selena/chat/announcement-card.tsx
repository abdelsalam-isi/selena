// ═══════════════════════════════════════════════════════════════════
// بطاقة إعلان العرض داخل الشات — CANDIDATE ONLY، 2026-11-15 (impl-card).
// تُركَّب في ChatView فوق الـComposer (حالة zustand من AnnouncementGate).
// زراران فقط:
// • "اشترك" → يسجّل قبولًا خادميًا (POST dismiss accepted) ثم
//   openPage("subscriptions") — صفحة الاشتراكات المسجّلة في page-registry.
// • "فكرني بعدين" → تأجيل حقيقي 24 ساعة (POST snooze) ثم إخفاء فوري.
// ✕ → رفض نهائي (POST dismiss dismissed).
// النص عربي بصوت المالك (قصير، مباشر، مصري). لا رقم هاتف في أي نص.
// النسخة تتبع copyVariant من السيرفر: "أول ٢٠" تظهر فقط عندما يكون
// العدّاد موصولًا ومعروفًا؛ وإلا تختفي الجملة ولا يُدَّعى العدد.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { useSelena } from "@/lib/selena/store";
import {
  ANNOUNCEMENT_COPY,
  ANNOUNCEMENT_ID,
  type AnnouncementState,
} from "@/lib/selena/announcement-gate-logic";

async function postJson(path: string, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function AnnouncementCard({ announcement }: { announcement: AnnouncementState }) {
  const openPage = useSelena((s) => s.openPage);
  const clearAnnouncement = useSelena((s) => s.clearAnnouncement);
  const [busy, setBusy] = useState<"subscribe" | "snooze" | "dismiss" | null>(null);

  const variant = announcement.copyVariant ?? "no-slots-claim";
  const copy = ANNOUNCEMENT_COPY[variant];
  const slotsLine =
    variant === "last-slots" && announcement.slotsRemaining !== null
      ? (copy.slotsLine ?? "").replace("{n}", String(announcement.slotsRemaining))
      : copy.slotsLine;

  const onSubscribe = async () => {
    if (busy) return;
    setBusy("subscribe");
    // القبول يُسجَّل أولًا (best-effort) — فشل الشبكة لا يمنع الاشتراك.
    await postJson("/selena/api/announcements/dismiss", {
      announcementId: ANNOUNCEMENT_ID,
      action: "accepted",
    });
    clearAnnouncement();
    openPage("subscriptions");
  };

  const onSnooze = async () => {
    if (busy) return;
    setBusy("snooze");
    const ok = await postJson("/selena/api/announcements/snooze", {
      announcementId: ANNOUNCEMENT_ID,
    });
    setBusy(null);
    // إخفاء فوري محلي؛ السيرفر مصدر الحقيقة عند الفحص التالي.
    // حتى لو فشل الطلب يختفي مؤقتًا — الفحص التالي يعيده إن لم يُحفَظ.
    void ok;
    clearAnnouncement();
  };

  const onDismiss = async () => {
    if (busy) return;
    setBusy("dismiss");
    await postJson("/selena/api/announcements/dismiss", {
      announcementId: ANNOUNCEMENT_ID,
      action: "dismissed",
    });
    clearAnnouncement();
  };

  return (
    <div
      className="mx-auto w-full max-w-3xl px-3 pb-2 sm:px-4"
      data-testid="announcement-card"
    >
      <div
        role="group"
        aria-label="عرض لفترة محدودة"
        className="relative flex flex-col gap-2 rounded-3xl border border-[#A97820] bg-[#10100F] p-4 shadow-[0_0_60px_rgba(221,179,63,0.15)]"
      >
        <button
          type="button"
          onClick={() => void onDismiss()}
          disabled={busy !== null}
          aria-label="إغلاق الإعلان"
          title="إغلاق"
          className="absolute start-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-[#F7F5EF]/60 transition-colors hover:bg-white/10 hover:text-[#F7F5EF]"
        >
          ✕
        </button>
        <p className="pe-6 text-[15px] font-extrabold leading-7 text-[#DDB33F]">
          {copy.headline}
        </p>
        <p className="text-[15px] leading-7 text-[#F7F5EF]/90">{copy.body}</p>
        {slotsLine ? (
          <p className="text-sm font-bold leading-6 text-[#F4DE8A]">{slotsLine}</p>
        ) : null}
        <div className="mt-1 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void onSubscribe()}
            disabled={busy !== null}
            className="rounded-full bg-[#DDB33F] px-5 py-2 text-sm font-extrabold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy === "subscribe" ? "جارٍ الفتح…" : "اشترك"}
          </button>
          <button
            type="button"
            onClick={() => void onSnooze()}
            disabled={busy !== null}
            className="rounded-full border border-[#A97820]/60 bg-white/5 px-5 py-2 text-sm font-bold text-[#F7F5EF] transition-colors hover:border-[#DDB33F] disabled:opacity-50"
          >
            {busy === "snooze" ? "تم…" : "فكرني بعدين"}
          </button>
        </div>
      </div>
    </div>
  );
}
