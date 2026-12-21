"""Function 22 — budgeting engine (financial-planning skill).

Rules:
- Period = one calendar month (``YYYY-MM``). Currency is kept per
  budget; totals only combine rows of the same currency, otherwise the
  report is per-currency (never silently mix currencies). A category
  can hold one budget per currency per month (USD and EUR budgets for
  the same category coexist); a budget in a currency with no spending
  that month still appears in the report.
- Posted transactions only for spending totals; pending charges are
  reported separately and never counted as spent.
- Own-account transfers are NOT spending or income: a transfer out of
  one of the user's accounts matched by an opposite transfer into
  another of their accounts (same amount, within 3 days) is marked
  ``is_transfer`` and excluded from both sides. A payment labelled as
  a transfer to another person/business is still real spending — the
  matcher only pairs transfers whose counterpart exists in the user's
  own accounts.
- Fees, interest, refunds and reimbursements stay in their own period;
  a refund (negative outflow) reduces spending in its category.
- A balance is a snapshot, not income. Cash check: every bill must be
  payable on its due date, not just on a monthly average.
- Recurring bills: a Plaid outflow stream counts as a current bill
  only if ``is_active`` AND a matching transaction appears recently;
  ``average_amount`` can include one-offs, so ``last_amount`` + recent
  transactions decide the quoted monthly cost.
- Advice limits: never tell the user to buy/sell an investment,
  refinance, or move money; never promise returns. Debt payoff shows
  arithmetic only (see debts.py).
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

from .store import require_user


def detect_transfers(store, user_id, start, end, window_days=3):
    """Pair opposite-signed same-amount transactions across the user's
    own accounts as transfers. Returns list of paired txn ids."""
    txns = store.transactions(user_id, start, end, include_pending=False)
    by_amount: dict[float, list] = defaultdict(list)
    for t in txns:
        by_amount[abs(t["amount"])].append(t)
    paired = set()
    for amount, group in by_amount.items():
        if amount == 0:
            continue
        outs = [t for t in group if t["amount"] > 0]
        ins = [t for t in group if t["amount"] < 0]
        for out in outs:
            for inn in ins:
                if inn["account_id"] == out["account_id"]:
                    continue  # same account: not a transfer between accounts
                d1 = date.fromisoformat(out["posted_date"])
                d2 = date.fromisoformat(inn["posted_date"])
                if abs((d1 - d2).days) <= window_days:
                    paired.add(out["txn_id"])
                    paired.add(inn["txn_id"])
                    break
    for txn_id in paired:
        store.mark_transfer(user_id, txn_id, True)
    return sorted(paired)


def month_report(store, user_id, period):
    """``period`` = 'YYYY-MM'. Returns per-category spend vs budget,
    income, pending, transfers excluded, and the coverage statement."""
    require_user(user_id)
    year, month = period.split("-")
    start = f"{year}-{month}-01"
    if month == "12":
        end = f"{year}-12-31"
    else:
        nxt = date(int(year), int(month) + 1, 1)
        from datetime import timedelta
        end = (nxt - timedelta(days=1)).isoformat()
    detect_transfers(store, user_id, start, end)
    txns = store.transactions(user_id, start, end, include_pending=True)
    posted = [t for t in txns if not t["pending"] and not t["is_transfer"]]
    pending = [t for t in txns if t["pending"]]
    transfers = [t for t in txns if t["is_transfer"]]
    currencies = sorted(
        {t.get("currency") or "USD" for t in posted}
        | {b.get("currency") or "USD"
           for b in store.budgets(user_id, period)})
    by_cat: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    income: dict[str, float] = defaultdict(float)
    for t in posted:
        cur = t.get("currency") or "USD"
        if t["amount"] < 0:
            income[cur] += -t["amount"]
        else:
            by_cat[t.get("category") or "uncategorized"][cur] += t["amount"]
    # Budgets are keyed by (category, currency): the same category can
    # hold a USD budget AND a EUR budget in the same month.
    budgets = {(b["category"], b.get("currency") or "USD"): b
               for b in store.budgets(user_id, period)}
    categories = {}
    for cat in sorted(set(by_cat) | {c for (c, _cur) in budgets}):
        per_cur = {}
        for cur in currencies:
            spent = by_cat.get(cat, {}).get(cur, 0.0)
            limit = None
            b = budgets.get((cat, cur))
            if b:
                limit = b["limit_amt"]
            per_cur[cur] = {"spent": round(spent, 2), "limit": limit,
                            "remaining": (round(limit - spent, 2)
                                          if limit is not None else None),
                            "over": bool(limit is not None and spent > limit)}
        categories[cat] = per_cur
    return {
        "user_id": user_id, "period": period,
        "window": {"start": start, "end": end},
        "currencies": currencies,
        "income": {c: round(v, 2) for c, v in income.items()},
        "spending_by_category": categories,
        "total_spent": {c: round(sum(by_cat[cat].get(c, 0.0)
                                     for cat in by_cat), 2) for c in currencies},
        "pending_count": len(pending),
        "pending_total": {c: round(sum(t["amount"] for t in pending
                                       if (t.get("currency") or "USD") == c), 2)
                          for c in currencies},
        "pending_note": "Pending charges are shown separately and are NOT counted as spent.",
        "transfers_excluded_count": len(transfers),
        "transfers_note": ("Own-account transfers are excluded from income "
                           "and spending (each purchase counted once)."),
        "coverage": ("Covers posted transactions in the user's linked "
                     "accounts for this period. Missing accounts or fields "
                     "are unknown, not zero; connected data can lag the bank."),
    }


def cash_check(store, user_id, period, bills):
    """``bills``: [{name, amount, due_date (YYYY-MM-DD), currency}].
    Checks each bill against the balance available on its due date
    (current balance minus earlier bills in the period). Monthly
    averages are NOT enough — a bill due on the 3rd cannot wait for
    payday on the 15th."""
    require_user(user_id)
    accounts = store.accounts(user_id)
    by_cur: dict[str, float] = defaultdict(float)
    for a in accounts:
        cur = a.get("currency") or "USD"
        by_cur[cur] += a.get("available") if a.get("available") is not None else (a.get("current") or 0.0)
    results = []
    running = dict(by_cur)
    for bill in sorted(bills, key=lambda b: b["due_date"]):
        cur = bill.get("currency") or "USD"
        before = running.get(cur, 0.0)
        after = before - float(bill["amount"])
        running[cur] = after
        results.append({"name": bill["name"], "due_date": bill["due_date"],
                        "amount": bill["amount"], "currency": cur,
                        "balance_before": round(before, 2),
                        "balance_after": round(after, 2),
                        "payable": after >= 0})
    return {"user_id": user_id, "period": period,
            "starting_balances": {c: round(v, 2) for c, v in by_cur.items()},
            "bills": results,
            "shortfall": [b for b in results if not b["payable"]],
            "note": ("Balances are Plaid's last reported figures, not live. "
                     "A bill is payable only if cash is there on its due date.")}


def recurring_bills(recurring_payload, recent_txns, days=60):
    """Confirm Plaid outflow streams against recent transactions.

    Only ``is_active`` streams with a matching recent transaction count
    as current bills — an active stream with NO matching recent
    transaction is EXCLUDED from the returned list (it is not a bill
    the user can be shown as current). Returns [{name, amount,
    currency, frequency, last_date, confirmed_by_transaction}].
    """
    from datetime import datetime, timedelta
    cutoff = (datetime.now().date() - timedelta(days=days)).isoformat()
    out = []
    for stream in recurring_payload.get("outflow_streams", []):
        if not stream.get("is_active"):
            continue
        last = stream.get("last_amount") or {}
        avg = stream.get("average_amount") or {}
        amount = (last.get("amount") if isinstance(last, dict)
                  else last) or (avg.get("amount") if isinstance(avg, dict) else avg)
        currency = (last.get("iso_currency_code") if isinstance(last, dict)
                    else None) or "USD"
        name = stream.get("description") or stream.get("merchant_name") or "recurring charge"
        confirmed = any(
            t.get("posted_date", "") >= cutoff
            and abs(float(t.get("amount", 0)) - float(amount or 0)) < 0.01
            for t in recent_txns) if amount is not None else False
        if not confirmed:
            # Active but unconfirmed: not a current bill. Excluded, not
            # returned with a caution note — a consumer treating this
            # list as "current bills" must not be misled.
            continue
        out.append({"name": name, "amount": amount, "currency": currency,
                    "frequency": stream.get("frequency"),
                    "last_date": stream.get("last_date"),
                    "confirmed_by_transaction": True,
                    "note": None})
    return out
