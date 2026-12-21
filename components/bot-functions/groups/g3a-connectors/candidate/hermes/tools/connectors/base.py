"""Shared connector interface (Hermes side, candidate, G3a).

THIS is the interface other groups build against — do not invent a second
framework. Booking/commerce (G3b), notes (G4), social/music, messaging and
every later connector implement ``BaseConnector`` below and register in
``registry.py``.

Contract:
- One connector instance is bound to ONE user (``ConnectorContext.user_id``).
  It never reads another user's credentials, connection records, or data.
  A missing, empty, or placeholder user id (``unknown`` / ``local`` /
  ``anonymous``) fails closed with ``denied`` before any provider call.
- Credentials live in the Sentinel vault (W23 ``sentinel/vault.py``):
  agent code sees only ``{{vault:NAME:xxxx}}`` surrogates; the real value is
  resolved here, at the network boundary, after the guard allowed the call.
  This module never imports the vault implementation — it duck-types it
  (``resolve(user_id, surrogate)`` / ``surrogate_for`` / ``has`` /
  ``redact``) so the deploy-time Sentinel service can be substituted
  without touching a connector.
- Reads are allowed when connected. WRITES go through the guard
  (``guard.py``): no guard, or no grant, means the write is denied
  (``denied`` + ``approval_id`` when the gate says ASK). Never auto-allow
  a send/create/delete.
- Results are plain JSON-safe dicts. Anything that could carry a secret
  is passed through ``vault.redact`` before it is returned or logged.
- Provider clients speak raw REST through ``http.HttpTransport`` so tests
  prove our logic against ``StubTransport`` with zero credentials.

OAuth token endpoints (Google) and scope policy live here because both
the connect flow (oauth.py) and the per-call refresh path need them.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import time
import urllib.parse
from dataclasses import dataclass, field
from typing import Any, Protocol

from .errors import ConnectorError
from .http import DEFAULT_TIMEOUT_SECONDS, HttpResponse, HttpTransport

# --- Provider endpoints (verified against provider docs, 2026-11-11;
# Google token endpoint corrected 2026-11-11 fix round: Google requires
# application/x-www-form-urlencoded bodies, NOT JSON — see D1/C1) --------
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GITHUB_AUTH_URL = "https://github.com/login/oauth/authorize"
GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token"

# Least-privilege scopes (research 2026-11-11, see INTERFACE.md §2):
# gmail.send is Sensitive (not Restricted) — send without a security
# assessment; readonly/modify are Restricted. Calendar: freebusy +
# events.owned, never the broad `calendar` scope.
GMAIL_SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
]
CALENDAR_SCOPES = [
    "https://www.googleapis.com/auth/calendar.freebusy",
    "https://www.googleapis.com/auth/calendar.events.owned",
]
GITHUB_SCOPES = ["repo", "read:user"]  # OAuth App scopes; fine-grained PAT equivalent: contents+issues read, issues write

SURROGATE_RE = re.compile(r"\{\{vault:[A-Za-z0-9_.-]+:[0-9a-f]{4}\}\}")

INVALID_USER_IDS = frozenset({"", "unknown", "local", "anonymous", "null", "none"})


def validate_user_id(user_id: Any) -> str:
    """Fail-closed user identity check (§36). Returns the cleaned id or
    raises ``denied`` — a connector call without a resolvable user never
    reaches a provider."""
    if not isinstance(user_id, str):
        raise ConnectorError("denied", "Connector call without a user identity is denied.")
    cleaned = user_id.strip()
    if cleaned.lower() in INVALID_USER_IDS or len(cleaned) > 128:
        raise ConnectorError("denied", "Connector call without a resolvable user identity is denied.")
    return cleaned


class VaultLike(Protocol):
    def store(self, user_id: str, name: str, real_value: str) -> str: ...
    def surrogate_for(self, user_id: str, name: str) -> str | None: ...
    def resolve(self, user_id: str, surrogate: str) -> str | None: ...
    def resolve_args(self, user_id: str, args: dict) -> dict: ...
    def redact(self, text: str) -> str: ...
    def has(self, user_id: str, name: str) -> bool: ...


@dataclass
class ConnectorContext:
    """Everything a connector call needs. One context = one user, one
    turn. ``token_cache`` is process-local memory only: short-lived Google
    access tokens live here (and nowhere else); refresh tokens live only
    in the vault."""
    user_id: str
    vault: Any  # VaultLike (duck-typed; the W23 Vault or the deploy service)
    transport: HttpTransport
    guard: Any = None  # guard.DefaultGuard or None (None = writes denied)
    token_cache: dict = field(default_factory=dict)  # (user, service) -> (token, expires_at)

    def __post_init__(self):
        self.user_id = validate_user_id(self.user_id)


def _safe_text(vault: Any, text: str) -> str:
    """Redact a string before it leaves the connector (errors, logs)."""
    if vault is not None and hasattr(vault, "redact"):
        try:
            return vault.redact(text)
        except Exception:
            pass
    return SURROGATE_RE.sub("[redacted: credential reference]", text)


def refresh_google_access_token(ctx: ConnectorContext) -> tuple[str, float]:
    """Exchange the vault-stored Google refresh token for a fresh access
    token. Called ONLY at the network boundary after the guard allowed the
    call. Returns (access_token, expires_at_epoch). The app's own OAuth
    client id/secret are vault entries owned by ``selena-app`` — never
    literals in code, never in logs."""
    vault = ctx.vault
    client_id_s = vault.surrogate_for("selena-app", "google.client_id")
    client_secret_s = vault.surrogate_for("selena-app", "google.client_secret")
    refresh_s = vault.surrogate_for(ctx.user_id, "google.refresh_token")
    if not client_id_s or not client_secret_s or not refresh_s:
        raise ConnectorError("not_connected",
                             "Google account is not connected for this user (missing refresh token).")
    # Resolve FIRST, validate the resolved values, and only then touch
    # the network (C2): a revoked credential resolves to "" and must
    # never be sent to the provider.
    client_id = vault.resolve("selena-app", client_id_s)
    client_secret = vault.resolve("selena-app", client_secret_s)
    refresh_token = vault.resolve(ctx.user_id, refresh_s)
    if not client_id or not client_secret or not refresh_token:
        raise ConnectorError("not_connected",
                             "Google account is not connected for this user (missing refresh token).")
    # Google's token endpoint requires application/x-www-form-urlencoded
    # (C1/D1) — a JSON body is rejected with invalid_request /
    # unsupported_grant_type.
    body = urllib.parse.urlencode({
        "client_id": client_id,
        "client_secret": client_secret,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    }).encode("utf-8")
    if SURROGATE_RE.search(body.decode("utf-8", errors="replace")):
        raise ConnectorError("denied", "Credential could not be resolved; refusing to call the provider.")
    resp = ctx.transport.request("POST", GOOGLE_TOKEN_URL,
                                 headers={"Content-Type": "application/x-www-form-urlencoded"},
                                 body=body, timeout=DEFAULT_TIMEOUT_SECONDS)
    if resp.status != 200:
        raise ConnectorError("auth_expired",
                             "Google credential was rejected and refresh failed; reconnect the account.",
                             status=resp.status)
    data = resp.json()
    token = data.get("access_token")
    if not token:
        raise ConnectorError("auth_expired", "Google refresh returned no access token; reconnect the account.")
    expires_at = time.time() + int(data.get("expires_in", 3600)) - 60  # 60 s clock skew
    ctx.token_cache[(ctx.user_id, "google")] = (token, expires_at)
    return token, expires_at


def _google_access_token(ctx: ConnectorContext) -> str:
    cached = ctx.token_cache.get((ctx.user_id, "google"))
    if cached and cached[1] > time.time():
        return cached[0]
    token, _ = refresh_google_access_token(ctx)
    return token


class BaseConnector:
    """Common behaviour for every provider client.

    Subclasses define ``service`` (e.g. ``"gmail"``), ``required_vault_names``
    (credential names that must exist for ``is_connected``), ``_auth_headers``
    (resolved, real headers — never surrogates), and ``refresh_auth`` (how a
    401 is recovered, or None to fail with auth_expired).
    """

    service: str = "base"
    required_vault_names: tuple[str, ...] = ()

    def __init__(self, ctx: ConnectorContext):
        self.ctx = ctx
        self.user_id = ctx.user_id

    # -- connection state -------------------------------------------------
    def is_connected(self) -> bool:
        # C2: key-existence is NOT enough — the W23 Vault has no delete
        # API, so revoke() overwrites entries with "" and the key still
        # exists. A credential only counts as present if it resolves to
        # a non-empty value; otherwise the user is disconnected.
        for name in self.required_vault_names:
            surrogate = self.ctx.vault.surrogate_for(self.user_id, name)
            if not surrogate:
                return False
            try:
                value = self.ctx.vault.resolve(self.user_id, surrogate)
            except Exception:
                return False
            if not value:
                return False
        return True

    def require_connected(self) -> None:
        if not self.is_connected():
            raise ConnectorError(
                "not_connected",
                f"No {self.service} account is connected for this user. "
                "Connect it first (connectors.list / connect flow).")

    # -- HTTP -------------------------------------------------------------
    def _auth_headers(self) -> dict:
        return {}

    def refresh_auth(self) -> None:
        """Recover from a 401. Default: cannot — credential is dead."""
        raise ConnectorError("auth_expired",
                             f"{self.service} credential was rejected; reconnect the account.")

    def _request(self, method: str, url: str, *, json_body: dict | None = None,
                 headers: dict | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        self.require_connected()
        body = json.dumps(json_body).encode("utf-8") if json_body is not None else None
        if body and SURROGATE_RE.search(body.decode("utf-8", errors="replace")):
            # Fail-closed: a surrogate must only ever appear in the
            # Authorization header after resolution, never in a payload/URL.
            raise ConnectorError("denied", "Refusing to send an unresolved credential reference.")
        if SURROGATE_RE.search(url):
            # m8: the same refusal for a surrogate smuggled into the URL
            # (previously only the body was checked).
            raise ConnectorError("denied", "Refusing to send an unresolved credential reference.")
        merged = dict(headers or {})
        if body is not None:
            merged.setdefault("Content-Type", "application/json")
        merged.update(self._auth_headers())
        resp = self.ctx.transport.request(method, url, headers=merged, body=body, timeout=timeout)
        if resp.status == 401:
            # One refresh + one retry, then fail. A second 401 is a dead
            # credential, not a retry loop.
            self.refresh_auth()
            merged.update(self._auth_headers())
            resp = self.ctx.transport.request(method, url, headers=merged, body=body, timeout=timeout)
            if resp.status == 401:
                raise ConnectorError("auth_expired",
                                     f"{self.service} credential was rejected; reconnect the account.",
                                     status=401)
        return resp

    def _check(self, resp: HttpResponse, *, ok_statuses: tuple[int, ...] = (200, 201)):
        if resp.status in ok_statuses:
            return resp.json()
        if resp.status == 404:
            raise ConnectorError("not_found", "The requested resource does not exist.", status=404)
        if resp.status in (403, 429) and resp.headers.get("retry-after"):
            # m10: GitHub secondary rate limits arrive as 403 (or 429)
            # with a Retry-After header while X-RateLimit-Remaining is
            # NOT 0 — previously these fell through to provider_error.
            raise ConnectorError("rate_limited",
                                 "Provider rate limit reached; retry after "
                                 f"{resp.headers.get('retry-after')}s.",
                                 status=resp.status, retryable=True)
        if resp.status == 403 and resp.headers.get("x-ratelimit-remaining") == "0":
            # GitHub reports rate limits as 403 (not 429) when the quota
            # is exhausted; the reset epoch is in the headers.
            raise ConnectorError("rate_limited",
                                 "Provider rate limit reached; reset at "
                                 f"{resp.headers.get('x-ratelimit-reset', 'unknown')}.",
                                 status=403, retryable=True)
        if resp.status == 429:
            retry_after = resp.headers.get("retry-after")
            msg = "Provider rate limit reached; try again later."
            if retry_after:
                msg += f" Retry after {retry_after}s."
            raise ConnectorError("rate_limited", msg, status=429, retryable=True)
        detail = ""
        try:
            parsed = resp.json()
            if isinstance(parsed, dict):
                err = parsed.get("error", "")
                detail = err.get("message", "") if isinstance(err, dict) else str(err)
        except ConnectorError:
            detail = ""
        safe = _safe_text(self.ctx.vault, str(detail)[:300])
        raise ConnectorError("provider_error",
                             f"Provider request failed ({resp.status})." + (f" {safe}" if safe else ""),
                             status=resp.status)

    # -- guard ------------------------------------------------------------
    def _require_write_allowed(self, action: str, destination: str, purpose: str = "") -> None:
        """Writes need an explicit guard decision. No guard configured, or
        a deny/ask without a grant, fails closed. ASK surfaces the
        approval_id so the Selena client can render an approval card."""
        guard = self.ctx.guard
        if guard is None:
            raise ConnectorError("denied",
                                 f"Write '{action}' needs an approval, and no approval channel is configured.")
        result = guard.decide(self.user_id, self.service, action, destination, purpose)
        if result.decision == "allow":
            return
        if result.decision == "ask":
            raise ConnectorError("denied",
                                 f"Write '{action}' needs your approval before it can run.",
                                 approval_id=result.approval_id)
        raise ConnectorError("denied", f"Write '{action}' was denied: {result.reason}.")

    # -- helpers ----------------------------------------------------------
    @staticmethod
    def _clamp_limit(value: Any, default: int = 10, maximum: int = 100) -> int:
        try:
            n = int(value)
        except (TypeError, ValueError):
            return default
        return max(1, min(maximum, n))

    @staticmethod
    def _b64url_decode(data: str) -> bytes:
        return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


class GoogleApiConnector(BaseConnector):
    """Gmail + Calendar share Google OAuth: access token from the vault
    refresh flow, cached in memory only, refreshed on 401."""

    required_vault_names = ("google.refresh_token",)

    def _auth_headers(self) -> dict:
        return {"Authorization": f"Bearer {_google_access_token(self.ctx)}"}

    def refresh_auth(self) -> None:
        # Force a refresh even if the cache has not expired yet.
        self.ctx.token_cache.pop((self.user_id, "google"), None)
        refresh_google_access_token(self.ctx)


class GitHubApiConnector(BaseConnector):
    """GitHub: one vault token per user (OAuth App token or fine-grained
    PAT). No refresh flow — a 401 means the token is dead/revoked."""

    required_vault_names = ("github.token",)

    def _auth_headers(self) -> dict:
        surrogate = self.ctx.vault.surrogate_for(self.user_id, "github.token")
        token = self.ctx.vault.resolve(self.user_id, surrogate) if surrogate else None
        if not token:
            raise ConnectorError("not_connected", "GitHub account is not connected for this user.")
        return {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Selena-Connectors/1.0",
        }
