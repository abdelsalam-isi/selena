"""Function 22 — service: the tool surface the front agent calls.

Every method takes ``user_id`` first and enforces §36 scoping; the
store enforces it again. Plaid access tokens are vault credentials:
``link_item`` returns the link token (safe to show the client) and the
vault NAME for the access token — never the token itself. Read methods
resolve the token at the network boundary via the injected
``resolve_access_token(user_id, vault_name)`` callable (the Sentinel
gate) when one is provided; otherwise they resolve it through the
group's own Sentinel ``Vault`` instance (``sentinel/vault.py``, a
de-linked copy of the W23 stand-in), which the link flow stored the
token in at link time. Agent code never holds a real token either way:
it only ever sees the ``{{vault:...}}`` surrogate.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sentinel.vault import Vault

from .budget_engine import cash_check, month_report, recurring_bills
from .csv_import import import_csv
from .debts import compare_payoff_plans
from .plaid_connector import PlaidConnector, StubTransport
from .store import FinanceStore, require_user


def _now():
    return datetime.now(timezone.utc).isoformat()


class FinanceService:
    def __init__(self, store: FinanceStore, plaid_client_id=None,
                 plaid_secret=None, plaid_environment="sandbox",
                 transport=None, resolve_access_token=None, vault=None):
        self.store = store
        self.plaid_client_id = plaid_client_id
        self.plaid_secret = plaid_secret
        self.plaid_environment = plaid_environment
        self.transport = transport
        # Callable: (user_id, vault_name) -> real access token, called
        # only after an allow decision. None in tests (the vault below
        # is the resolve path there).
        self.resolve_access_token = resolve_access_token
        # The Sentinel vault the link flow stores access tokens in.
        # A caller may inject one (e.g. the real per-user Sentinel
        # service at deploy time); by default this candidate owns a
        # per-process stand-in Vault. The vault copy is de-linked
        # (plain cp) from the W23 original — never re-link it.
        self.vault = vault if vault is not None else Vault()

    def _plaid(self, user_id):
        require_user(user_id)
        if not self.plaid_client_id or not self.plaid_secret:
            raise ValueError("Plaid is not configured (named gap: Plaid "
                             "client_id/secret in the vault + owner decision "
                             "on production vs sandbox)")
        return PlaidConnector(user_id, self.plaid_client_id, self.plaid_secret,
                              self.plaid_environment,
                              transport=self.transport or StubTransport())

    def _access_token(self, user_id, item_id):
        items = [i for i in self.store.items(user_id) if i["item_id"] == item_id]
        if not items:
            raise ValueError("no such linked institution for this user")
        vault_name = items[0]["vault_name"]
        if self.resolve_access_token is not None:
            # Deploy path: the Sentinel gate resolves the token after
            # an allow decision; this stays the only read path there.
            return self.resolve_access_token(user_id, vault_name)
        # Candidate path: resolve through the vault the link flow
        # stored the token in. Fail closed if it is not there — a
        # missing token must never silently fall back to the vault
        # NAME as a token (that fallback masked a discarded token).
        surrogate = self.vault.surrogate_for(user_id, vault_name)
        if surrogate is None:
            raise ValueError("no access token in the vault for this item "
                             "— link the institution first")
        token = self.vault.resolve(user_id, surrogate)
        if token is None:
            raise ValueError("vault could not resolve the access token "
                             "for this item")
        return token

    def _record_linked_item(self, user_id, connector, exchanged,
                            institution_name):
        """Store the exchanged access token in the vault under
        ``plaid_<item_id>`` and record the Item (vault NAME only).
        The underscore (not a colon) is deliberate: the Sentinel
        vault's surrogate grammar is ``{{vault:NAME:xxxx}}`` with NAME
        matching ``[A-Za-z0-9_.-]+`` — a ``plaid:<item_id>`` name would
        produce a surrogate ``Vault.resolve``/``redact`` cannot parse,
        so the token could never round-trip. Returns (item_id,
        vault_name, surrogate). The raw token is never returned,
        logged, or stored outside the vault."""
        item_id = exchanged["item_id"]
        vault_name = f"plaid_{item_id}"
        surrogate = self.vault.store(user_id, vault_name,
                                     exchanged["access_token"])
        self.store.upsert_item(user_id, item_id, institution_name,
                               vault_name, connector.environment, _now())
        return item_id, vault_name, surrogate

    # -- linking ------------------------------------------------------------
    def create_link_token(self, user_id, products=None):
        return self._plaid(user_id).create_link_token(products)

    def link_item_sandbox(self, user_id, institution_id="ins_109508"):
        """Sandbox-only helper: mint + exchange without Plaid Link, then
        record the Item. Production MUST go through Plaid Link
        (``link_exchange``). The exchanged access token is stored in
        the Sentinel vault under ``plaid_<item_id>``; the response
        carries only the vault name + surrogate, never the token."""
        connector = self._plaid(user_id)
        if connector.environment != "sandbox":
            raise ValueError("link_item_sandbox is sandbox-only; production "
                             "uses Plaid Link (create_link_token)")
        public = connector.create_sandbox_public_token(institution_id)
        exchanged = connector.exchange_public_token(public["public_token"])
        item_id, vault_name, surrogate = self._record_linked_item(
            user_id, connector, exchanged, institution_id)
        return {"user_id": user_id, "item_id": item_id,
                "vault_name": vault_name,
                "vault_surrogate": surrogate,
                "note": ("access_token stored in the Sentinel vault under "
                         "this name; the agent never sees the token itself, "
                         "only the surrogate.")}

    def link_exchange(self, user_id, public_token, institution_name=""):
        """Production Link flow: exchange the ``public_token`` Plaid Link
        returned on success for the long-lived access token and store it
        in the Sentinel vault (same as the sandbox helper)."""
        connector = self._plaid(user_id)
        exchanged = connector.exchange_public_token(public_token)
        item_id, vault_name, surrogate = self._record_linked_item(
            user_id, connector, exchanged, institution_name)
        return {"user_id": user_id, "item_id": item_id,
                "vault_name": vault_name,
                "vault_surrogate": surrogate,
                "note": ("access_token stored in the Sentinel vault under "
                         "this name; the agent never sees the token itself, "
                         "only the surrogate.")}

    def linked_items(self, user_id):
        return [{"item_id": i["item_id"],
                 "institution_name": i["institution_name"],
                 "environment": i["environment"], "status": i["status"]}
                for i in self.store.items(user_id)]

    # -- reads ----------------------------------------------------------------
    def sync_accounts(self, user_id, item_id):
        connector = self._plaid(user_id)
        payload = connector.accounts(self._access_token(user_id, item_id))
        for a in payload.get("accounts", []):
            balances = a.get("balances", {}) or {}
            self.store.upsert_account(
                user_id, a["account_id"], item_id, a.get("name", "account"),
                a.get("type"), a.get("subtype"), a.get("mask"),
                balances.get("iso_currency_code"),
                balances.get("available"), balances.get("current"),
                balances.get("limit"))
        return {"user_id": user_id, "item_id": item_id,
                "accounts": len(payload.get("accounts", [])),
                "note": "Balances are Plaid's last reported figures, not live. "
                        "Only masked account numbers are stored."}

    def sync_transactions(self, user_id, item_id, start_date, end_date):
        connector = self._plaid(user_id)
        payload = connector.transactions_get(
            self._access_token(user_id, item_id), start_date, end_date)
        stored = 0
        accounts = {a["account_id"]: a for a in payload.get("accounts", [])}
        for t in payload.get("transactions", []):
            # Plaid: positive = outflow, negative = inflow. Keep as-is.
            self.store.upsert_transaction(
                user_id, t["transaction_id"], t["account_id"], item_id,
                t["date"], t.get("name", "transaction"), t["amount"],
                currency=t.get("iso_currency_code"),
                merchant_name=t.get("merchant_name"),
                category=(t.get("personal_finance_category") or {}).get("primary"),
                pending=bool(t.get("pending")),
                authorized_date=t.get("authorized_date"))
            stored += 1
        return {"user_id": user_id, "item_id": item_id, "stored": stored,
                "total_available": payload.get("total_transactions"),
                "coverage_note": ("Missing accounts are unknown, not zero; "
                                  "connected data can lag the bank.")}

    def sync_liabilities(self, user_id, item_id):
        connector = self._plaid(user_id)
        payload = connector.liabilities(self._access_token(user_id, item_id))
        liab = payload.get("liabilities", {}) or {}
        count = 0
        for kind, entries in (("credit", liab.get("credit") or []),
                              ("student", liab.get("student") or []),
                              ("mortgage", liab.get("mortgage") or [])):
            for e in entries:
                acct = e.get("account_id") or f"{kind}-{count}"
                balance = (e.get("last_statement_balance")
                           or e.get("balance") or 0)
                apr = (e.get("aprs") or [{}])[0].get("apr_percentage") \
                    if e.get("aprs") else None
                self.store.upsert_debt(
                    user_id, f"plaid:{acct}", e.get("name") or kind, kind,
                    balance, apr=apr,
                    min_payment=e.get("minimum_payment_amount"))
                count += 1
        return {"user_id": user_id, "item_id": item_id, "debts_recorded": count}

    def recurring_bills(self, user_id, item_id):
        connector = self._plaid(user_id)
        payload = connector.recurring(self._access_token(user_id, item_id))
        recent = self.store.transactions(user_id, include_pending=False)
        return recurring_bills(payload, recent)

    # -- budgets / debts / cash ----------------------------------------------
    def set_budget(self, user_id, period, category, limit_amt, currency="USD"):
        self.store.set_budget(user_id, period, category, limit_amt, currency)
        return {"user_id": user_id, "period": period, "category": category,
                "limit": limit_amt, "currency": currency}

    def month_report(self, user_id, period):
        return month_report(self.store, user_id, period)

    def cash_check(self, user_id, period, bills):
        return cash_check(self.store, user_id, period, bills)

    def payoff_comparison(self, user_id, extra_per_month):
        debts = [{"name": d["name"], "balance": d["balance"],
                  "apr": d.get("apr"), "min_payment": d.get("min_payment")}
                 for d in self.store.debts(user_id)]
        return compare_payoff_plans(debts, extra_per_month)

    def import_csv(self, user_id, account_id, item_id, text, currency="USD"):
        return import_csv(self.store, user_id, account_id, item_id, text, currency)

    # -- explicit delete -----------------------------------------------------
    def delete_user_data(self, user_id, confirm=False):
        """Explicit, approval-gated delete of ALL of the user's finance
        data (linked items, accounts, transactions, budgets, debts,
        sync cursors). ``confirm`` must be True, otherwise it fails
        closed and deletes nothing. The vault-held access token is not
        deleted here — token revocation lives with Sentinel."""
        require_user(user_id)
        if confirm is not True:
            raise ValueError("delete_user_data requires confirm=True: "
                             "deleting all finance data is explicit only")
        return {"user_id": user_id,
                "deleted": self.store.delete_user_data(user_id)}
