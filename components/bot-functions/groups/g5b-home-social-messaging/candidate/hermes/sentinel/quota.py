"""Quota — FAIL-CLOSED (Hermes side, candidate).

Owner policy (standing, do not change without a new owner decision):
- Everyone is FREE except users the owner explicitly marks paid.
- Daily budgets: FREE 300,000 / PRO 3,000,000 / MAX 9,000,000 /
  ULTRA 27,000,000 tokens.
- FREE hard block at 350,000 tokens (grace: the display stays at
  300,000 while turns still pass until the hard block).
- When the free daily limit ends, the user sees a big red mark + the
  exact Arabic sentence below + a subscribe button; the display is
  ``300,000 / 300,000``.

The exact hard-block sentence is the one enforced by the live
quota authority-path gate (deployed live ~00:12 EET 2026-11-11,
reviewer PASS, 8/8 cases). This candidate imports it from a single
constant so there is exactly one spelling to keep in sync; the deploy
check in wiring.py requires the constant to match the live gate
byte-for-byte before install. If the two ever disagree, the LIVE gate
wins and this candidate must be corrected — never the reverse.

Fail-closed: if the usage counter cannot be read (DB error, missing
row, unknown plan), the check DENIES with an explicit message — it
never opens. This is the standing fail-closed policy (MEMORY.md,
2026-11-02) and the direct opposite of the bug that burned 400K
tokens against a 300K limit.
"""

from __future__ import annotations

from dataclasses import dataclass

# Budgets: tokens per day.
BUDGETS = {
    "FREE": 300_000,
    "PRO": 3_000_000,
    "MAX": 9_000_000,
    "ULTRA": 27_000_000,
}

# FREE hard block (grace ceiling). Display stays 300,000 until here.
FREE_HARD_BLOCK = 350_000

# Exact Arabic hard-block sentence — MUST match the live authority gate.
# Source (Verified): quota-authority-gate-20261110 REPORT.md:202,463
# (live proof: free 350,000 refused, WS error code 4001 with this exact
# sentence) + tests/test_authority_gate.py:54 + qprobe2.py:76 — four
# agreeing sources inside that track. The gate was DEPLOYED LIVE
# ~00:12 EET 2026-11-11 (reviewer PASS, 8/8 cases). If the live gate's
# sentence ever changes, this constant must be corrected to match it.
FREE_HARD_BLOCK_MESSAGE = "الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا اشترك"
FREE_HARD_BLOCK_MESSAGE_STATUS = "Verified — quota-authority-gate track, 4 agreeing sources + live deploy 00:12 EET"

PLAN_UNKNOWN_MESSAGE = (
    "تعذّر التحقق من رصيدك الآن، لذا تم إيقاف الطلب مؤقتًا. حاول مرة أخرى."
)


@dataclass
class QuotaDecision:
    allowed: bool
    message: str = ""
    plan: str = "FREE"
    used_today: int = 0
    budget: int = 300_000


class QuotaChecker:
    """Pure checker over a usage reader. ``usage_reader(user_id)`` must
    return ``(plan, used_today)`` or raise. Any raise -> deny."""

    def __init__(self, usage_reader=None):
        # Default reader: empty (deny). The deploy wiring injects the
        # real reader (quota.db). Tests inject fakes.
        self.usage_reader = usage_reader or self._deny_reader

    @staticmethod
    def _deny_reader(user_id: str):
        raise RuntimeError("no usage reader configured — fail-closed")

    def check(self, user_id: str) -> QuotaDecision:
        try:
            plan, used = self.usage_reader(user_id)
        except Exception:  # noqa: BLE001 — fail-closed by design
            return QuotaDecision(False, PLAN_UNKNOWN_MESSAGE,
                                 plan="UNKNOWN", used_today=0, budget=0)
        plan = (plan or "FREE").upper()
        if plan not in BUDGETS:
            return QuotaDecision(False, PLAN_UNKNOWN_MESSAGE,
                                 plan=plan, used_today=0, budget=0)
        budget = BUDGETS[plan]
        limit = FREE_HARD_BLOCK if plan == "FREE" else budget
        if used >= limit:
            if plan == "FREE":
                return QuotaDecision(False, FREE_HARD_BLOCK_MESSAGE,
                                     plan=plan, used_today=used, budget=budget)
            return QuotaDecision(
                False, "انتهت باقتك لهذا اليوم، اشترك للمتابعة.",
                plan=plan, used_today=used, budget=budget)
        return QuotaDecision(True, "", plan=plan, used_today=used, budget=budget)

    def display_counter(self, user_id: str) -> str:
        """The always-visible counter: ``300,000 / 300,000`` form. The
        grace rule: while used is between budget and hard block, the
        display stays at the budget number."""
        decision = self.check(user_id)
        shown = min(decision.used_today, decision.budget) \
            if decision.budget else decision.used_today
        return f"{shown:,} / {decision.budget:,}"
