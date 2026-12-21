// ═══════════════════════════════════════════════════════════════════
// Live continuation buffers — توليد الرد بيكمّل على السيرفر حتى لو
// المستخدم قفل المتصفح (شكوى المالك: «الرد مش بيكمل لما أخرج»)
// V30 (أمر المالك — Critical Repair): حالة WAITING مصدرها الوحيد
// أداة wait_continue المنظّمة (بروتوكول [[SELENA_TOOL]]) — عمرها ما
// بتستنتج من نص كلام الوكيل. معناها المهمة لسه شغالة في الخلفية،
// مش إنها خلصت. البفر بيفضل حي والـSSE مفتوح والمؤشر في الواجهة
// بيفضل ظاهر لحد الإجابة الحقيقية.
// ═══════════════════════════════════════════════════════════════════

import { stripReasoning } from "./output-sanitize"; // SESSION-AUDIT 2026-11-16 (P-H4): reasoning must never render live

export interface TurnStream {
  messageId: string;
  sessionId: string;
  status: "streaming" | "waiting" | "done" | "failed" | "cancelled";
  text: string; // accumulated visible text
  full: string; // accumulated raw text (with meta)
  error?: string;
  events: string[]; // tool/notice events JSON strings
  subscribers: Set<(ev: StreamEvent) => void>;
  updatedAt: number;
}

export type StreamEvent =
  | { type: "start"; messageId: string }
  | { type: "delta"; messageId: string; text: string }
  | { type: "event"; messageId: string; event: unknown }
  | { type: "waiting"; messageId: string; reason?: string }
  | { type: "resumed"; messageId: string }
  | { type: "cancelled"; messageId: string; text: string }
  | { type: "done"; messageId: string; text: string }
  | { type: "failed"; messageId: string; error: string };

const streams: Map<string, TurnStream> =
  ((globalThis as unknown as { __selenaStreams?: Map<string, TurnStream> }).__selenaStreams ??= new Map());

export function createStream(messageId: string, sessionId: string): TurnStream {
  const st: TurnStream = {
    messageId,
    sessionId,
    status: "streaming",
    text: "",
    full: "",
    events: [],
    subscribers: new Set(),
    updatedAt: Date.now(),
  };
  streams.set(messageId, st);
  return st;
}

export function getStream(messageId: string): TurnStream | undefined {
  return streams.get(messageId);
}

export function appendDelta(st: TurnStream, raw: string): void {
  st.full += raw;
  st.text += raw;
  st.updatedAt = Date.now();
  // absolute broadcast: the client REPLACES its content with this text —
  // the meta tag (partial or complete) never leaks to the UI
  broadcast(st, { type: "delta", messageId: st.messageId, text: visibleText(st) });
}

// TRACK-C-20261118 (D1) — liveness touch for NON-text activity.
// isLive() (turn-recovery.ts) reads updatedAt, which used to move only
// on text deltas and terminal transitions — so a work turn doing
// vision (196 s) + long model calls (303 s / 762 s in F2) went "stale"
// after 5 min of text silence while perfectly alive, and the scheduler
// sweep healed it as failed. Thinking deltas, tool events and subagent
// events are turn activity too: the WS handler calls this next to every
// recordStreamActivity, so the buffer stays live exactly as long as the
// turn keeps doing anything. No broadcast, no text change — liveness
// only. Never throws.
export function touchStream(messageId: string): void {
  try {
    const st = streams.get(messageId);
    if (!st) return;
    if (st.status !== "streaming" && st.status !== "waiting") return;
    st.updatedAt = Date.now();
  } catch { /* liveness never fails a turn */ }
}

// keep the visible stream clean: cut the [[SELENA_META]] tag (and any
// partially-arrived prefix of it) out of the user-facing text
const META_TAG = "[[SELENA_META]]";
function stripMeta(text: string): string {
  const idx = text.indexOf(META_TAG);
  if (idx >= 0) return text.slice(0, idx).trimEnd();
  // partial tag arriving across chunk boundaries — trim tail prefixes
  for (let cut = Math.min(META_TAG.length - 1, text.length); cut >= 2; cut--) {
    if (text.endsWith(META_TAG.slice(0, cut))) return text.slice(0, text.length - cut);
  }
  return text;
}

function visibleText(st: TurnStream): string {
  // SESSION-AUDIT 2026-11-16 (P-H4): strip reasoning (incl.
  // unclosed <think> tails) from the live text. Vocative
  // replacement is intentionally NOT done here — buffer.ts has
  // no addressName; the terminal persist points replace with
  // the name, this only guarantees reasoning never renders.
  return stripReasoning(stripMeta(st.text));
}

export function pushEvent(st: TurnStream, event: unknown): void {
  st.events.push(JSON.stringify(event));
  broadcast(st, { type: "event", messageId: st.messageId, event });
}

// V30 — استبدال النص المعروض بنص نظيف (بدون سطور بروتوكول الأدوات):
// بنستخدمها وقت دخول WAITING عشان العميل يشوف كلام الوكيل بس.
export function replaceText(st: TurnStream, text: string): void {
  st.text = text;
  st.updatedAt = Date.now();
  broadcast(st, { type: "delta", messageId: st.messageId, text: visibleText(st) });
}

export function finishStream(st: TurnStream): void {
  // PROMPT3-P1 (cancelled→done race): a terminal "cancelled" state must
  // never be overwritten by a late "done" from a turn that kept running
  // after the user pressed stop (notably the Hermes bridge, which has no
  // cancel probe — see hermes-agent.ts). A cancelled stream stays
  // cancelled; its late "done" broadcast is dropped, not replayed.
  if (st.status === "cancelled") return;
  st.status = "done";
  st.updatedAt = Date.now();
  broadcast(st, { type: "done", messageId: st.messageId, text: visibleText(st) });
  // keep buffer around briefly for late subscribers, then GC
  setTimeout(() => {
    streams.delete(st.messageId);
  }, 120000);
}

export function failStream(st: TurnStream, error: string): void {
  // PROMPT3-P1: same terminal-state guard as finishStream — a user
  // cancellation wins over a late failure from the same turn.
  if (st.status === "cancelled") return;
  st.status = "failed";
  st.error = error;
  st.updatedAt = Date.now();
  broadcast(st, { type: "failed", messageId: st.messageId, error });
  setTimeout(() => {
    streams.delete(st.messageId);
  }, 120000);
}

// ── V30: آلة حالات WAITING ─────────────────────────────────────────
// الوكيل نادى أداة wait_continue المنظّمة → الدور بيدخل WAITING
// (المؤشر بيفضل ظاهر والـSSE بيفضل مفتوح) وبيرجع RUNNING تلقائيًا
// بعد المهلة. الكلام العادي في النص مش بيفعّل الحالة دي أبدًا.
export function waitStream(st: TurnStream, reason?: string): void {
  st.status = "waiting";
  st.updatedAt = Date.now();
  broadcast(st, { type: "waiting", messageId: st.messageId, reason });
  // مفيش GC — البفر بيفضل حي لحد ما الدور يكمّل أو يتلغى
}

export function resumeStream(st: TurnStream): void {
  st.status = "streaming";
  st.updatedAt = Date.now();
  broadcast(st, { type: "resumed", messageId: st.messageId });
}

export function cancelStream(st: TurnStream): void {
  st.status = "cancelled";
  st.updatedAt = Date.now();
  broadcast(st, { type: "cancelled", messageId: st.messageId, text: visibleText(st) });
  setTimeout(() => {
    streams.delete(st.messageId);
  }, 120000);
}

// إلغاء مطلوب من المستخدم (زرار الإيقاف) — بيتسجل هنا وبينتفذ في
// أقرب نقطة أمان في حلقة التوليد (بين الجولات) أو فورًا لو منتظرين.
const cancelRequests: Set<string> =
  ((globalThis as unknown as { __selenaCancelReqs?: Set<string> }).__selenaCancelReqs ??= new Set());

export function requestCancel(messageId: string): void {
  cancelRequests.add(messageId);
  // لو فيه بفر حي حاليًا خلّيه يعرف — النقطة الجاية في الحلقة بتنفذ
}

export function isCancelRequested(messageId: string): boolean {
  return cancelRequests.has(messageId);
}

export function clearCancel(messageId: string): void {
  cancelRequests.delete(messageId);
}

function broadcast(st: TurnStream, ev: StreamEvent): void {
  for (const fn of st.subscribers) {
    try {
      fn(ev);
    } catch { /* subscriber gone */ }
  }
}

export function subscribe(
  messageId: string,
  fn: (ev: StreamEvent) => void
): () => void {
  const st = streams.get(messageId);
  if (!st) return () => undefined;
  st.subscribers.add(fn);
  return () => st.subscribers.delete(fn);
}

// SSE encoder for a stream subscription (with replay for late joiners)
export function sseFor(messageId: string): ReadableStream {
  const encoder = new TextEncoder();
  const st = streams.get(messageId);
  return new ReadableStream({
    start(controller) {
      const send = (data: unknown, event = "message") => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };
      if (!st) {
        send({ error: "stream not found" }, "failed");
        controller.close();
        return;
      }
      // replay current state first
      send({ messageId, status: st.status, text: visibleText(st), events: st.events }, "state");
      if (st.status === "done") {
        send({ messageId, text: visibleText(st) }, "done");
        controller.close();
        return;
      }
      if (st.status === "failed") {
        send({ messageId, error: st.error ?? "failed" }, "failed");
        controller.close();
        return;
      }
      if (st.status === "cancelled") {
        send({ messageId, text: visibleText(st) }, "cancelled");
        controller.close();
        return;
      }
      // waiting/streaming → stay subscribed (heartbeat keeps the line open)
      const unsub = subscribe(messageId, (ev) => {
        if (ev.type === "delta") send({ messageId: ev.messageId, text: ev.text }, "delta");
        else if (ev.type === "event") send(ev.event, "event");
        else if (ev.type === "waiting") send({ messageId: ev.messageId, reason: ev.reason }, "waiting");
        else if (ev.type === "resumed") send({ messageId: ev.messageId }, "resumed");
        else if (ev.type === "done") {
          send({ messageId: ev.messageId, text: ev.text }, "done");
          controller.close();
        } else if (ev.type === "cancelled") {
          send({ messageId: ev.messageId, text: ev.text }, "cancelled");
          controller.close();
        } else if (ev.type === "failed") {
          send({ messageId: ev.messageId, error: ev.error }, "failed");
          controller.close();
        }
      });
      // cleanup when the client goes away
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          clearInterval(heartbeat);
        }
      }, 15000);
      // @ts-expect-error attach cleanup
      controller.__cleanup = () => {
        clearInterval(heartbeat);
        unsub();
      };
    },
    cancel() {
      const st = streams.get(messageId);
      if (st) {
        // client left — generation continues server-side regardless
      }
    },
  });
}
