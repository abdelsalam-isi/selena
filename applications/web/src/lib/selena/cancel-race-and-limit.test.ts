// PHASE2-CONT — Deterministic unit tests (bun test, no DB, no Hermes,
// no server). Run from the candidate root:
//   bun test src/lib/selena/cancel-race-and-limit.test.ts
// What this proves (TESTED-IN-CODE, not live-proven):
//   (1) The cancel RACE branch — hermesCancelled=true &&
//       pinCompleted=false, i.e. Hermes confirmed the internal stop
//       (session.interrupt → interrupted) but pin step 3 in
//       cancelHermesTurn could not pin cancelled because the row was
//       no longer cancellable — maps at the ROUTE to HTTP 200 with
//       hermesCancelled + pinCompleted + an Arabic message that
//       distinguishes the pin race, and NEVER to 409.
//   (2) The pin-failure predicate behind that branch:
//       isCancellableStatus is false for "done"/"failed", so a turn
//       that finishes in the same instant as the stop genuinely
//       cannot be pinned — that is the race, not a bug to "fix" by
//       forcing the pin (which would overwrite done with cancelled).
//   (3) The conversation-detail limit regression guard:
//       a missing ?limit= resolves to the documented default 500
//       (full thread), never to 1 — the old Number(null) === 0 bug.
// What this does NOT prove (stays for the parent's live test phase):
//   • Triggering the race branch against a real Hermes turn.
//   • cancelTurn() itself (needs DB + live Hermes controls) and the
//     409-for-genuinely-finished-turns throw path, which lives in
//     cancelTurn() and is reached only when it throws — no input to
//     cancelRouteResponse() can produce a 409 by construction.
//   • The F1 stale-error clear (a Prisma write; verified by code
//     inspection of the two done branches + the parent's live phase).
import { describe, test, expect } from "bun:test";
import { cancelRouteResponse, CANCEL_MESSAGE_AR } from "./cancel-response";
import { resolveConversationLimit } from "./conversation-limit";
import { isCancellableStatus } from "./hermes-context";

describe("cancel race branch: hermesCancelled=true && pinCompleted=false", () => {
  test("race tuple returns 200, never 409", () => {
    const res = cancelRouteResponse({ result: "cancelled", hermesCancelled: true, pinCompleted: false });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.result).toBe("cancelled");
    expect(res.body.hermesCancelled).toBe(true);
    expect(res.body.pinCompleted).toBe(false);
  });

  test("race message names the pin failure and differs from a fully-pinned cancel", () => {
    const race = cancelRouteResponse({ result: "cancelled", hermesCancelled: true, pinCompleted: false });
    const pinned = cancelRouteResponse({ result: "cancelled", hermesCancelled: true, pinCompleted: true });
    expect(race.body.messageAr).toBe(CANCEL_MESSAGE_AR.cancelledPinRace);
    expect(race.body.messageAr).toBe(
      "اتلغت المهمة جوّه هرمس، لكن تثبيت الحالة النهائية ما اكتملش لأن الدور كان خلص في نفس اللحظة"
    );
    expect(race.body.messageAr).not.toBe(pinned.body.messageAr);
    expect(pinned.body.messageAr).toBe("اتلغت المهمة");
  });

  test("no CancelTurnResult input can produce a 409 through this mapping", () => {
    const inputs = [
      { result: "cancelled" as const, hermesCancelled: true, pinCompleted: true },
      { result: "cancelled" as const, hermesCancelled: true, pinCompleted: false },
      { result: "cancelled" as const, hermesCancelled: false, pinCompleted: true },
      { result: "requested" as const, hermesCancelled: false, pinCompleted: false },
      { result: "requested" as const, hermesCancelled: true, pinCompleted: false },
    ];
    for (const input of inputs) {
      expect(cancelRouteResponse(input).status).toBe(200);
    }
  });

  test("requested (local-flag) path keeps its own distinct message", () => {
    const res = cancelRouteResponse({ result: "requested", hermesCancelled: false, pinCompleted: false });
    expect(res.status).toBe(200);
    expect(res.body.messageAr).toBe("طلب الإلغاء اتبعت — هيتنفذ في أقرب لحظة آمنة");
  });
});

describe("pin-failure predicate behind the race branch", () => {
  test("done and failed rows are not pinnable — the turn finishing mid-stop IS the race", () => {
    expect(isCancellableStatus("done")).toBe(false);
    expect(isCancellableStatus("failed")).toBe(false);
    expect(isCancellableStatus("cancelled")).toBe(false);
    expect(isCancellableStatus(null)).toBe(false);
    expect(isCancellableStatus(undefined)).toBe(false);
  });

  test("streaming and waiting rows are pinnable", () => {
    expect(isCancellableStatus("streaming")).toBe(true);
    expect(isCancellableStatus("waiting")).toBe(true);
  });
});

describe("conversation-detail limit guard (Number(null)===0 regression)", () => {
  test("missing ?limit= returns the full thread: default 500, not 1", () => {
    // The old bug, spelled out: Number(null) === 0, and 0 clamped
    // through the old inline code gave 1. The null check must come
    // first — absence is 500, full stop.
    expect(Number(null)).toBe(0); // documents why the guard exists
    expect(resolveConversationLimit(null)).toBe(500);
    expect(resolveConversationLimit(null)).not.toBe(1);
  });

  test("explicit values pass through with the documented clamps", () => {
    expect(resolveConversationLimit("500")).toBe(500);
    expect(resolveConversationLimit("4")).toBe(4);
    expect(resolveConversationLimit("1")).toBe(1);
    expect(resolveConversationLimit("0")).toBe(1); // floor clamp, pre-existing
    expect(resolveConversationLimit("-3")).toBe(1); // floor clamp, pre-existing
    expect(resolveConversationLimit("2000")).toBe(1000); // ceiling clamp
    expect(resolveConversationLimit("2.7")).toBe(2); // floor, pre-existing
  });

  test("non-numeric limit falls back to 500, not 1", () => {
    expect(resolveConversationLimit("abc")).toBe(500);
    expect(resolveConversationLimit("NaN")).toBe(500);
  });
});
