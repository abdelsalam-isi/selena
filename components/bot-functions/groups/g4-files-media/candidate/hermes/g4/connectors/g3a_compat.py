"""G3a-compatibility layer for G4 connectors (D1 fix, 2026-11-11).

CANONICAL INTERFACE DECISION (recorded by the coordinator, not
re-decided here): **G3a's ``INTERFACE.md`` v1 is the designated shared
connector interface** for Hermes. G4's connectors are adapted to it.

Why this module exists instead of an import: G4's candidate is a
self-contained tree that must build and test on its own, and G3a's
tree (``groups/g3a-connectors/candidate/hermes/tools/connectors/``)
is a separate group dir that is concurrently being edited by its own
fix round — G4 may not import across group dirs, and may not touch
them. This module is therefore a faithful local implementation of
the G3a v1 *contract* (same class names, same method signatures,
same error codes, same transport semantics, same guard semantics),
so that the G4 connector code below runs unchanged against it.

INTEGRATION SWAP (mechanical, no behaviour change): when G4 is copied
into the Hermes tree alongside G3a, DELETE this file and change the
imports in ``base.py`` / ``registry.py`` / ``transports.py`` /
``google_drive.py`` / ``google_docs.py`` / ``notion.py`` from
``from .g3a_compat import X`` to ``from hermes.tools.connectors.Y
import X`` (``errors`` -> ``errors``, ``http`` -> ``http``,
``base`` -> ``base``, ``guard`` -> ``guard``). The adapted G4 code
uses only the public G3a surface, so the swap is import-only. The
one deliberate exception is ``get_connector`` in ``registry.py``
(G4-local constructor helper; the agent surface is ``dispatch``)
and ``ConnectorItem`` in ``base.py`` (G4's result shape — see there).

G3a v1 files adapted to (md5s recorded in REPORT.md fix-round §):
- ``INTERFACE.md``, ``base.py``, ``http.py``, ``registry.py``,
  ``errors.py``, ``guard.py`` (guard adapted with G4 actions added —
  see ``ALWAYS_ASK_ACTIONS`` below).

Deliberate deviations from G3a v1, each recorded (not hidden):
1. ``ALWAYS_ASK_ACTIONS`` is G3a's 4 actions PLUS G4's 7 write
   actions (``google_drive.create/delete/upload_bytes``,
   ``google_docs.create/update``, ``notion.create/update``). At
   integration these 7 names merge into the canonical ``guard.py``;
   the guard *semantics* (grant-or-ask-or-deny, fail-closed, 10-min
   default grant TTL, owner-only ``"*"`` wildcard) are G3a's verbatim.
2. ``BaseConnector._request`` here is G3a's verbatim (``json_body``
   only, no raw-body path). Drive ``upload_bytes`` (multipart) needs
   raw bytes, so it calls ``ctx.transport.request`` directly with a
   manual one-refresh-on-401 retry — the same rule, applied at the
   call site. At integration this becomes a ``_request(body=...)``
   extension or stays a transport-level call.
3. ``ConnectorError`` itself lives in ``g4/errors.py`` (the single
   canonical error type for G4) and is re-exported here; G4's named
   ``Refused`` / ``NotConnected`` / ``NotFound`` / ``ProviderError``
   are thin subclasses fixing the code, so existing G4 call sites
   (files/share/tools) keep working while ``except ConnectorError``
   catches everything. See ``errors.py``.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Protocol

from ..errors import ConnectorError

# --- Provider endpoints / scopes (G3a base.py) ---------------------------
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"

SURROGATE_RE = re.compile(r"\{\{vault:[A-Za-z0-9_.-]+:[0-9a-f]{4}\}\}")

INVALID_USER_IDS = frozenset({"", "unknown", "local", "anonymous", "null", "none"})

DEFAULT_TIMEOUT_SECONDS = 15.0
REDACTED_HEADER = "[redacted]"


def validate_user_id(user_id: Any) -> str:
    """Fail-closed user identity check (§36, G3a base.py verbatim)."""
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
    turn. Transport lives IN the context (G3a shape — the old G4 shape
    passed it as a separate constructor argument). ``token_cache`` is
    process-local memory only: short-lived Google access tokens live
    here (and nowhere else); refresh tokens live only in the vault.
    ``guard`` is ``None`` by default — None means writes are denied."""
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


# --- HTTP transport (G3a http.py) -----------------------------------------

@dataclass
class HttpResponse:
    status: int
    headers: dict  # lower-cased header names
    body: bytes = b""

    def json(self) -> dict | list:
        """Parsed body. Providers return objects for single resources and
        arrays for list endpoints — both are allowed."""
        if not self.body:
            return {}
        try:
            return json.loads(self.body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ConnectorError("provider_error", "Provider returned a non-JSON response.")

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")


class HttpTransport(Protocol):
    """request() returns the raw response; it raises ConnectorError only
    for transport-level failure (DNS, connect, timeout)."""

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        ...


def redact_headers(headers: dict | None) -> dict:
    """Copy of headers safe to record/log: Authorization is never kept."""
    out = {}
    for key, value in (headers or {}).items():
        if key.lower() == "authorization":
            out[key] = REDACTED_HEADER
        else:
            out[key] = value
    return out


class UrllibTransport:
    """Real transport (stdlib urllib). 429 / 5xx responses are returned,
    not raised: the connector decides (rate_limited vs provider_error)
    from status + headers."""

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return HttpResponse(status=resp.status,
                                    headers={k.lower(): v for k, v in resp.headers.items()},
                                    body=resp.read())
        except urllib.error.HTTPError as exc:
            return HttpResponse(status=exc.code,
                                headers={k.lower(): v for k, v in exc.headers.items()},
                                body=exc.read())
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ConnectorError("provider_error", f"Network request failed: {type(exc).__name__}.")


@dataclass
class RecordedRequest:
    method: str
    url: str
    headers: dict  # redacted
    body: bytes | None = None


class StubTransport:
    """Test transport (G3a http.py verbatim semantics). Routes are
    (method, url-prefix) -> HttpResponse or a handler callable(method,
    url, headers, body) -> HttpResponse. First registered prefix wins,
    so register specific routes BEFORE general ones (e.g. ``/files/f1/
    export`` before ``/files``). Every request is recorded with
    redacted headers. Unmatched requests get a 404 stub."""

    def __init__(self):
        self.routes: list[tuple[str, str, Any]] = []
        self.recorded: list[RecordedRequest] = []

    def add(self, method: str, url_prefix: str, response: Any) -> None:
        self.routes.append((method.upper(), url_prefix, response))

    def add_json(self, method: str, url_prefix: str, status: int, payload: dict | list,
                 headers: dict | None = None) -> None:
        self.add(method, url_prefix, HttpResponse(
            status=status, headers={k.lower(): v for k, v in (headers or {}).items()},
            body=json.dumps(payload).encode("utf-8")))

    def request(self, method: str, url: str, headers: dict | None = None,
                body: bytes | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> HttpResponse:
        self.recorded.append(RecordedRequest(
            method=method.upper(), url=url, headers=redact_headers(headers), body=body))
        for route_method, prefix, response in self.routes:
            if route_method == method.upper() and url.startswith(prefix):
                if callable(response):
                    return response(method, url, headers or {}, body)
                return response
        return HttpResponse(status=404, headers={}, body=b'{"error": "stub: no route"}')

    def last(self) -> RecordedRequest | None:
        return self.recorded[-1] if self.recorded else None

    def calls_to(self, url_prefix: str) -> list[RecordedRequest]:
        return [r for r in self.recorded if r.url.startswith(url_prefix)]


# --- Google OAuth refresh (G3a base.py) ------------------------------------

def refresh_google_access_token(ctx: ConnectorContext) -> tuple[str, float]:
    """Exchange the vault-stored Google refresh token for a fresh access
    token. Called ONLY at the network boundary after the guard allowed
    the call. Returns (access_token, expires_at_epoch). The app's own
    OAuth client id/secret are vault entries owned by ``selena-app``
    (dotted name ``google.client_id`` / ``google.client_secret``) —
    never per-user entries, never literals in code, never in logs.
    The token endpoint requires application/x-www-form-urlencoded
    (a JSON body is rejected with invalid_request)."""
    vault = ctx.vault
    client_id_s = vault.surrogate_for("selena-app", "google.client_id")
    client_secret_s = vault.surrogate_for("selena-app", "google.client_secret")
    refresh_s = vault.surrogate_for(ctx.user_id, "google.refresh_token")
    if not client_id_s or not client_secret_s or not refresh_s:
        raise ConnectorError("not_connected",
                             "Google account is not connected for this user (missing refresh token).")
    # Resolve FIRST, validate the resolved values, and only then touch
    # the network: a revoked credential resolves to "" and must never
    # be sent to the provider.
    client_id = vault.resolve("selena-app", client_id_s)
    client_secret = vault.resolve("selena-app", client_secret_s)
    refresh_token = vault.resolve(ctx.user_id, refresh_s)
    if not client_id or not client_secret or not refresh_token:
        raise ConnectorError("not_connected",
                             "Google account is not connected for this user (missing refresh token).")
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


# --- Base connector (G3a base.py) ------------------------------------------

class BaseConnector:
    """Common behaviour for every provider client.

    Subclasses define ``service`` (e.g. ``"google_drive"``),
    ``required_vault_names`` (credential names that must exist for
    ``is_connected``), ``_auth_headers`` (resolved, real headers —
    never surrogates), and ``refresh_auth`` (how a 401 is recovered,
    or None to fail with auth_expired). Service-specific methods
    (``search`` / ``list`` / ``get`` / ``get_text`` / ``create`` /
    ``update`` / ``delete`` for notes providers) are defined per
    connector — G3a has no generic ops; these names ARE the
    service-specific methods.
    """

    service: str = "base"
    required_vault_names: tuple[str, ...] = ()

    def __init__(self, ctx: ConnectorContext):
        self.ctx = ctx
        self.user_id = ctx.user_id

    # -- connection state -------------------------------------------------
    def is_connected(self) -> bool:
        # Key-existence is NOT enough — the W23 Vault has no delete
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
            raise ConnectorError("rate_limited",
                                 "Provider rate limit reached; retry after "
                                 f"{resp.headers.get('retry-after')}s.",
                                 status=resp.status, retryable=True)
        if resp.status == 403 and resp.headers.get("x-ratelimit-remaining") == "0":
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
    """Gmail + Calendar + Drive + Docs share Google OAuth: access token
    from the vault refresh flow, cached in ``ctx.token_cache`` only,
    refreshed on 401. One cache per context — no per-connector caches,
    no repeated refreshes (D10g)."""

    required_vault_names = ("google.refresh_token",)

    def _auth_headers(self) -> dict:
        return {"Authorization": f"Bearer {_google_access_token(self.ctx)}"}

    def refresh_auth(self) -> None:
        # Force a refresh even if the cache has not expired yet.
        self.ctx.token_cache.pop((self.user_id, "google"), None)
        refresh_google_access_token(self.ctx)


# --- Write guard (G3a guard.py + G4 write actions) -------------------------
# Write actions that are never auto-allowed, whatever the policy says.
# G3a's four PLUS G4's seven (deviation #1 in the module docstring —
# merge these seven names into canonical guard.py at integration).
ALWAYS_ASK_ACTIONS = frozenset({
    "gmail.send",
    "calendar.create_event",
    "calendar.delete_event",
    "github.create_issue",
    "google_drive.create",
    "google_drive.delete",
    "google_drive.upload_bytes",
    "google_docs.create",
    "google_docs.update",
    "notion.create",
    "notion.update",
})

# Default lifetime for a grant minted without an explicit expiry.
DEFAULT_GRANT_TTL_SECONDS = 600.0


class Decision(str, Enum):
    ALLOW = "allow"
    DENY = "deny"
    ASK = "ask"


@dataclass
class GateResult:
    decision: Decision
    reason: str = ""
    approval_id: str | None = None


@dataclass
class Grant:
    """A scoped approval: one user, one connector, one action, one
    destination, expiring. ``scope`` is "once" | "session" | "task".
    ``expires_at`` defaults to 10 minutes from creation: a grant
    with no expiry is never minted. ``destination="*"`` is an explicit
    owner wildcard and is only honoured when ``owner_wildcard`` is True."""
    user_id: str
    connector: str
    action: str
    destination: str  # exact value, or "*" for an explicit owner wildcard
    scope: str = "once"
    expires_at: float = 0.0
    grant_id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    owner_wildcard: bool = False

    def __post_init__(self):
        if not self.expires_at:
            self.expires_at = time.time() + DEFAULT_GRANT_TTL_SECONDS

    def covers(self, user_id: str, connector: str, action: str, destination: str,
               now: float | None = None) -> bool:
        now = time.time() if now is None else now
        if self.expires_at and now > self.expires_at:
            return False
        if self.user_id != user_id or self.connector != connector or self.action != action:
            return False
        if self.destination == "*":
            return self.owner_wildcard
        return self.destination == destination


class GrantStore:
    """In-memory grant store (candidate). Deploy note: grants live in the
    user's workspace approvals dir under Sentinel, not in agent memory."""

    def __init__(self):
        self._grants: list[Grant] = []

    def add(self, grant: Grant) -> Grant:
        if grant.destination == "*" and not grant.owner_wildcard:
            raise ValueError("A wildcard grant must be flagged owner_wildcard=True.")
        self._grants.append(grant)
        return grant

    def grant_once(self, user_id: str, connector: str, action: str, destination: str,
                   ttl_seconds: float = 600.0, allow_wildcard: bool = False) -> Grant:
        if destination == "*" and not allow_wildcard:
            raise ValueError("Wildcard grants need allow_wildcard=True (owner grants only).")
        return self.add(Grant(user_id=user_id, connector=connector, action=action,
                              destination=destination, scope="once",
                              expires_at=time.time() + ttl_seconds,
                              owner_wildcard=(destination == "*")))

    def find(self, user_id: str, connector: str, action: str, destination: str) -> Grant | None:
        now = time.time()
        self._grants = [g for g in self._grants if not g.expires_at or g.expires_at > now]
        for grant in self._grants:
            if grant.covers(user_id, connector, action, destination, now):
                return grant
        return None

    def consume(self, grant: Grant) -> None:
        """``once`` grants are single-use."""
        if grant.scope == "once":
            self._grants = [g for g in self._grants if g.grant_id != grant.grant_id]


class AskHandler(Protocol):
    """Out-of-chat approval channel: given a pending approval, returns the
    approval_id the client must answer. Returning None means the channel
    is unavailable -> deny."""

    def request_approval(self, *, user_id: str, connector: str, action: str,
                         destination: str, purpose: str) -> str | None: ...


class DefaultGuard:
    """Connector-local guard. ``ask_handler=None`` (default) means ASK
    degrades to DENY with an approval_id minted anyway, so the caller can
    still surface the pending approval to the user. NOTE (G3a gap G-8,
    inherited): no code path turns an answered ``approval_id`` into a
    ``GrantStore`` grant — that redemption loop is gateway/Selena work.
    Until it exists, writes are deny-only unless a grant was minted in
    code (tests / deploy wiring)."""

    def __init__(self, store: GrantStore | None = None, ask_handler: AskHandler | None = None):
        self.store = store or GrantStore()
        self.ask_handler = ask_handler

    def decide(self, user_id: str, connector: str, action: str,
               destination: str, purpose: str = "") -> GateResult:
        try:
            if action not in ALWAYS_ASK_ACTIONS:
                return GateResult(Decision.ALLOW, "not a sensitive action")
            grant = self.store.find(user_id, connector, action, destination)
            if grant is not None:
                self.store.consume(grant)
                return GateResult(Decision.ALLOW, f"grant {grant.grant_id} ({grant.scope})")
            approval_id = None
            if self.ask_handler is not None:
                approval_id = self.ask_handler.request_approval(
                    user_id=user_id, connector=connector, action=action,
                    destination=destination, purpose=purpose)
                if approval_id:
                    return GateResult(Decision.ASK, "awaiting user approval", approval_id)
            approval_id = approval_id or f"appr_{uuid.uuid4().hex[:12]}"
            return GateResult(Decision.ASK, "user approval required", approval_id)
        except Exception as exc:  # fail-closed: guard failure == deny
            return GateResult(Decision.DENY, f"guard error: {type(exc).__name__}")
