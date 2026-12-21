// ═══════════════════════════════════════════════════════════════════
// Phase 1 fast path — server-side client + turn runner (SHARED by
// POST /selena/api/chat and POST /api/v1/chat; do not implement twice).
//
// Shape A (MAP §3a): the :3100 route calls the Phase 1 service itself
// over loopback (127.0.0.1:18950). No nginx change, no CORS issue, and
// the Bearer token NEVER reaches the browser and is NEVER logged or
// stored — it is minted per request from the caller's dashboard session
// cookie and lives only in this request's memory.
//
// Turn shape mirrors runTurn (engine.ts) exactly: the same Prisma user
// + assistant-"streaming" rows, the same buffer.ts stream (appendDelta
// / finishStream / failStream / cancelStream) so the existing
// GET /selena/api/chat/stream SSE and the client's EventSource work
// unchanged, and the same post-turn charge (chargeModelUsage) from the
// Phase 1 run's reported usage.
//
// QUOTA — charge path, DECIDED (MAP §4a option (i)):
//   * The :3100 daily budget is charged ONCE, after `done`, from the
//     Phase 1 run's own usage (done-event `usage`, else GET /v1/runs/{id}),
//     via the SAME chargeModelUsage() the gateway path uses, with the
//     SAME messageId — which is idempotent per messageId
//     (Setting `budget.charged.<messageId>`), so a retry/crash can
//     never double-charge.
//   * Phase 1's own quota.db is a SEPARATE, service-side enforcement
//     gate (pre-turn 8000-token reserve + post-turn record). It is NOT
//     the :3100 daily budget and nothing in it feeds the owner-visible
//     `300,000 / 300,000` counter. Two ledgers, two budgets, one charge
//     against each — never a double charge against either.
//   * A failed/cancelled fast turn is NEVER charged (only DONE turns
//     charge, exactly as in engine.ts); the :3100 reservation made by
//     the route settles via the existing sweep, keyed on message status.
//
// FAILURE — fail-closed, no silent fallback (MAP §3c):
//   * Exchange failure (no token) happens BEFORE the fast branch is
//     entered — the caller falls back to the gateway path with the
//     SAME reservation (logged + counted; nothing reserved twice).
//   * PHASE1-409 (2026-11-15) — a 409 from POST /v1/runs (a previous
//     run on this conversation is still closing) is NEVER a user-facing
//     error card any more: the turn WAITS its turn in a per-session
//     FIFO slot and retries the create until the lease frees (bounded
//     budget, cancel-aware), then runs normally. Rationale, proven
//     from the live incident (session f746dfb3, 2026-11-15 11:59:08
//     UTC): the "صح" turn was queued (202) while the "مبسوطه" turn
//     still held the server lease, the pump's serial branch started it
//     through startTurn's fast branch with no phase1-active guard, and
//     the 409 failed the row. Only if the wait budget is exhausted
//     does the turn fail honestly (same Arabic card as before).
//   * ANY other failure after the run started (429/503/5xx, SSE with no
//     terminal event, `error` event) settles the row `failed` with an
//     honest Arabic card. NO automatic gateway re-run (would
//     double-charge / double-deliver and hide the outage).
//   * Cancel / Stop cancels the Phase 1 run and settles the partial
//     bubble as `interrupted` (see tryCancelPhase1Turn, called from
//   engine.cancelTurn, plus the pump's own cancel polling).
// ═══════════════════════════════════════════════════════════════════

import { db } from "@/lib/db";
import {
  createStream,
  pushEvent,
  appendDelta,
  finishStream,
  failStream,
  cancelStream,
  getStream,
  isCancelRequested,
  clearCancel,
  type TurnStream,
} from "./buffer";
import { chargeModelUsage } from "./plan-quota";
import { recordTurnStart, finishTurn, consumeStreamTelemetry, recordStreamActivity } from "./turn-timing";
import { cancelPinFields, terminalTimingWithWall, type CancelReason } from "./cancel-reason";
import { codedFailureData } from "./file-stage";
import { emitPetState } from "./pet-events";
import { PHASE1_MAX_CHARS } from "./phase1-eligibility";
import { NAME_ADDRESS_RULE, nameAddressLine, resolveAddressName } from "./persona"; // NAME-ADDRESS 2026-11-15
import { sanitizeAssistantOutput } from "./output-sanitize"; // SESSION-AUDIT 2026-11-16 — P-H4/P-H5/P-H6 deterministic filter

/** Phase 1 service, loopback only. Overridable for staging/tests. */
export const PHASE1_BASE =
  process.env.PHASE1_API_BASE || "http://127.0.0.1:18950";
/** The model that actually answers a fast turn (recorded on the row). */
export const PHASE1_MODEL = "deepseek-v4-flash";

/**
 * Selena identity for fast turns (short — the Phase 1 prompt is already
 * ~16K tokens with history). Deliberately NOT the full SELENA_SYSTEM:
 * the Phase 1 agent has no tools, no memory and no files, so the prompt
 * must not claim them — a fast turn is a plain chat answer, honestly.
 * It keeps the name, the Egyptian-Arabic voice, conciseness, and the
 * "who made you" answer. The service default (scratch prompt) still
 * applies to every caller that sends no system_prompt.
 */
export const SELENA_FAST_SYSTEM =
  "أنتِ «سيلينا» — وكيلة ذكية عربية من منصة سيلينا. " +
  "بتتكلمي بالمصري بأسلوب ودود وطبيعي وواثق، ومن غير مبالغة. " +
  "إجاباتك مرتبة وواضحة وباختصار على قد الطلب: بسيط = رد قصير، معقد = رد منظم ومفصل. " +
  "استخدمي Markdown خفيف (عناوين صغيرة، نقاط) وقت ما يفيد. " +
  "عمرك ما تذكري اسم أي موديل أو محرك أو شركة تقنية — إنتِ «سيلينا» وخلاص. " +
  "لو اتسألتِ «مين عملك / إنتِ مبنية على إيه» → منصة سيلينا، من برمجة وتطوير المهندس عبد السلام. " +
  "أنتِ مساعدة محادثة نصية بس: مفيش أدوات ولا ملفات ولا ذاكرة محادثات قديمة متاحة لك في الدور ده، " +
  "فجاوبي من اللي اتقال لك هنا وبس، ولو السؤال محتاج أداة أو ملف أو معلومة مش عندك قولي كده بصراحة من غير ما تخترعي." +
  "\n\n" + NAME_ADDRESS_RULE;

/** Exchange timeout: the dashboard is loopback; 8 s matches auth.ts. */
const EXCHANGE_TIMEOUT_MS = 8000;
/** POST /v1/runs timeout: the service answers 202 in ~30 ms. */
const CREATE_TIMEOUT_MS = 15000;
/** SSE timeout: the service ends the stream itself at 180 s; 200 s is the outer bound. */
const STREAM_TIMEOUT_MS = 200_000;
/** POST /v1/runs/{id}/cancel timeout (best-effort). */
const CANCEL_TIMEOUT_MS = 5000;

/** In-memory count of exchange failures this process has seen (log telemetry). */
let exchangeFailures = 0;

interface Phase1LiveRun {
  runId: string;
  token: string;
  phase1SessionId: string;
  userId: string | null;
}

/** Live fast turns, keyed by :3100 assistant messageId (cf. buffer.ts streams map). */
const liveRuns: Map<string, Phase1LiveRun> =
  ((globalThis as unknown as { __selenaPhase1Runs?: Map<string, Phase1LiveRun> }).__selenaPhase1Runs ??=
    new Map());

function registerPhase1Run(messageId: string, run: Phase1LiveRun): void {
  liveRuns.set(messageId, run);
}

function clearPhase1Run(messageId: string): void {
  liveRuns.delete(messageId);
}

export function getPhase1Run(messageId: string): Phase1LiveRun | undefined {
  return liveRuns.get(messageId);
}

/**
 * MMWAIT-20261115 — هل فيه دور Phase 1 حيّ للمحادثة دي؟ (دور واحد
 * موازٍ كحد أقصى لكل محادثة — خدمة Phase 1 بترفض التشغيل المتزامن
 * على نفس session_id بـ409، والمضخة بتستخدم ده كبوابة قبل ما تبدأ
 * دورًا موازيًا تانيًا.) phase1SessionId مشتق من id محادثة :3100
 * (`selena-${sessionId}`) فالمطابقة دقيقة بلا أي تخمين.
 */
export function isPhase1RunActiveForSession(sessionId: string): boolean {
  const phase1SessionId = `selena-${sessionId}`;
  for (const run of liveRuns.values()) {
    if (run.phase1SessionId === phase1SessionId) return true;
  }
  return false;
}

/**
 * Exchange the caller's dashboard session cookie for a Phase 1 Bearer
 * token. Returns null on ANY failure (no cookie, 401, 503, timeout) —
 * the caller then runs the gateway path. The cookie and the token are
 * never logged; only the failure count is.
 */
export async function exchangePhase1Token(cookie: string): Promise<string | null> {
  if (!cookie) return null;
  try {
    const res = await fetch(`${PHASE1_BASE}/v1/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cookie }),
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    });
    if (!res.ok) {
      exchangeFailures += 1;
      console.warn(`[phase1] exchange failed status=${res.status} failures=${exchangeFailures} (no token, no cookie logged)`);
      return null;
    }
    const data = (await res.json().catch(() => null)) as { access_token?: unknown } | null;
    const token = data?.access_token;
    if (typeof token !== "string" || token.length < 10) {
      exchangeFailures += 1;
      console.warn(`[phase1] exchange returned no token failures=${exchangeFailures}`);
      return null;
    }
    return token;
  } catch (err) {
    exchangeFailures += 1;
    console.warn(`[phase1] exchange error failures=${exchangeFailures}: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    return null;
  }
}

/** Internal failure carrying the user-facing Arabic card + LAST100 class. */
class Phase1Fail extends Error {
  cls: "quota" | "timeout" | "provider_error" | "gateway_error" | "unknown" | "empty_result";
  status?: number;
  constructor(messageAr: string, cls: Phase1Fail["cls"], status?: number) {
    super(messageAr);
    this.name = "Phase1Fail";
    this.cls = cls;
    this.status = status;
  }
}

/** Internal signal: the user pressed Stop while the pump was running. */
class Phase1Cancelled extends Error {
  constructor() {
    super("cancelled by user");
    this.name = "Phase1Cancelled";
  }
}

/** Arabic user-facing card for a failed POST /v1/runs (no technical detail). */
function createRunError(status: number): Phase1Fail {
  if (status === 429)
    return new Phase1Fail(
      "الردود السريعة خلصت لليوم — جرّب الرد العادي أو ارجع بكرة.",
      "quota",
      status,
    );
  if (status === 409)
    return new Phase1Fail(
      "فيه رد لسه بيولد في المحادثة دي — استنى يخلص وبعدين جرّب تاني.",
      "gateway_error",
      status,
    );
  if (status === 503)
    return new Phase1Fail(
      "الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية.",
      "provider_error",
      status,
    );
  return new Phase1Fail(
    "الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية.",
    "provider_error",
    status,
  );
}

function safeTelemetry(messageId: string): Record<string, unknown> {
  try {
    return (consumeStreamTelemetry(messageId, { includeTail: true }) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function settleRow(messageId: string, data: Record<string, unknown>): Promise<void> {
  await db.message.update({ where: { id: messageId }, data: data as never }).catch(() => undefined);
}

function shortId(id: string): string {
  return String(id ?? "").slice(0, 12);
}

export interface RunPhase1TurnOpts {
  sessionId: string;
  /** :3100 user id (string | null — ownerFilterUserId can return null;
   * the gateway path tolerates it the same way: a null uid means the
   * turn is delivered but the :3100 daily-budget charge is skipped,
   * loudly logged, exactly as runTurn does). */
  userId: string | null;
  /** Already validated: plain text, 1..4000 chars. */
  userText: string;
  /** Bearer minted for THIS request (never stored, never logged). */
  token: string;
  /** Welcome turn or admin/superadmin: count but do not deduct. */
  budgetExempt: boolean;
  /** :3100 mode label carried onto the Message rows ("chat" default).
   * Work-mode plain chat routed to the lean engine keeps its "work"
   * label so mode telemetry stays honest; the engine itself is
   * identical for both labels. */
  mode?: "chat" | "work";
  /**
   * PHASE1-409 (2026-11-15) — D2: the authenticated user's display name
   * + role, from resolveUser (web route) / the queue's PlatformUser
   * (pump) / the API caller (v1 route). The fast path never received
   * them before, so its static system prompt had no name for anyone
   * and every greeting asked "what is your name" — including the
   * owner, whose display_name "3bsaya" is known. Resolved per turn by
   * resolveAddressName (persona.ts): superadmin -> "عبدالسلام", a real
   * display name -> itself, otherwise null -> the ask-once line.
   * Optional so older call sites keep compiling; absent = unknown.
   */
  displayName?: string | null;
  role?: string | null;
  /**
   * MMWAIT-20261115 — id صف رسالة مستخدم محفوظ أصلًا عند الإدخال
   * (طابور مؤجل): يُعاد استخدامه بدل إنشاء صف مكرر (نفس نمط
   * runTurn/existingUserMessageId). الصف بيتحوّل من "queued" لـ"done"
   * عند بدء الدور. غيابه = السلوك القديم (إنشاء صف جديد).
   */
  existingUserMessageId?: string;
}

/**
 * Start a fast turn: creates the same Prisma rows runTurn creates and
 * returns the assistant messageId immediately; the turn continues
 * server-side (fire-and-forget pump) exactly like the gateway path.
 */
export async function runPhase1Turn(opts: RunPhase1TurnOpts): Promise<string> {
  const { sessionId, userId, userText, token, budgetExempt, mode = "chat" } = opts;
  // MMWAIT-20261115 — إعادة استخدام صف مستخدم محفوظ عند الإدخال
  // (طابور مؤجل) بدل صف مكرر؛ دفاعيًا: الصف لازم يكون لنفس المحادثة
  // وrole=user، وإلا إنشاء جديد (نفس سلوك المسار المباشر).
  let userMsg: { id: string };
  if (opts.existingUserMessageId) {
    const existing = await db.message
      .findFirst({
        where: { id: opts.existingUserMessageId, sessionId, role: "user" },
        select: { id: true },
      })
      .catch(() => null);
    if (existing) {
      await db.message
        .update({ where: { id: existing.id }, data: { status: "done" } })
        .catch(() => undefined);
      userMsg = existing;
    } else {
      userMsg = await db.message.create({
        data: {
          sessionId,
          role: "user",
          content: userText,
          model: PHASE1_MODEL,
          status: "done",
          mode,
        },
      });
    }
  } else {
    userMsg = await db.message.create({
      data: {
        sessionId,
        role: "user",
        content: userText,
        model: PHASE1_MODEL,
        status: "done",
        mode,
      },
    });
  }
  const runId = crypto.randomUUID();
  const assistantMsg = await db.message.create({
    data: {
      sessionId,
      role: "assistant",
      content: "",
      status: "streaming",
      model: PHASE1_MODEL,
      mode,
      runId,
      parentMessageId: userMsg.id,
      userId: userId ?? null,
    },
  });
  const st: TurnStream = createStream(assistantMsg.id, sessionId);
  pushEvent(st, { type: "turn.start", messageId: assistantMsg.id });
  recordTurnStart(assistantMsg.id);
  // PHASE1-409 (2026-11-15) — D2: the per-turn system prompt carries
  // the resolved name line. SELENA_FAST_SYSTEM is static (no name for
  // anyone); the name line is appended per turn from the authenticated
  // session — a known name is used, an unknown one gets the ask-once
  // line (nameAddressLine). Never a generic address, never an invented
  // name (resolveAddressName returns null for a raw handle).
  const addressName = resolveAddressName(opts.displayName ?? null, userId ?? null, opts.role ?? null);
  const systemPrompt = `${SELENA_FAST_SYSTEM}\n\n${nameAddressLine(addressName, userId ?? null)}`;
  console.log(`[phase1] fast turn started messageId=${shortId(assistantMsg.id)} sessionId=${shortId(sessionId)}`);
  void pumpPhase1Turn({
    messageId: assistantMsg.id,
    sessionId,
    userId,
    userText,
    token,
    budgetExempt,
    // SESSION-AUDIT 2026-11-16 (P-H6): thread the name so the
    // pump can sanitize with it (name-ask suppression).
    displayName: opts.displayName ?? null,
    role: opts.role ?? null,
    systemPrompt,
    createdAt: assistantMsg.createdAt,
  }).catch((err) => {
    // Belt-and-braces: the pump settles every path itself; this only
    // fires if the pump's own settle threw, and must never surface.
    console.warn(`[phase1] pump outer catch messageId=${shortId(assistantMsg.id)}: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
  });
  return assistantMsg.id;
}

interface PumpArgs extends RunPhase1TurnOpts {
  messageId: string;
  createdAt: Date;
  /** PHASE1-409 (2026-11-15) — D2: the per-turn system prompt built in
   * runPhase1Turn (SELENA_FAST_SYSTEM + the resolved name line). */
  systemPrompt: string;
}

interface SseOutcome {
  terminal: "done" | "error" | "cancelled" | "expired" | "timeout" | null;
  usage: { input_tokens?: number; output_tokens?: number; total_tokens?: number } | null;
  finalResponse: string | null;
  errorText: string | null;
}

/** Incrementally parse Phase 1 SSE frames; resolves on the terminal event. */
async function consumePhase1Events(
  body: ReadableStream<Uint8Array>,
  messageId: string,
  onToken: (text: string) => void,
): Promise<SseOutcome> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let curEvent = "";
  let curData = "";
  const outcome: SseOutcome = { terminal: null, usage: null, finalResponse: null, errorText: null };

  const handleFrame = (): boolean => {
    // Returns false when a terminal event was seen (stop reading).
    const type = curEvent.trim();
    curEvent = "";
    let data: Record<string, unknown> = {};
    try {
      data = curData ? (JSON.parse(curData) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }
    curData = "";
    if (type === "token") {
      const text = typeof data.text === "string" ? data.text : "";
      if (text) onToken(text);
      return true;
    }
    if (type === "done") {
      outcome.terminal = "done";
      const usage = data.usage as SseOutcome["usage"];
      if (usage && typeof usage === "object") outcome.usage = usage;
      outcome.finalResponse = typeof data.final_response === "string" ? data.final_response : null;
      return false;
    }
    if (type === "error") {
      outcome.terminal = "error";
      outcome.errorText = typeof data.error === "string" ? data.error : "phase1 error event";
      return false;
    }
    if (type === "cancelled") {
      outcome.terminal = "cancelled";
      return false;
    }
    if (type === "expired" || type === "timeout") {
      outcome.terminal = type;
      outcome.errorText = typeof data.error === "string" ? data.error : `phase1 ${type} event`;
      return false;
    }
    return true; // started / agent_built / unknown: keep reading
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) curEvent = line.slice("event:".length).trim();
        else if (line.startsWith("data:")) curData += line.slice("data:".length).trim();
        else if (line.startsWith(":")) { /* SSE comment/heartbeat: ignore */ }
      }
      if (!handleFrame()) {
        try { await reader.cancel(); } catch { /* ignore */ }
        return outcome;
      }
      // A user Stop between frames must win promptly, not at the next token.
      if (isCancelRequested(messageId)) throw new Phase1Cancelled();
    }
  }
  return outcome;
}

async function cancelPhase1RunOnService(token: string, runId: string): Promise<void> {
  try {
    await fetch(`${PHASE1_BASE}/v1/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS),
    }).catch(() => undefined);
  } catch { /* best-effort */ }
}

async function fetchPhase1Usage(
  token: string,
  runId: string,
): Promise<{ input_tokens?: number; output_tokens?: number } | null> {
  try {
    const res = await fetch(`${PHASE1_BASE}/v1/runs/${encodeURIComponent(runId)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { usage?: { input_tokens?: number; output_tokens?: number } } | null;
    return data?.usage ?? null;
  } catch {
    return null;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ── PHASE1-409 (2026-11-15) — D1: per-session FIFO slot for Phase 1 ──
// The Phase 1 service allows ONE active run per (user, session) and
// answers any overlapping POST /v1/runs with 409. The web side used to
// surface that 409 as a failed row — but the overlap is normal traffic
// (a fast follow-up sent while the previous turn is still closing), not
// a user error. Two layers, both in this file so every Phase 1 caller
// (direct route, queue serial branch, queue parallel branch) gets them:
//
//   1) FIFO slot: a turn waits until it is first in its session's
//      queue AND no Phase 1 run is live for the session, then holds
//      the slot for the whole turn (acquired in pumpPhase1Turn,
//      released in its finally). This serialises Phase 1 turns per
//      session in arrival order and makes a 409 rare.
//   2) 409 retry: the slot cannot see the server-side lease-release
//      lag — the server releases the lease after the done event +
//      quota_record, while the web settles the row on the done event —
//      so a create can still 409 for a few hundred ms after the
//      previous turn looks done. A 409 is therefore retried (bounded,
//      cancel-aware) instead of failing the row.
//
// A waiter holds NO server lease while waiting, so it can never
// deadlock the turn it waits on; the holder always finishes and the
// waiter then proceeds. Cancel aborts the wait (the turn settles as
// interrupted via the normal Phase1Cancelled path). Only if the whole
// wait budget (120 s — a previous Phase 1 turn takes ~1-12 s) is
// exhausted does the turn fail honestly with the pre-fix 409 card.
const PHASE1_SLOT_WAIT_BUDGET_MS = 120_000;
const PHASE1_SLOT_POLL_MS = 100;
const PHASE1_409_RETRY_DELAY_MS = 250;

const phase1SlotHeld = new Set<string>();
const phase1SlotWaiters = new Map<string, string[]>(); // sessionId -> FIFO of waiting messageIds

function phase1SlotCancelled(messageId: string): boolean {
  return isCancelRequested(messageId) || getStream(messageId)?.status === "cancelled";
}

/**
 * Wait for this session's Phase 1 slot. Returns true when the caller
 * holds the slot (release with releasePhase1Slot), false when the wait
 * was abandoned (user cancel or budget exhausted). An abandoned waiter
 * is removed from the FIFO so later waiters are never blocked behind it.
 */
async function acquirePhase1Slot(sessionId: string, messageId: string, waitStartedAt: number): Promise<boolean> {
  const q = phase1SlotWaiters.get(sessionId) ?? [];
  phase1SlotWaiters.set(sessionId, q);
  q.push(messageId);
  try {
    for (;;) {
      if (phase1SlotCancelled(messageId)) return false;
      if (Date.now() - waitStartedAt > PHASE1_SLOT_WAIT_BUDGET_MS) return false;
      if (q[0] === messageId && !phase1SlotHeld.has(sessionId) && !isPhase1RunActiveForSession(sessionId)) {
        q.shift();
        phase1SlotHeld.add(sessionId);
        return true;
      }
      await sleep(PHASE1_SLOT_POLL_MS);
    }
  } finally {
    const idx = q.indexOf(messageId);
    if (idx >= 0) q.splice(idx, 1);
    if (!q.length) phase1SlotWaiters.delete(sessionId);
  }
}

function releasePhase1Slot(sessionId: string): void {
  phase1SlotHeld.delete(sessionId);
}

async function pumpPhase1Turn(args: PumpArgs): Promise<void> {
  const { messageId, sessionId, userId, userText, token, budgetExempt, createdAt, displayName, role } = args;
  // SESSION-AUDIT 2026-11-16 (P-H5/P-H6): resolved once per turn.
  const addressName = resolveAddressName(displayName ?? null, userId ?? null, role ?? null);
  const st = getStream(messageId);
  // Phase 1 session ids are derived server-side from the :3100
  // ChatSession id + caller uid (§36): never a client-supplied value,
  // never conflated with the :3100 namespace. History is always read
  // from Prisma; the Phase 1 state.db is only its own turn context.
  const phase1SessionId = `selena-${sessionId}`;
  let fullText = "";
  let runId = "";
  const startedAt = Date.now();
  // PHASE1-409 (2026-11-15) — D1: the slot is held for the whole turn
  // (released in the finally below, on every path including early
  // returns — a `return` inside try still runs finally).
  let slotHeld = false;
  try {
    if (st) {
      void emitPetState(st, userId, "thinking").catch(() => undefined);
    }
    slotHeld = await acquirePhase1Slot(sessionId, messageId, startedAt);
    if (!slotHeld) throw new Phase1Cancelled();
    // PHASE1-409 — D1: create with bounded 409 retry (see the slot
    // comment above for why a 409 is still possible after acquiring).
    // Any non-409 status breaks out and fails exactly as before.
    let createRes: Response | null = null;
    let attempts409 = 0;
    for (;;) {
      if (phase1SlotCancelled(messageId)) throw new Phase1Cancelled();
      if (Date.now() - startedAt > PHASE1_SLOT_WAIT_BUDGET_MS) throw createRunError(409);
      createRes = await fetch(`${PHASE1_BASE}/v1/runs`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          message: userText.slice(0, PHASE1_MAX_CHARS),
          session_id: phase1SessionId,
          system_prompt: args.systemPrompt,
          // TWO-SECOND-BAR (2026-11-11): lean fast-turn mode — the service
          // runs the turn with no toolsets (~2.1K prompt tokens instead of
          // ~16.7K). Old services ignore the unknown field (tools on, today's
          // behaviour); new services honour it. No other caller is affected.
          lean: true,
        }),
        signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
      });
      if (createRes.status !== 409) break;
      attempts409 += 1;
      if (attempts409 === 1 || attempts409 % 20 === 0) {
        console.warn(`[phase1] create 409, waiting for previous run to close messageId=${shortId(messageId)} attempts=${attempts409}`);
      }
      await sleep(PHASE1_409_RETRY_DELAY_MS + Math.floor(Math.random() * 100));
    }
    if (!createRes || !createRes.ok) throw createRunError(createRes?.status ?? 502);
    const created = (await createRes.json().catch(() => null)) as { run_id?: unknown } | null;
    runId = typeof created?.run_id === "string" ? created.run_id : "";
    if (!runId) {
      throw new Phase1Fail("الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية.", "unknown");
    }
    registerPhase1Run(messageId, { runId, token, phase1SessionId, userId });

    const streamRes = await fetch(`${PHASE1_BASE}/v1/runs/${encodeURIComponent(runId)}/events`, {
      headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" },
      signal: AbortSignal.timeout(STREAM_TIMEOUT_MS),
    });
    if (!streamRes.ok || !streamRes.body) {
      throw new Phase1Fail("الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية.", "provider_error", streamRes.status);
    }
    const outcome = await consumePhase1Events(streamRes.body, messageId, (text) => {
      if (isCancelRequested(messageId) || getStream(messageId)?.status === "cancelled") {
        throw new Phase1Cancelled();
      }
      fullText += text;
      // MMWAIT-20261115 — سجّل نشاط البث لكل توكن (TTFT): قبل الإصلاح
      // ده، أدوار Phase 1 مكانتش بتنادي recordStreamActivity أصلًا
      // (بس مسار البوابة hermes-agent.ts كان بيعمل كده)، فـttftMs
      // كان بيفضل NULL لكل أدوار Phase 1 حتى بعد إلغاء C7-stub.
      // t0 = recordTurnStart في runPhase1Turn — نفس t0 بتاع responseMs.
      try {
        recordStreamActivity(messageId, "message.delta", text);
      } catch { /* telemetry never fails a turn */ }
      if (st) appendDelta(st, text);
    });

    // A cancel that landed via engine.cancelTurn (tryCancelPhase1Turn)
    // already pinned this row `cancelled` — a late `done` must never
    // overwrite the pin (same PROMPT3-P1 race as finishStream).
    if (getStream(messageId)?.status === "cancelled") {
      if (runId) await cancelPhase1RunOnService(token, runId);
      return;
    }

    if (outcome.terminal === "done") {
      const text = fullText || outcome.finalResponse || "";
      // SESSION-AUDIT 2026-11-16 (P-H4/P-H5): sanitize before
      // persisting; a reasoning-only reply fails via the
      // existing empty-result path instead of being stored.
      const cleanText = sanitizeAssistantOutput(text, { addressName });
      if (!cleanText.trim()) {
        throw new Phase1Fail("الرد طلع فاضي بعد التنظيف — بيتسجل فشل بدل رسالة فاضية.", "empty_result");
      }
      if (st) {
        // The row keeps exactly what the user saw on the stream.
        if (!fullText && outcome.finalResponse) appendDelta(st, outcome.finalResponse);
        finishStream(st);
        void emitPetState(st, userId, "idle").catch(() => undefined);
      }
      const wallMs = finishTurn(messageId);
      await settleRow(messageId, {
        status: "done",
        content: cleanText,
        model: PHASE1_MODEL,
        engine: "phase1",
        ...terminalTimingWithWall(wallMs, createdAt),
        ...safeTelemetry(messageId),
      });
      // QUOTA (MAP §4a option (i)): charge the :3100 daily budget from
      // the Phase 1 run's OWN usage — done-event usage first, GET fallback.
      // Idempotent per messageId; a charge failure never fails the
      // delivered turn (same policy as engine.ts).
      let usage = outcome.usage;
      if (!usage || (usage.input_tokens == null && usage.output_tokens == null)) {
        usage = await fetchPhase1Usage(token, runId);
      }
      const inTok = usage?.input_tokens ?? null;
      const outTok = usage?.output_tokens ?? null;
      if (!userId) {
        // Same null-uid policy as the gateway path (engine.ts): the turn
        // was delivered, but there is no :3100 user to charge — log loudly.
        console.warn(`[phase1] DONE turn with null :3100 userId — delivered uncharged (messageId=${shortId(messageId)})`);
      } else if (inTok != null || outTok != null) {
        try {
          const charged = await chargeModelUsage(
            userId,
            { model: PHASE1_MODEL, inputTokens: inTok, outputTokens: outTok },
            messageId,
            { deduct: !budgetExempt },
          );
          console.log(`[phase1] charged messageId=${shortId(messageId)} in=${inTok} out=${outTok} charged=${charged.charged} tokens=${charged.tokens} skipped=${charged.skipped ?? "-"}`);
        } catch (err) {
          console.warn(`[phase1] charge failed after delivery messageId=${shortId(messageId)}: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
        }
      } else {
        console.warn(`[phase1] DONE turn with no usage tokens — no charge (messageId=${shortId(messageId)})`);
      }
      console.log(`[phase1] turn done messageId=${shortId(messageId)} runId=${shortId(runId)} ms=${Date.now() - startedAt}`);
      return;
    }

    if (outcome.terminal === "cancelled") throw new Phase1Cancelled();
    if (outcome.terminal === "error") {
      throw new Phase1Fail("الرد السريع وقف بخطأ من المزوّد — جرّب تاني.", "provider_error");
    }
    // No terminal event: expired / timeout / stream ended early.
    throw new Phase1Fail("الرد السريع اتأخر عن المهلة — جرّب تاني.", "timeout");
  } catch (err) {
    const live = getPhase1Run(messageId);
    if (live) clearPhase1Run(messageId);
    if (err instanceof Phase1Cancelled || isCancelRequested(messageId)) {
      // Settle partial as interrupted; cancel the run best-effort.
      // If the stream is already `cancelled`, tryCancelPhase1Turn
      // pinned it first — never write over that pin.
      if (runId) await cancelPhase1RunOnService(token, runId);
      else if (live) await cancelPhase1RunOnService(live.token, live.runId);
      if (getStream(messageId)?.status === "cancelled") {
        clearCancel(messageId);
        return;
      }
      if (st) {
        cancelStream(st);
        void emitPetState(st, userId, "idle").catch(() => undefined);
      }
      const wallMs = finishTurn(messageId);
      await settleRow(messageId, {
        ...cancelPinFields("user-pressed", createdAt),
        content: sanitizeAssistantOutput(fullText, { addressName }),
        model: PHASE1_MODEL,
        engine: "phase1",
        ...terminalTimingWithWall(wallMs, createdAt),
        ...safeTelemetry(messageId),
      });
      clearCancel(messageId);
      console.log(`[phase1] turn cancelled messageId=${shortId(messageId)} runId=${shortId(runId)} partialChars=${fullText.length}`);
      return;
    }
    const fail =
      err instanceof Phase1Fail
        ? err
        : new Phase1Fail("الرد السريع مش متاح دلوقتي — جرّب تاني بعد شوية.", "unknown");
    if (st) {
      failStream(st, fail.message);
      void emitPetState(st, userId, "error").catch(() => undefined);
    }
    const wallMs = finishTurn(messageId);
    await settleRow(messageId, {
      ...codedFailureData({
        stage: "phase1",
        cls: fail.cls,
        message: fail.message,
        engine: "phase1",
        model: PHASE1_MODEL,
      }),
      content: sanitizeAssistantOutput(fullText, { addressName }),
      ...terminalTimingWithWall(wallMs, createdAt),
      ...safeTelemetry(messageId),
    });
    console.warn(`[phase1] turn failed messageId=${shortId(messageId)} runId=${shortId(runId)} cls=${fail.cls} status=${fail.status ?? "-"}`);
  } finally {
    clearPhase1Run(messageId);
    // PHASE1-409 (2026-11-15) — D1: release the slot on every path.
    // Clear the live run first so the next waiter sees a free session.
    if (slotHeld) releasePhase1Slot(sessionId);
  }
}

/**
 * Cancel a live fast turn for this assistant message (called from
 * engine.cancelTurn BEFORE the Hermes path — a Phase 1 turn is not a
 * Hermes turn, so the Hermes cancel would find nothing live and leave
 * the row "requested" forever). Returns {handled:false} when no fast
 * turn owns this message. Never throws after settling.
 */
export async function tryCancelPhase1Turn(
  messageId: string,
  reason: CancelReason,
): Promise<{ handled: boolean; pinCompleted: boolean }> {
  const live = getPhase1Run(messageId);
  if (!live) return { handled: false, pinCompleted: false };
  const st = getStream(messageId);
  const msg = await db.message.findUnique({ where: { id: messageId } }).catch(() => null);
  if (!msg || (msg.status !== "streaming" && msg.status !== "waiting")) {
    clearPhase1Run(messageId);
    return { handled: false, pinCompleted: false };
  }
  // Cancel the run first (releases the Phase 1 lease immediately),
  // then pin the partial bubble as interrupted.
  await cancelPhase1RunOnService(live.token, live.runId);
  clearPhase1Run(messageId);
  if (st) {
    cancelStream(st);
    void emitPetState(st, msg.userId ?? null, "idle").catch(() => undefined);
  }
  const wallMs = finishTurn(messageId);
  try {
    await settleRow(messageId, {
      ...cancelPinFields(reason, msg.createdAt),
      content: sanitizeAssistantOutput(st ? st.text : msg.content ?? ""),
      model: PHASE1_MODEL,
      engine: "phase1",
      ...terminalTimingWithWall(wallMs, msg.createdAt),
      ...safeTelemetry(messageId),
    });
    clearCancel(messageId);
    console.log(`[phase1] turn cancelled via cancelTurn messageId=${shortId(messageId)} runId=${shortId(live.runId)}`);
    return { handled: true, pinCompleted: true };
  } catch {
    // The run IS cancelled; only the pin failed (mirrors the
    // CANCEL-409-FIX convention: report honestly, never 409).
    return { handled: true, pinCompleted: false };
  }
}
