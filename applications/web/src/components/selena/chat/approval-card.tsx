// ═══════════════════════════════════════════════════════════════════
// كارت الموافقة — "Selena like Muse" Phase 1 (candidate, render-only).
//
// بطاقة موافقة تظهر OUTSIDE the chat transcript (في درج فوق صندوق الكتابة،
// بجانب FilesBox/VaultPromptOverlay — لا تُضاف كرسالة في السجل أبدًا).
// المكوّن عرضي فقط: لا fetch ولا منطق خلفية ولا قرارات — يستقبل قائمة
// الموافقات المعلّقة + دالة ردّ واحدة من المتجر، ويعرضها.
//
// مصدر البيانات (Hermes، موجود فعلًا):
//   - أحداث `approval.request` / `approval.settled` من البوابة
//     (gateway/session_pending_controls.py — PendingControls)
//   - إعادة التشغيل: `approval.pending` RPC
//     (gateway/session_ancillary.py — approvals) يعيد المعلّق بعد الـrestart
//     لأن PendingControls.rehydrate يملأ الإسقاط من `muse_approvals`.
// الردّ: إطار `respond` عبر قناة الجلسة (gateway/session_controls.py —
//   respond → authority.respond → resolve_gateway_approval → الصف الدائم).
//   الردّ الاحتياطي اليوم: كتابة `/approve` في الشات (يعمل مع الصفوف الدائمة).
//
// هوية سيلينا: ذهبي على داكن (obsidian #10100F، ذهبي #DDB33F).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { AlertTriangle, Check, History, ShieldCheck, X } from "lucide-react";
import { cn } from "@/lib/utils";

// ── العقد: ما تبثّه البوابة في `approval.request` وما يرجعه `approval.pending`
export type ApprovalChoice = "once" | "session" | "always" | "deny";

export interface PendingApproval {
  requestId: string;
  /** اسم الأداة أو الأمر (مثال: send_email) — نص بشري، بلا أسرار أبدًا. */
  command: string;
  /** وصف الإجراء المطلوب بلغة بسيطة. */
  description: string;
  choices: ApprovalChoice[];
  /** true عندما أُعيد نشر البطاقة من الصف الدائم بعد إعادة تشغيل البوابة. */
  restored?: boolean;
}

const CHOICE_LABEL: Record<ApprovalChoice, string> = {
  once: "مرة واحدة",
  session: "لهذه الجلسة",
  always: "دائمًا",
  deny: "رفض",
};

export function ApprovalCard({
  approval,
  onRespond,
  busy = false,
}: {
  approval: PendingApproval;
  onRespond: (requestId: string, choice: ApprovalChoice) => void;
  busy?: boolean;
}) {
  const choices = approval.choices.length > 0 ? approval.choices : (["once", "deny"] as ApprovalChoice[]);
  return (
    <div
      role="alertdialog"
      aria-label="طلب موافقة"
      data-request-id={approval.requestId}
      className="w-full rounded-2xl border border-[#DDB33F]/50 bg-[#10100F] p-3 shadow-[0_0_0_1px_rgba(221,179,63,0.15),0_8px_24px_rgba(0,0,0,0.45)]"
    >
      <div className="flex items-start gap-2">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#DDB33F]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold leading-6 text-[#F7F5EF]">
            سيلينا تطلب إذنك قبل تنفيذ هذا الإجراء
          </p>
          {approval.restored ? (
            <p className="mt-0.5 flex items-center gap-1 text-xs leading-5 text-[#F4DE8A]">
              <History className="h-3.5 w-3.5" aria-hidden />
              استُعيد هذا الطلب بعد إعادة التشغيل — ما زال بانتظار قرارك.
            </p>
          ) : null}
          <p className="mt-1 break-words text-sm leading-6 text-[#F7F5EF]/85">
            {approval.description || approval.command}
          </p>
          <p className="mt-0.5 break-all font-mono text-[11px] leading-5 text-[#F7F5EF]/50" dir="ltr">
            {approval.command}
          </p>
        </div>
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DDB33F]" aria-hidden />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {choices.map((choice) =>
          choice === "deny" ? (
            <button
              key={choice}
              type="button"
              disabled={busy}
              onClick={() => onRespond(approval.requestId, choice)}
              className={cn(
                "rounded-xl border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-sm font-bold text-red-200",
                "hover:bg-red-500/20 disabled:opacity-50",
              )}
            >
              <span className="inline-flex items-center gap-1">
                <X className="h-4 w-4" aria-hidden /> {CHOICE_LABEL[choice]}
              </span>
            </button>
          ) : (
            <button
              key={choice}
              type="button"
              disabled={busy}
              onClick={() => onRespond(approval.requestId, choice)}
              className={cn(
                "rounded-xl border border-[#DDB33F]/60 bg-[#DDB33F] px-3 py-1.5 text-sm font-bold text-[#10100F]",
                "hover:bg-[#F4DE8A] disabled:opacity-50",
              )}
            >
              <span className="inline-flex items-center gap-1">
                <Check className="h-4 w-4" aria-hidden /> {CHOICE_LABEL[choice]}
              </span>
            </button>
          ),
        )}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-[#F7F5EF]/45">
        لن يُنفَّذ الإجراء إلا بعد موافقتك، و«مرة واحدة» تسمح بهذا الإجراء فقط — لا غيره.
      </p>
    </div>
  );
}

/** درج الموافقات: يُوضع فوق صندوق الكتابة (chat-view.tsx، بجانب FilesBox)،
 *  خارج قائمة الرسائل تمامًا. قائمة فارغة = لا شيء يُعرض. */
export function ApprovalTray({
  approvals,
  onRespond,
  busyId = null,
}: {
  approvals: PendingApproval[];
  onRespond: (requestId: string, choice: ApprovalChoice) => void;
  busyId?: string | null;
}) {
  if (approvals.length === 0) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-3 pb-2 sm:px-4" aria-live="polite">
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.requestId}
          approval={approval}
          onRespond={onRespond}
          busy={busyId === approval.requestId}
        />
      ))}
    </div>
  );
}
