// PHASE2-CONT — Pure cancel-route response mapping (no DB, no imports).
// Extracted verbatim from the cancel route so the CANCEL-409-FIX
// contract is unit-testable without Hermes, a DB, or a live turn:
//   • cancelTurn() NEVER throws 409 when the turn was actually stopped
//     inside Hermes. The race branch — hermesCancelled=true &&
//     pinCompleted=false (pin step 3 in cancelHermesTurn failed because
//     the row was no longer cancellable, i.e. the turn finished in the
//     same instant) — MUST return HTTP 200 with an Arabic message that
//     distinguishes the pin race from a fully-pinned cancel.
//   • 409 stays correct ONLY for genuinely-finished / non-cancellable
//     turns, and that 409 is thrown by cancelTurn() itself (status
//     neither "streaming" nor "waiting", or a live turn with neither
//     an internal stop nor a pin) — it never passes through this
//     function, so no branch here can ever return 409.
// The route keeps the try/catch that turns a cancelTurn() throw into
// 409; this module only maps a successful CancelTurnResult to JSON.

export interface CancelTurnResultLike {
  result: "cancelled" | "requested";
  hermesCancelled: boolean;
  pinCompleted: boolean;
}

export interface CancelRouteResponse {
  status: 200;
  body: {
    ok: true;
    result: "cancelled" | "requested";
    hermesCancelled: boolean;
    pinCompleted: boolean;
    messageAr: string;
  };
}

export const CANCEL_MESSAGE_AR = {
  cancelledPinned:
    "اتلغت المهمة",
  cancelledPinRace:
    "اتلغت المهمة جوّه هرمس، لكن تثبيت الحالة النهائية ما اكتملش لأن الدور كان خلص في نفس اللحظة",
  requested:
    "طلب الإلغاء اتبعت — هيتنفذ في أقرب لحظة آمنة",
} as const;

export function cancelRouteResponse(out: CancelTurnResultLike): CancelRouteResponse {
  return {
    status: 200,
    body: {
      ok: true,
      result: out.result,
      hermesCancelled: out.hermesCancelled,
      pinCompleted: out.pinCompleted,
      messageAr:
        out.result === "cancelled"
          ? out.pinCompleted
            ? CANCEL_MESSAGE_AR.cancelledPinned
            : CANCEL_MESSAGE_AR.cancelledPinRace
          : CANCEL_MESSAGE_AR.requested,
    },
  };
}
