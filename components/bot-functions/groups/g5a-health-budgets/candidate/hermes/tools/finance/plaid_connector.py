"""Function 22 — Plaid connector (finance data source).

Plaid flow (verified against Plaid quickstart docs, 2026):
  1. Server creates a ``link_token`` (``POST /link/token/create``) with
     ``client_id``, ``secret`` (vault), ``user.client_user_id`` and the
     product list (auth, transactions, liabilities, investments).
  2. User links in Plaid Link (client-side). Bank credentials are typed
     into Plaid's UI — our code NEVER sees them.
  3. ``onSuccess`` returns a short-lived ``public_token``; the server
     exchanges it (``POST /item/public_token/exchange``) for a long-lived
     ``access_token``. That token is a credential: it is stored in the
     Sentinel vault under a per-user name (``plaid_<item_id>`` — the
     vault's surrogate grammar ``[A-Za-z0-9_.-]+`` forbids a colon) and
     the agent only ever sees its ``{{vault:...}}`` surrogate.
  4. Product endpoints use the access token (resolved at the network
     boundary, after an allow decision — never in agent-visible args).

Environments: ``sandbox`` (free, fake institutions, ``user_good`` /
``pass_good``), ``development`` (100 free live Items), ``production``
(contract, metered). Sandbox Items cannot be promoted to production.

Plaid is READ-ONLY: it cannot move money, pay a bill, trade, or open/
close/change an account. Any money movement is a separate, explicitly
approved action through the user's bank — out of scope here.

Transport is injected (``urllib`` HTTP transport for real calls,
``StubTransport`` for tests). Amounts: Plaid reports POSITIVE = outflow,
NEGATIVE = inflow (including refunds). Balances are Plaid's last
reported figures, not live; data can lag the bank; missing accounts
are UNKNOWN, not zero.
"""
from __future__ import annotations

import json
import urllib.request
import urllib.error
from dataclasses import dataclass

from .store import require_user

ENV_BASE = {
    "sandbox": "https://sandbox.plaid.com",
    "development": "https://development.plaid.com",
    "production": "https://production.plaid.com",
}
PRODUCTS = ["auth", "transactions", "liabilities", "investments"]


class PlaidError(Exception):
    pass


class BaseTransport:
    def post(self, base_url, path, payload): raise NotImplementedError


class HttpTransport(BaseTransport):
    """Real Plaid HTTP transport (urllib, stdlib only).

    ``client_id`` / ``secret`` arrive here already resolved from vault
    surrogates by the caller (the gate), and are never logged.
    """

    def post(self, base_url, path, payload):
        body = json.dumps(payload).encode()
        req = urllib.request.Request(base_url + path, data=body,
                                     headers={"Content-Type": "application/json"},
                                     method="POST")
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read())
            except Exception:
                detail = {"error_message": exc.reason}
            raise PlaidError(
                f"Plaid {path} failed ({exc.code}): "
                f"{detail.get('error_code', '')} {detail.get('error_message', '')}".strip()
            ) from exc
        except urllib.error.URLError as exc:
            raise PlaidError(f"Plaid {path} unreachable: {exc.reason}") from exc


class StubTransport(BaseTransport):
    """Canned Plaid-shaped responses for tests / sandbox-shape checks."""

    def __init__(self, data=None):
        self.data = data or {}
        self.calls = []

    def post(self, base_url, path, payload):
        self.calls.append((path, dict(payload)))
        if path == "/link/token/create":
            return {"link_token": "link-sandbox-stub-token",
                    "expiration": "2099-01-01T00:00:00Z"}
        if path == "/item/public_token/exchange":
            return {"access_token": "access-sandbox-stub-token",
                    "item_id": "stub-item-1"}
        if path == "/sandbox/public_token/create":
            return {"public_token": "public-sandbox-stub-token"}
        if path == "/accounts/get":
            return self.data.get("accounts", {"accounts": []})
        if path == "/transactions/get":
            return self.data.get("transactions",
                                 {"accounts": [], "transactions": [],
                                  "total_transactions": 0})
        if path == "/transactions/sync":
            return self.data.get("sync", {"added": [], "modified": [],
                                          "removed": [], "has_more": False,
                                          "next_cursor": "stub-cursor-1"})
        if path == "/transactions/recurring/get":
            return self.data.get("recurring",
                                 {"inflow_streams": [], "outflow_streams": []})
        if path == "/liabilities/get":
            return self.data.get("liabilities", {"liabilities": {}})
        if path == "/investments/holdings/get":
            return self.data.get("holdings", {"holdings": [], "securities": []})
        raise PlaidError(f"stub has no response for {path}")


@dataclass
class PlaidConnector:
    """Per-user Plaid client. ``user_id`` bound at construction (§36).

    ``client_id`` and ``secret`` are vault surrogates
    (``{{vault:plaid_client_id:xxxx}}``) in agent-visible config; the
    caller resolves them via ``vault.resolve_args`` after an allow
    decision and passes the resolved values here. This class never
    logs them and never returns them.
    """
    user_id: str
    client_id: str
    secret: str
    environment: str = "sandbox"
    transport: BaseTransport | None = None

    def __post_init__(self):
        require_user(self.user_id)
        if self.environment not in ENV_BASE:
            raise ValueError(f"unknown Plaid environment: {self.environment!r}")
        if not self.client_id or not self.secret:
            raise PlaidError("Plaid client_id/secret are required (from the vault)")
        if self.transport is None:
            self.transport = HttpTransport()

    @property
    def base_url(self):
        return ENV_BASE[self.environment]

    def _post(self, path, payload):
        merged = {"client_id": self.client_id, "secret": self.secret, **payload}
        return self.transport.post(self.base_url, path, merged)

    # -- linking ------------------------------------------------------------
    def create_link_token(self, products=None):
        return self._post("/link/token/create", {
            "user": {"client_user_id": self.user_id},
            "client_name": "Selena",
            "products": products or PRODUCTS,
            "country_codes": ["US"],
            "language": "en",
        })

    def create_sandbox_public_token(self, institution_id="ins_109508"):
        """Sandbox only: mint a public token without Plaid Link."""
        if self.environment != "sandbox":
            raise PlaidError("sandbox public tokens exist only in sandbox")
        return self._post("/sandbox/public_token/create",
                          {"institution_id": institution_id,
                           "initial_products": PRODUCTS})

    def exchange_public_token(self, public_token):
        if not public_token:
            raise PlaidError("public_token is required")
        return self._post("/item/public_token/exchange",
                          {"public_token": public_token})

    # -- reads (all scoped to one access_token = one user's Item) ----------
    def accounts(self, access_token):
        return self._post("/accounts/get", {"access_token": access_token})

    def transactions_get(self, access_token, start_date, end_date,
                         account_ids=None):
        payload = {"access_token": access_token,
                   "start_date": start_date, "end_date": end_date}
        if account_ids:
            payload["account_ids"] = account_ids
        return self._post("/transactions/get", payload)

    def transactions_sync(self, access_token, cursor=None, count=100):
        payload = {"access_token": access_token, "count": count}
        if cursor:
            payload["cursor"] = cursor
        return self._post("/transactions/sync", payload)

    def recurring(self, access_token, account_ids=None):
        payload = {"access_token": access_token}
        if account_ids:
            payload["account_ids"] = account_ids
        return self._post("/transactions/recurring/get", payload)

    def liabilities(self, access_token, account_ids=None):
        payload = {"access_token": access_token}
        if account_ids:
            payload["account_ids"] = account_ids
        return self._post("/liabilities/get", payload)

    def holdings(self, access_token, account_ids=None):
        payload = {"access_token": access_token}
        if account_ids:
            payload["account_ids"] = account_ids
        return self._post("/investments/holdings/get", payload)
