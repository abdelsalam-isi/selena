"""Function 22 — CSV statement import (no-link fallback).

When the user would rather not connect accounts (or to check connected
data), work from statements / CSV exports. Column detection is
best-effort and tolerant: date / description / amount headers are
matched case-insensitively, amounts may carry currency symbols and
thousands separators, and a separate debit/credit column pair is
supported. Rows that cannot be parsed are reported, never guessed.
Dedup key = (posted date, amount, name, account) — re-importing the
same file adds nothing.
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
from datetime import datetime

from .store import require_user

_DATE_HEADERS = ("date", "posted date", "posting date", "transaction date")
_DESC_HEADERS = ("description", "name", "merchant", "payee", "narrative")
_AMOUNT_HEADERS = ("amount", "value", "total")
_DEBIT_HEADERS = ("debit", "withdrawal", "money out", "spent")
_CREDIT_HEADERS = ("credit", "deposit", "money in", "received")


def _norm(header: str) -> str:
    return re.sub(r"[^a-z ]", "", header.lower()).strip()


def _pick(fieldnames, candidates):
    normed = {_norm(h): h for h in fieldnames}
    for cand in candidates:
        if cand in normed:
            return normed[cand]
    return None


def _parse_amount(text: str) -> float:
    if text is None:
        raise ValueError("missing amount")
    t = str(text).strip().replace(",", "").replace("$", "").replace("£", "").replace("€", "")
    negative = t.startswith("(") and t.endswith(")")
    t = t.strip("()")
    return -abs(float(t)) if negative else float(t)


def _parse_date(text: str) -> str:
    t = str(text).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d",
                "%d-%m-%Y", "%d %b %Y", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(t, fmt).date().isoformat()
        except ValueError:
            continue
    raise ValueError(f"unparseable date: {t!r}")


def parse_csv(text: str, account_id: str, default_currency="USD"):
    """Parse CSV text -> (transactions, errors). Transactions are dicts
    with keys: posted_date, name, amount, currency, category(None),
    pending(False). Amount sign: POSITIVE = outflow (spending),
    NEGATIVE = inflow — the Plaid convention, kept everywhere."""
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("CSV has no header row")
    date_col = _pick(reader.fieldnames, _DATE_HEADERS)
    desc_col = _pick(reader.fieldnames, _DESC_HEADERS)
    amount_col = _pick(reader.fieldnames, _AMOUNT_HEADERS)
    debit_col = _pick(reader.fieldnames, _DEBIT_HEADERS)
    credit_col = _pick(reader.fieldnames, _CREDIT_HEADERS)
    if not date_col or not desc_col or (not amount_col and not debit_col):
        raise ValueError(
            f"CSV headers not recognised (have: {reader.fieldnames}); need a "
            f"date, a description and an amount (or debit/credit) column")
    txns, errors = [], []
    for i, row in enumerate(reader, start=2):
        try:
            day = _parse_date(row[date_col])
            name = (row[desc_col] or "").strip()
            if not name:
                raise ValueError("empty description")
            if amount_col:
                amount = _parse_amount(row[amount_col])
            else:
                debit = _parse_amount(row[debit_col]) if (row.get(debit_col) or "").strip() else 0.0
                credit = _parse_amount(row[credit_col]) if credit_col and (row.get(credit_col) or "").strip() else 0.0
                amount = debit - credit  # outflow positive
            txns.append({"posted_date": day, "name": name, "amount": amount,
                         "currency": default_currency, "category": None,
                         "pending": False,
                         "dedup_key": hashlib.sha256(
                             f"{day}|{amount}|{name}|{account_id}".encode()
                         ).hexdigest()[:32]})
        except (ValueError, TypeError) as exc:
            errors.append({"row": i, "error": str(exc)})
    return txns, errors


def import_csv(store, user_id, account_id, item_id, text, currency="USD"):
    """Parse + store. Returns counts; never raises on a bad row."""
    require_user(user_id)
    txns, errors = parse_csv(text, account_id, currency)
    stored = 0
    for t in txns:
        store.upsert_transaction(
            user_id, txn_id=f"csv:{t['dedup_key']}", account_id=account_id,
            item_id=item_id, posted_date=t["posted_date"], name=t["name"],
            amount=t["amount"], currency=t["currency"],
            category=t.get("category"), pending=False,
            dedup_key=t["dedup_key"])
        stored += 1
    return {"user_id": user_id, "account_id": account_id, "parsed": len(txns),
            "stored": stored, "errors": errors}
