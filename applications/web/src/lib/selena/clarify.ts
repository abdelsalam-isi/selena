// Selena ask-and-choose: clarify types + store helpers (W08/F7 rebuild).
//
// Rebuilt 2026-11-15 from the surviving specs (REVIEW-F7-FIX §3, sealed
// F7-run1 evidence) after the W08 candidate tree was lost. The card shows
// ONE question at a time (step navigation); the "أخرى" row under each
// question's choices captures free text; confirm sends the structured
// payload (all answers) to the prompt route, which settles the parked
// turn and returns the report + settle receipt.
//
// Wire shape (must match agent/clarify_wiring.py publish payload):
//   { requestId, sessionId, questions: [{ qid, question, choices,
//     multiSelect }] }
// Answer payload (POST /selena/api/chat/prompt, clarify branch):
//   { requestId, clarify: { parkId, answers: [{ qid, choice_index?,
//     choice_indices?, text? }] } }

export const OTHER_LABEL_AR = "أخرى — اكتب إجابتك";

export interface ClarifyQuestion {
  qid: string;
  question: string;
  choices: string[];
  multiSelect: boolean;
}

export interface ClarifyRequest {
  requestId: string;
  sessionId: string;
  parkId: string;
  turnId?: string;
  questions: ClarifyQuestion[];
}

export type ClarifyAnswer =
  | { qid: string; choice_index: number }
  | { qid: string; choice_indices: number[] }
  | { qid: string; text: string };

export interface ClarifyConfirmPayload {
  requestId: string;
  parkId: string;
  answers: ClarifyAnswer[];
}

export interface ClarifySettledReceipt {
  requestId: string;
  parkId: string;
  settlement: "answered" | "expired_resumed" | "timed_out";
  format?: string;
  report?: string;
  resumeNote?: string;
  chosen?: string | null;
}

/** A free-text ("أخرى") answer is staged per question until confirm. */
export interface ClarifyDraft {
  /** qid -> staged choice index(es) or free text. */
  staged: Record<string, number | number[] | string>;
  /** The question currently visible (one at a time). */
  step: number;
  /** qid -> true while its "أخرى" row is open. */
  otherOpen: Record<string, boolean>;
}

export function emptyDraft(): ClarifyDraft {
  return { staged: {}, step: 0, otherOpen: {} };
}

/** Step navigation: one question visible at a time. */
export function clarifyStepCount(request: ClarifyRequest): number {
  return request.questions.length;
}

export function clarifyNextStep(draft: ClarifyDraft, request: ClarifyRequest): ClarifyDraft {
  const max = Math.max(0, request.questions.length - 1);
  return { ...draft, step: Math.min(draft.step + 1, max) };
}

export function clarifyPrevStep(draft: ClarifyDraft): ClarifyDraft {
  return { ...draft, step: Math.max(0, draft.step - 1) };
}

export function clarifyVisibleQuestion(
  request: ClarifyRequest,
  draft: ClarifyDraft,
): ClarifyQuestion | null {
  return request.questions[draft.step] ?? null;
}

/** Stage a single-choice tap. A multiSelect question accumulates taps. */
export function clarifyStageChoice(
  draft: ClarifyDraft,
  question: ClarifyQuestion,
  choiceIndex: number,
): ClarifyDraft {
  if (question.multiSelect) {
    const prev = draft.staged[question.qid];
    const list = Array.isArray(prev) ? [...prev] : [];
    const at = list.indexOf(choiceIndex);
    if (at >= 0) list.splice(at, 1);
    else list.push(choiceIndex);
    list.sort((a, b) => a - b);
    return { ...draft, staged: { ...draft.staged, [question.qid]: list } };
  }
  return {
    ...draft,
    staged: { ...draft.staged, [question.qid]: choiceIndex },
    otherOpen: { ...draft.otherOpen, [question.qid]: false },
  };
}

/** Stage free text from the "أخرى" row (replaces any staged choice). */
export function clarifyStageOtherText(
  draft: ClarifyDraft,
  qid: string,
  text: string,
): ClarifyDraft {
  const staged = { ...draft.staged };
  const otherOpen = { ...draft.otherOpen };
  if (text.trim()) staged[qid] = text.trim();
  else delete staged[qid];
  otherOpen[qid] = true;
  return { ...draft, staged, otherOpen };
}

export function clarifyOpenOther(draft: ClarifyDraft, qid: string): ClarifyDraft {
  return { ...draft, otherOpen: { ...draft.otherOpen, [qid]: true } };
}

export function clarifyCloseOther(draft: ClarifyDraft, qid: string): ClarifyDraft {
  const otherOpen = { ...draft.otherOpen };
  delete otherOpen[qid];
  return { ...draft, otherOpen };
}

/** True when every question has a staged answer (choice or free text). */
export function clarifyDraftComplete(
  request: ClarifyRequest,
  draft: ClarifyDraft,
): boolean {
  return request.questions.every((q) => draft.staged[q.qid] !== undefined);
}

/** Build the confirm payload: all answers, in question order. */
export function clarifyConfirmPayload(
  request: ClarifyRequest,
  draft: ClarifyDraft,
): ClarifyConfirmPayload {
  const answers: ClarifyAnswer[] = request.questions.map((q) => {
    const staged = draft.staged[q.qid];
    if (typeof staged === "string") return { qid: q.qid, text: staged };
    if (Array.isArray(staged)) return { qid: q.qid, choice_indices: staged };
    return { qid: q.qid, choice_index: staged as number };
  });
  return { requestId: request.requestId, parkId: request.parkId, answers };
}

/** The settle receipt names the free-text answer when one was given. */
export function clarifyReceiptText(
  receipt: ClarifySettledReceipt,
  answers: ClarifyAnswer[],
  request: ClarifyRequest,
): string {
  const free = answers.filter(
    (a): a is { qid: string; text: string } =>
      typeof (a as { text?: unknown }).text === "string",
  );
  const byQid = new Map(request.questions.map((q) => [q.qid, q.question]));
  const parts = free.map(
    (a) => `${byQid.get(a.qid) ?? a.qid}: ${a.text}`,
  );
  const base =
    receipt.settlement === "expired_resumed"
      ? "وصل ردك بعد انتهاء المهلة — كمّلت على اختيارك."
      : "تم — كمّلت على اختيارك.";
  return parts.length ? `${base} (${parts.join("؛ ")})` : base;
}

/** Validate an inbound clarify.request event payload (defensive: the
 *  gateway publishes one event per question; the store groups by
 *  requestId into one card). Returns null when the payload is unusable. */
export function parseClarifyRequest(raw: unknown): ClarifyRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const requestId = typeof d.requestId === "string" ? d.requestId : "";
  const questions = Array.isArray(d.questions) ? d.questions : [];
  if (!requestId || questions.length === 0) return null;
  const parsed: ClarifyQuestion[] = [];
  for (const q of questions) {
    if (!q || typeof q !== "object") return null;
    const qq = q as Record<string, unknown>;
    if (typeof qq.qid !== "string" || typeof qq.question !== "string") return null;
    if (!Array.isArray(qq.choices) || qq.choices.length < 2) return null;
    parsed.push({
      qid: qq.qid,
      question: qq.question,
      choices: qq.choices.map(String),
      multiSelect: qq.multiSelect === true,
    });
  }
  return {
    requestId,
    sessionId: typeof d.sessionId === "string" ? d.sessionId : "",
    parkId: typeof d.parkId === "string" ? d.parkId : "",
    turnId: typeof d.turnId === "string" ? d.turnId : undefined,
    questions: parsed,
  };
}
