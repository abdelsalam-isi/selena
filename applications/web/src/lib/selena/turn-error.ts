// ═══════════════════════════════════════════════════════════════════
// LAST100 — Coded turn-error taxonomy (no migration, no new column).
// Problem proven by the last-100 analysis: Message.error collapsed all
// turn failures into generic templates (one of them identified from
// code alone as RECOVERY_TIMEOUT_ERROR in hermes-agent.ts — the
// recovery-window timeout after a Hermes WS drop, work mode only),
// and CreditUsage.errorClass collapsed into a single value, so the
// next measurement could neither prove nor exclude any mechanism.
// Fix: every turn-failure write path now stores
//   [stage:class] <existing Arabic user-facing message>
// The Arabic message is KEPT verbatim (only the code is prepended),
// so the UI text does not change meaning — the code is what the
// next last-100 re-measurement groups by.
//
// Vocabulary is adapted to what the code already distinguishes:
// stages: file-upload / file-extract / file-context (upload, Selena
//   extraction, and file-context preparation), hermes-submit (turn
//   never started on Hermes: session.create / submit never acked),
//   hermes-stream (turn started on Hermes, then failed/dropped),
//   tool / provider / cancel / interface / engine (local engine) /
//   recovery (stuck-stream healing after a restart).
// classes: extraction_failed / file_missing / file_too_large /
//   upload_failed / context_failed / tool_error /
//   provider_error / quota / timeout / cancelled / empty_result /
//   gateway_error / session_busy / unknown. No provider code is invented here:
//   classifyTurnError only maps strings the code already produces
//   (429/quota tokens, timeout/recovery wording, cancel, file
//   extraction-error codes); anything else is "unknown" with its
//   stage, which is itself diagnostic (unknown + stage narrows it).
// Pure module: no DB, no imports — safe for routes, engine,
// hermes-agent, scheduler and turn-recovery alike.
// ═══════════════════════════════════════════════════════════════════

export type TurnErrorStage =
  | "file-upload"
  | "file-extract"
  | "file-context"
  | "hermes-submit"
  | "hermes-stream"
  | "tool"
  | "provider"
  | "cancel"
  | "interface"
  | "engine"
  | "phase1"
  | "recovery";

export type TurnErrorClass =
  | "extraction_failed"
  | "file_missing"
  | "file_too_large"
  | "upload_failed"
  | "context_failed"
  | "tool_error"
  | "provider_error"
  | "quota"
  | "timeout"
  | "cancelled"
  | "empty_result"
  | "gateway_error"
  | "session_busy"
  | "unknown";

// P409-20261115 — the stage class MUST include digits: stage
// "phase1" contains a "1", so the old [a-z-]+ never matched any
// [phase1:...] code — stripTurnErrorCode / parseTurnErrorCode /
// codeTurnError-idempotency silently did nothing for phase1 errors,
// which is exactly how "[phase1:gateway_error]" reached the owner's
// screen verbatim. Same fix in the global variant below.
const CODE_RE = /^\[([a-z0-9-]+):([a-z0-9_]+)\]\s*/;

/** Prepend the stable code, keeping the existing Arabic message. Idempotent: an already-coded message is returned unchanged. */
export function codeTurnError(stage: TurnErrorStage, cls: TurnErrorClass, userMessageAr: string): string {
  const msg = String(userMessageAr || "").trim() || "الدور فشل بدون رسالة خطأ من المزود/الجسر";
  if (CODE_RE.test(msg)) return msg;
  return `[${stage}:${cls}] ${msg}`;
}

/** Parse a coded error back into stage/class (null when uncoded — i.e. a pre-fix row). */
export function parseTurnErrorCode(error: string | null | undefined): { stage: string; cls: string } | null {
  if (!error) return null;
  const m = CODE_RE.exec(error.trim());
  return m ? { stage: m[1], cls: m[2] } : null;
}

// FLICKER-FIX (2026-11-09): strip a leading `[stage:class]` code for
// display. Codes are a server-side measurement device — they must NEVER
// reach the user (owner standing rule 2026-11-04: no technical details
// in the UI). Safe on plain text: returns it unchanged.
export function stripTurnErrorCode(error: string | null | undefined): string {
  return String(error ?? "").trim().replace(CODE_RE, "").trim();
}

// C2-FIX (2026-11-09): global variant of stripTurnErrorCode. The
// leading-only strip above cannot reach a code embedded MID-TEXT —
// and attach-failure reasons land mid-text in reply content via
// buildAttachFailureNotice (hermes-context.ts). Removes every
// `[stage:class]` marker anywhere in the text; plain text (no marker)
// is returned unchanged. Codes stay in server logs / moaMeta — this
// only cleans what the user sees.
const CODE_RE_GLOBAL = /\[[a-z0-9-]+:[a-z0-9_]+\]\s*/g;

export function stripTurnErrorCodes(text: string | null | undefined): string {
  return String(text ?? "").replace(CODE_RE_GLOBAL, "").trim();
}

// TEMP-ERROR-FIX (2026-11-08): رسالة مكررة أثناء دور حي — حارس البوابة
// بيرفض إدراج الرسالة المكررة (error 4009: "This message duplicates
// the live turn's message...")، وده مش فشل حقيقي: الرد الأول لسه شغال
// وهيوصل. النص العربي الواحد ده هو اللي بيتعرض للمستخدم في كل الطبقات
// (الجسر + المتجر + الرسالة) عشان الرسالة تبقى صادقة ومتسقة، ومن غير
// أي دعوة لإعادة المحاولة (إعادة الإرسال هتفشل تاني بنفس السبب).
export const DUPLICATE_LIVE_TURN_AR =
  "الرسالة دي اتبعتت قبل كده والرد الأول لسه شغال — استنى يخلص وهيوصلك";

/** true when a raw/coded error is the live-turn duplicate guard —
// matches the gateway's English wording and the Arabic text above
// (in case it already arrived translated). Applied to error strings
// only, never to user content. */
export function isDuplicateLiveTurnError(raw: string | null | undefined): boolean {
  const t = String(raw ?? "");
  return /duplicates the live turn/i.test(t) || t.includes("اتبعتت قبل كده");
}

// SESSION-BUSY-20261117 — true when a raw/coded error is the gateway's
// 4009 "session busy" refusal (the stale-`running` window: the previous
// turn ended but the gateway still holds the session busy — incident
// 2026-11-16 21:19:14 EET, `[hermes-stream:unknown] Error: session busy`,
// 915 ms, turn never started). Matches the gateway's exact strings:
// bare "session busy" (methods_prompt.py:1208 RPC 4009; compute_host.py:694
// turn.error, surfaced as "Error: session busy"), the suffixed variants
// ("session busy — wait for…"), and the typed reason `session_busy`.
//
// THE OTHER 4009 IS EXCLUDED FIRST, explicitly: the duplicate-submit
// guard ("This message duplicates the live turn's message…") means the
// first copy is running and WILL deliver — retrying it would double-send.
// The two gateway strings are disjoint by construction (the duplicate text
// contains no "session busy"), but the exclusion is written out so a future
// gateway rewording can never silently turn a duplicate into a retry.
// Also excludes the other 4009s that merely contain "busy" in prose
// ("subagent still running" has no "session busy" and never matches).
// Accepts Error objects (the WS layer rejects with Error(message)) as
// well as raw strings. Applied to error strings only, never user content.
export function isSessionBusyError(raw: unknown): boolean {
  const t = raw instanceof Error ? raw.message : String(raw ?? "");
  if (isDuplicateLiveTurnError(t)) return false;
  return /session[ _]busy/i.test(t);
}

/**
 * Classify a raw failure string. Explicit class/stage hints win; the
 * regex rules below only map wording the codebase already emits.
 * Order matters: cancel first (a cancelled turn must never be
 * re-reported as a provider/tool failure), then session-busy (a busy
 * rejection must never be re-reported as quota/timeout — it has its
 * own retry budget and its own code), then quota, then timeout,
 * then file, then gateway.
 */
export function classifyTurnError(
  raw: string | null | undefined,
  fallbackStage: TurnErrorStage
): { stage: TurnErrorStage; cls: TurnErrorClass } {
  const msg = String(raw ?? "");
  if (/cancelled|TurnCancelled|اتلغى|تم إلغاء/i.test(msg)) {
    return { stage: "cancel", cls: "cancelled" };
  }
  // SESSION-BUSY-20261117 — the stale-`running` rejection. Its own class
  // (not gateway_error/unknown) so the next measurement can count busy
  // retries and busy exhaustion separately. The duplicate guard never
  // reaches here: isSessionBusyError excludes it first.
  if (isSessionBusyError(msg)) {
    return { stage: fallbackStage, cls: "session_busy" };
  }
  if (/429|resource_exhausted|rate.?limit|quota|exceeded your|requires available credits|insufficient credits|billing_hard_limit|نفدت الحصة|الكوتا/i.test(msg)) {
    return { stage: "provider", cls: "quota" };
  }
  if (/timeout|timed out|انقطع الاتصال|انتهت مهلة|مهلة الدور|P7-WATCHDOG/i.test(msg)) {
    // A recovery/timeout on the Hermes path keeps the Hermes stage so
    // the next measurement can split submit-vs-stream timeouts; on any
    // other path the fallback stage is kept with the timeout class.
    // (Deliberately NOT matching "استرداد/recovery" wording: gap-
    // recovery texts contain it without being timeouts.)
    return { stage: fallbackStage, cls: "timeout" };
  }
  if (/storage_failed|تعذر حفظ الملف/i.test(msg)) {
    return { stage: "file-upload", cls: "upload_failed" };
  }
  if (/pdf_text_extraction_empty|pdf_extraction_failed|extraction_failed|extraction|تعذر استخراج|docx_|transcript_failed|text_empty/i.test(msg)) {
    return { stage: "file-extract", cls: "extraction_failed" };
  }
  if (/context_failed|تعذر ربط|فشل ربط/i.test(msg)) {
    return { stage: "file-context", cls: "context_failed" };
  }
  if (/file_not_found|bytes_unavailable|الملف .* غير موجود|الملف المختار غير متاح|تعذرت قراءة الملف/i.test(msg)) {
    return { stage: "file-context", cls: "file_missing" };
  }
  if (/too_large|تجاوز حد|file_too_large|20MB|5MB/i.test(msg)) {
    return { stage: "file-context", cls: "file_too_large" };
  }
  if (/البوابة|gateway|hermes/i.test(msg) && (fallbackStage === "hermes-submit" || fallbackStage === "hermes-stream")) {
    return { stage: fallbackStage, cls: "gateway_error" };
  }
  if (/401|403|user not found|invalid api key|api key|unauthorized|502|503|504|provider|المزوّد/i.test(msg)) {
    return { stage: "provider", cls: "provider_error" };
  }
  if (/tool|أداة/i.test(msg)) {
    return { stage: "tool", cls: "tool_error" };
  }
  return { stage: fallbackStage, cls: "unknown" };
}
