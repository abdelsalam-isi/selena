// Selena ask-and-choose: clarify card renderer (W08/F7 rebuild).
//
// Rebuilt 2026-11-15 from the surviving specs (REVIEW-F7-FIX §3, sealed
// F7-run1 evidence) after the W08 candidate tree was lost.
//
// One question visible at a time (step navigation); an "أخرى — اكتب
// إجابتك" free-text row sits under each question's choices; choices and
// free text are staged in the draft until the user confirms; confirm
// sends the structured payload (all answers) and the settle receipt
// names the free-text answer when one was given.
//
// Props are deliberately store-free so the component is testable in
// isolation; chat-view.tsx wires it to the clarify slice of the store.
import { useMemo, useState } from "react";
import {
  OTHER_LABEL_AR,
  clarifyCloseOther,
  clarifyConfirmPayload,
  clarifyDraftComplete,
  clarifyNextStep,
  clarifyOpenOther,
  clarifyPrevStep,
  clarifyReceiptText,
  clarifyStageChoice,
  clarifyStageOtherText,
  clarifyVisibleQuestion,
  emptyDraft,
  type ClarifyAnswer,
  type ClarifyRequest,
  type ClarifySettledReceipt,
} from "@/lib/selena/clarify";

export interface ClarifyCardProps {
  request: ClarifyRequest;
  /** Called with the structured confirm payload; returns the settle
      receipt (shown in-card) or null when the settle failed -- a
      failed settle keeps the card live and surfaces the store error. */
  onConfirm: (payload: {
    requestId: string;
    parkId: string;
    answers: ClarifyAnswer[];
  }) => Promise<ClarifySettledReceipt | null | void> | void;
  /** Called when the user skips the card (settles with no answers --
      the turn resumes with the default report); returns the settle
      receipt, shown in-card like a confirm, or null on failure. */
  onSkip?: () => Promise<ClarifySettledReceipt | null | void> | void;
  /** Inline error from a failed confirm (card stays live). */
  error?: string | null;
  disabled?: boolean;
}

export default function ClarifyCard({
  request,
  onConfirm,
  onSkip,
  error,
  disabled,
}: ClarifyCardProps) {
  const [draft, setDraft] = useState(emptyDraft);
  const [confirming, setConfirming] = useState(false);
  const [receipt, setReceipt] = useState<ClarifySettledReceipt | null>(null);

  const question = clarifyVisibleQuestion(request, draft);
  const total = request.questions.length;
  const complete = clarifyDraftComplete(request, draft);
  const staged = question ? draft.staged[question.qid] : undefined;
  const otherOpen = question ? draft.otherOpen[question.qid] === true : false;
  const otherText = typeof staged === "string" ? staged : "";

  const receiptText = useMemo(() => {
    if (!receipt) return null;
    const payload = clarifyConfirmPayload(request, draft);
    return clarifyReceiptText(receipt, payload.answers, request);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt]);

  if (!question) return null;

  const confirm = async () => {
    if (!complete || confirming || disabled) return;
    setConfirming(true);
    try {
      const settled = await onConfirm(clarifyConfirmPayload(request, draft));
      if (settled && typeof settled === "object") setReceipt(settled);
    } finally {
      setConfirming(false);
    }
  };

  const skip = async () => {
    if (confirming || disabled) return;
    const settled = await onSkip?.();
    if (settled && typeof settled === "object") setReceipt(settled);
  };

  if (receipt) {
    return (
      <div
        data-testid="clarify-card"
        data-settlement={receipt.settlement}
        className="clarify-card clarify-card--settled"
        dir="rtl"
      >
        <div className="clarify-card__receipt">{receiptText}</div>
        {receipt.report ? (
          <div className="clarify-card__report">{receipt.report}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div data-testid="clarify-card" className="clarify-card" dir="rtl">
      <div className="clarify-card__head">
        <span className="clarify-card__step">
          سؤال {draft.step + 1} من {total}
        </span>
        <span className="clarify-card__title">{question.question}</span>
      </div>

      <div className="clarify-card__choices" role="group" aria-label={question.question}>
        {question.choices.map((choice, idx) => {
          const selected = question.multiSelect
            ? Array.isArray(staged) && staged.includes(idx)
            : staged === idx;
          return (
            <button
              key={`${question.qid}-${idx}`}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              data-choice-index={idx}
              className={
                "clarify-card__choice" +
                (selected ? " clarify-card__choice--selected" : "")
              }
              onClick={() =>
                setDraft((d) => clarifyStageChoice(d, question, idx))
              }
            >
              {choice}
            </button>
          );
        })}
      </div>

      {/* "أخرى" free-text row under this question's choices. */}
      <div className="clarify-card__other">
        {otherOpen ? (
          <input
            type="text"
            value={otherText}
            disabled={disabled}
            placeholder={OTHER_LABEL_AR}
            aria-label={OTHER_LABEL_AR}
            data-testid="clarify-other-input"
            onChange={(e) =>
              setDraft((d) =>
                clarifyStageOtherText(d, question.qid, e.target.value),
              )
            }
          />
        ) : (
          <button
            type="button"
            disabled={disabled}
            className="clarify-card__other-open"
            onClick={() => setDraft((d) => clarifyOpenOther(d, question.qid))}
          >
            {OTHER_LABEL_AR}
          </button>
        )}
        {otherOpen && otherText ? (
          <button
            type="button"
            disabled={disabled}
            className="clarify-card__other-clear"
            onClick={() => {
              setDraft((d) => clarifyStageOtherText(d, question.qid, ""));
              setDraft((d) => clarifyCloseOther(d, question.qid));
            }}
          >
            إلغاء
          </button>
        ) : null}
      </div>

      {error ? (
        <div className="clarify-card__error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="clarify-card__nav">
        {draft.step > 0 ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setDraft((d) => clarifyPrevStep(d))}
          >
            السابق
          </button>
        ) : (
          <span />
        )}
        {draft.step < total - 1 ? (
          <button
            type="button"
            disabled={disabled || staged === undefined}
            onClick={() => setDraft((d) => clarifyNextStep(d, request))}
          >
            التالي
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled || !complete || confirming}
            data-testid="clarify-confirm"
            onClick={confirm}
          >
            {confirming ? "جارٍ التأكيد…" : "تأكيد"}
          </button>
        )}
        {onSkip ? (
          <button
            type="button"
            disabled={disabled || confirming}
            className="clarify-card__skip"
            onClick={skip}
          >
            تخطَّ
          </button>
        ) : null}
      </div>
    </div>
  );
}
