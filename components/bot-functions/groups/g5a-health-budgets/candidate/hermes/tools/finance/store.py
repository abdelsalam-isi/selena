"""Function 22 — finance store: per-user SQLite, §36-scoped, fail closed.

Tables:
  plaid_items   one row per linked institution (access token = vault name)
  accounts      linked accounts (masked numbers only — never full numbers)
  transactions  posted + pending, deduped by (user, source, txn id / hash)
  budgets       monthly category budgets per user, one row per
                (user, period, category, currency)
  debts         loans/cards tracked for payoff plans
  sync_cursors  Plaid transactions-sync cursors per item
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS plaid_items (
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  institution_name TEXT,
  vault_name TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'sandbox',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS accounts (
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT,
  subtype TEXT,
  mask TEXT,
  currency TEXT,
  available REAL,
  current REAL,
  limit_amt REAL,
  PRIMARY KEY (user_id, account_id)
);
CREATE TABLE IF NOT EXISTS transactions (
  user_id TEXT NOT NULL,
  txn_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  posted_date TEXT NOT NULL,
  authorized_date TEXT,
  name TEXT NOT NULL,
  merchant_name TEXT,
  amount REAL NOT NULL,
  currency TEXT,
  category TEXT,
  pending INTEGER NOT NULL DEFAULT 0,
  is_transfer INTEGER NOT NULL DEFAULT 0,
  dedup_key TEXT NOT NULL,
  PRIMARY KEY (user_id, txn_id),
  UNIQUE (user_id, dedup_key)
);
CREATE TABLE IF NOT EXISTS budgets (
  user_id TEXT NOT NULL,
  period TEXT NOT NULL,
  category TEXT NOT NULL,
  limit_amt REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  PRIMARY KEY (user_id, period, category, currency)
);
CREATE TABLE IF NOT EXISTS debts (
  user_id TEXT NOT NULL,
  debt_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  balance REAL NOT NULL,
  apr REAL,
  min_payment REAL,
  due_day INTEGER,
  currency TEXT NOT NULL DEFAULT 'USD',
  PRIMARY KEY (user_id, debt_id)
);
CREATE TABLE IF NOT EXISTS sync_cursors (
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  cursor TEXT,
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_txn_user_date ON transactions(user_id, posted_date);
CREATE INDEX IF NOT EXISTS idx_txn_user_cat ON transactions(user_id, category);
"""


def require_user(user_id: str) -> str:
    if not isinstance(user_id, str) or not user_id.strip():
        raise ValueError("user_id is required (fail closed, §36)")
    return user_id.strip()


class FinanceStore:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self.path))
        self._conn.row_factory = sqlite3.Row
        self._conn.executescript(SCHEMA)
        self._conn.commit()

    def close(self):
        self._conn.close()

    # plaid items / accounts ----------------------------------------------
    def upsert_item(self, user_id, item_id, institution_name, vault_name,
                    environment, created_at, status="active"):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO plaid_items VALUES (?,?,?,?,?,?,?)",
            (user_id, item_id, institution_name, vault_name, environment,
             status, created_at))
        self._conn.commit()

    def items(self, user_id):
        require_user(user_id)
        return [dict(r) for r in self._conn.execute(
            "SELECT * FROM plaid_items WHERE user_id=?", (user_id,))]

    def upsert_account(self, user_id, account_id, item_id, name, type_,
                       subtype, mask, currency, available, current, limit_amt):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (user_id, account_id, item_id, name, type_, subtype, mask,
             currency, available, current, limit_amt))
        self._conn.commit()

    def accounts(self, user_id):
        require_user(user_id)
        return [dict(r) for r in self._conn.execute(
            "SELECT * FROM accounts WHERE user_id=? ORDER BY name", (user_id,))]

    # transactions ----------------------------------------------------------
    def upsert_transaction(self, user_id, txn_id, account_id, item_id,
                           posted_date, name, amount, currency=None,
                           merchant_name=None, category=None, pending=False,
                           authorized_date=None, dedup_key=None):
        require_user(user_id)
        key = dedup_key or f"{posted_date}|{amount}|{name}|{account_id}"
        self._conn.execute(
            """INSERT INTO transactions
               (user_id, txn_id, account_id, item_id, posted_date,
                authorized_date, name, merchant_name, amount, currency,
                category, pending, is_transfer, dedup_key)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?)
               ON CONFLICT(user_id, txn_id) DO UPDATE SET
               posted_date=excluded.posted_date, name=excluded.name,
               amount=excluded.amount, category=excluded.category,
               pending=excluded.pending""",
            (user_id, txn_id, account_id, item_id, posted_date,
             authorized_date, name, merchant_name, float(amount), currency,
             category, 1 if pending else 0, key))
        self._conn.commit()

    def transactions(self, user_id, start=None, end=None, category=None,
                     include_pending=False):
        require_user(user_id)
        sql = "SELECT * FROM transactions WHERE user_id=?"
        args: list = [user_id]
        if start:
            sql += " AND posted_date>=?"; args.append(start)
        if end:
            sql += " AND posted_date<=?"; args.append(end)
        if category:
            sql += " AND category=?"; args.append(category)
        if not include_pending:
            sql += " AND pending=0"
        sql += " ORDER BY posted_date, name"
        return [dict(r) for r in self._conn.execute(sql, args)]

    def mark_transfer(self, user_id, txn_id, is_transfer=True):
        require_user(user_id)
        self._conn.execute(
            "UPDATE transactions SET is_transfer=? WHERE user_id=? AND txn_id=?",
            (1 if is_transfer else 0, user_id, txn_id))
        self._conn.commit()

    # budgets / debts -------------------------------------------------------
    def set_budget(self, user_id, period, category, limit_amt, currency="USD"):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO budgets VALUES (?,?,?,?,?)",
            (user_id, period, category, float(limit_amt), currency))
        self._conn.commit()

    def budgets(self, user_id, period):
        require_user(user_id)
        return [dict(r) for r in self._conn.execute(
            "SELECT * FROM budgets WHERE user_id=? AND period=?",
            (user_id, period))]

    def upsert_debt(self, user_id, debt_id, name, kind, balance, apr=None,
                    min_payment=None, due_day=None, currency="USD"):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO debts VALUES (?,?,?,?,?,?,?,?,?)",
            (user_id, debt_id, name, kind, float(balance), apr, min_payment,
             due_day, currency))
        self._conn.commit()

    def debts(self, user_id):
        require_user(user_id)
        return [dict(r) for r in self._conn.execute(
            "SELECT * FROM debts WHERE user_id=? ORDER BY name", (user_id,))]

    # cursors ---------------------------------------------------------------
    def get_cursor(self, user_id, item_id):
        require_user(user_id)
        row = self._conn.execute(
            "SELECT cursor FROM sync_cursors WHERE user_id=? AND item_id=?",
            (user_id, item_id)).fetchone()
        return row["cursor"] if row else None

    def set_cursor(self, user_id, item_id, cursor):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO sync_cursors VALUES (?,?,?)",
            (user_id, item_id, cursor))
        self._conn.commit()

    # -- explicit, approval-gated delete ----------------------------------
    # Unlinking / revoking never deletes synced data; this is the
    # separate explicit operation for that. Callers must pass
    # confirm=True. The vault-held access token itself is NOT deleted
    # here — token revocation lives with the vault/Sentinel, not the
    # finance store.
    def delete_user_data(self, user_id):
        require_user(user_id)
        counts = {}
        for table in ("plaid_items", "accounts", "transactions",
                      "budgets", "debts", "sync_cursors"):
            cur = self._conn.execute(
                f"DELETE FROM {table} WHERE user_id=?", (user_id,))
            counts[table] = cur.rowcount
        self._conn.commit()
        return counts
