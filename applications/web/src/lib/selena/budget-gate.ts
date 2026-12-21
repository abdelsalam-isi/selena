// BILLING-INTEGRITY FIX (2026-11-04) — shared daily+bank pre-turn gate.
//
// Same combined-remaining logic as the main web chat pre-check
// (src/app/selena/api/chat/route.ts): daily budget + bank rollover.
// - Admin/superadmin: PASS unchanged (exemption is by design; removing it
//   is an explicit owner decision, not part of this fix).
// - Welcome messages remaining (counter READABLE): PASS — the turn is a
//   welcome turn by design and the caller's reserveBillable grants it.
// - Welcome counter UNREADABLE: FAIL CLOSED (503, no turn). This is the
//   fix for the old fail-open where a DB error counted as "not exhausted".
// - Daily AND bank both empty: FAIL (429, same Arabic message as main chat).
// - Daily empty but bank non-empty: PASS (legitimate rollover, charged to
//   bank post-hoc by engine.ts exactly as before).
// Pure check: writes nothing, consumes nothing, creates no session/ledger row.
import { welcomeRemaining } from "./credits";
import { resolveUserPlanId, dailyBudgetRemaining } from "./plan-quota";
import { combinedOverLimitMessage, isFreeCutoffActive, QUOTA_UNAVAILABLE_AR } from "./plans";

export type BudgetGateResult =
  | { ok: true; welcome: boolean }
  | {
      ok: false;
      status: 429 | 503;
      messageAr: string;
      quota: {
        used: number;
        limit: number;
        remaining: number;
        bank?: number;
        bankCap?: number;
        source: "local";
      };
    };

export async function checkDailyBudgetGate(
  uid: string,
  planInput: string | null | undefined,
  role: string | null | undefined,
): Promise<BudgetGateResult> {
  const isAdmin = role === "admin" || role === "superadmin";
  if (isAdmin) return { ok: true, welcome: false };
  let welcomeLeft: number;
  try {
    welcomeLeft = await welcomeRemaining(uid);
  } catch {
    // Counter unreadable: fail closed, never "not exhausted".
    return {
      ok: false,
      status: 503,
      messageAr: QUOTA_UNAVAILABLE_AR,
      quota: { used: 0, limit: 0, remaining: 0, source: "local" },
    };
  }
  // UNLIMITED-OFFER-20261115: الباقة تُحلّ قبل فحص الترحيب لأن القطع
  // المجاني بعد النافذة يغلق تجاوز الترحيب (انظر أدناه).
  const effPlan = await resolveUserPlanId(uid, planInput);
  if (welcomeLeft > 0) {
    // الترحيب يمرّ إلا للمجاني بعد النافذة (القطع يشمل رسائل
    // الترحيب — وإلا بقي للمستخدم الجديد 50 دورًا مجانيًا بعد
    // "لا تجربة مجانية"). الباقات المدفوعة لا تتأثر.
    if (!isFreeCutoffActive(effPlan)) return { ok: true, welcome: true };
  }
  const pre = await dailyBudgetRemaining(uid, effPlan);
  if (pre.unavailable) {
    return {
      ok: false,
      status: 503,
      messageAr: QUOTA_UNAVAILABLE_AR,
      quota: { used: 0, limit: pre.budget, remaining: 0, source: "local" },
    };
  }
  // UNLIMITED-OFFER-20261115: داخل النافذة pre.unlimited فيُسمح رغم
  // نفاد المتبقّي العددي؛ بعدها المجاني remaining = 0 فيُرفض هنا.
  if (!pre.unlimited && pre.remaining <= 0) {
    return {
      ok: false,
      status: 429,
      messageAr: combinedOverLimitMessage(effPlan, pre.used, pre.budget, pre.bank ?? 0),
      quota: {
        used: pre.used,
        limit: pre.budget,
        remaining: 0,
        bank: pre.bank ?? 0,
        bankCap: pre.bankCap ?? 0,
        source: "local",
      },
    };
  }
  return { ok: true, welcome: false };
}
