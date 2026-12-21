// C4 — fast-mode server-side gate (2026-11-09, owner order: hide fast for normal users).
//
// The client hide (store.ts fastAllowedFor, superadmin-only) is UI-only:
// any direct API call with mode:"fast" (or chatKind:"fast") from a
// non-superadmin must fail closed with 403 — before any billing,
// session creation, or turn work. Single source of truth for the role
// check: superadmin ONLY (not admin — matches fastAllowedFor in store.ts).
//
// NOTE: the engine's internal isFastReply() optimisation (a short
// chat/work message taking the fast engine path server-side) is NOT
// user-supplied mode and is deliberately untouched here.

export function fastAllowedForRole(role: string | null | undefined): boolean {
  return role === "superadmin";
}

export function fastForbiddenBody(): {
  error: { code: number; type: string; message: string; messageAr: string };
} {
  return {
    error: {
      code: 403,
      type: "fast_mode_forbidden",
      message: "الوضع السريع متاح للسوبر أدمن فقط",
      messageAr: "الوضع السريع متاح للسوبر أدمن فقط — استخدم وضع الشغل",
    },
  };
}
