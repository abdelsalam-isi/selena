"""Function 22 — debt payoff comparison (avalanche vs snowball).

Pure arithmetic, no advice to borrow / refinance / move money:
- Avalanche: pay extra toward the highest APR first (lowest total
  interest).
- Snowball: pay extra toward the smallest balance first (fastest first
  win; may cost more interest).
Both plans pay every debt's minimum each month, then throw the same
``extra`` at the prioritised debt. Simulation is monthly, interest
accrues at APR/12 on the opening balance, and a debt with no APR is
treated as 0% (reported as unknown APR, not assumed). A plan that
cannot cover all minimums is reported as infeasible, not silently
adjusted.
"""
from __future__ import annotations


def simulate(debts, extra_per_month, order):
    """``debts``: [{name, balance, apr, min_payment}]. ``order``: list of
    indices in payoff priority. Returns {months, total_interest,
    total_paid, payoff_order, per_debt}. Deterministic; capped at
    600 months (50y) to avoid runaway loops."""
    balances = [float(d["balance"]) for d in debts]
    aprs = [float(d.get("apr") or 0.0) / 100.0 for d in debts]
    mins = [float(d.get("min_payment") or 0.0) for d in debts]
    months = 0
    total_interest = 0.0
    payoff_order = []
    paid_off_month = [None] * len(debts)

    def _mark_paid(i):
        # Record the month a debt hits zero (and its payoff order).
        if balances[i] <= 0.005 and paid_off_month[i] is None:
            paid_off_month[i] = months
            if debts[i]["name"] not in payoff_order:
                payoff_order.append(debts[i]["name"])

    while any(b > 0.005 for b in balances) and months < 600:
        months += 1
        for i, b in enumerate(balances):
            if b > 0:
                interest = b * aprs[i] / 12.0
                balances[i] += interest
                total_interest += interest
        budget = sum(mins) + float(extra_per_month)
        # Minimums first.
        for i in range(len(debts)):
            if balances[i] <= 0:
                continue
            pay = min(mins[i], balances[i], budget)
            balances[i] -= pay
            budget -= pay
            _mark_paid(i)
        # Extra (whatever is left of the budget) to the priority debt.
        for i in order:
            if budget <= 0:
                break
            if balances[i] > 0:
                pay = min(balances[i], budget)
                balances[i] -= pay
                budget -= pay
                _mark_paid(i)
    done = all(b <= 0.005 for b in balances)
    return {"months": months if done else None, "done": done,
            "total_interest": round(total_interest, 2),
            "total_paid": round(sum(float(d["balance"]) for d in debts) + total_interest, 2),
            "payoff_order": payoff_order,
            "per_debt": [{"name": debts[i]["name"],
                          "paid_off_month": paid_off_month[i]}
                         for i in range(len(debts))]}


def compare_payoff_plans(debts, extra_per_month):
    """Compare avalanche vs snowball on the same debts + same extra."""
    if not debts:
        raise ValueError("no debts to compare")
    if float(extra_per_month) < 0:
        raise ValueError("extra_per_month cannot be negative")
    total_min = sum(float(d.get("min_payment") or 0.0) for d in debts)
    by_apr = sorted(range(len(debts)),
                    key=lambda i: (-float(debts[i].get("apr") or 0.0),
                                   float(debts[i]["balance"])))
    by_balance = sorted(range(len(debts)), key=lambda i: float(debts[i]["balance"]))
    avalanche = simulate(debts, extra_per_month, by_apr)
    snowball = simulate(debts, extra_per_month, by_balance)
    return {
        "debts": [{"name": d["name"], "balance": d["balance"],
                   "apr": d.get("apr"), "min_payment": d.get("min_payment")}
                  for d in debts],
        "extra_per_month": extra_per_month,
        "minimums_total_per_month": round(total_min, 2),
        "avalanche_highest_apr_first": avalanche,
        "snowball_smallest_balance_first": snowball,
        "cheapest_by_interest": (
            "avalanche" if avalanche["total_interest"] <= snowball["total_interest"]
            else "snowball"),
        "note": ("Arithmetic only — this does not tell you to borrow, "
                 "refinance or move money. Minimum payments must be met on "
                 "every debt for a plan to work; APRs shown as null are "
                 "unknown, treated as 0% here and flagged in the debt list."),
    }
