"""Shared connector interface for G5b (Hermes side, candidate).

Every provider connector in this group subclasses :class:`BaseConnector`
and honours the same contract:

* ``user_id`` is mandatory on construction and on every call — §36
  isolation. A missing or mismatched user fails closed
  (:class:`IsolationViolation`), never silently.
* Credentials are Sentinel vault surrogates (``{{vault:NAME:xxxx}}``).
  Agent code never sees plaintext. The real secret is resolved only in
  :meth:`BaseConnector._resolve_credential` — called at the network
  boundary, after an allow decision — exactly as in W23 ``vault.py``.
* ``transport`` is injectable. Tests use :class:`StubTransport` (records
  calls, returns canned provider-shaped responses). Providers that offer
  a sandbox/test mode get a :class:`SandboxTransport` (still HTTP, but
  flagged so no production side effect can happen). Real calls go through
  :class:`UrllibTransport`. No test ever touches the network.
* :meth:`BaseConnector.requires_live` names the gap that unblocks live
  proof for that provider (pairing / account / credential / owner
  decision). Live proof is NEVER faked: a stub result is labelled
  ``provenance: "stub"`` in every response envelope.

G3a builds a connector framework in parallel; this base is deliberately
self-contained so G5b does not block on it. Re-basing these connectors
onto G3a's framework is NOT mechanical — the reviewer proved the two
interfaces divergent (different constructors, transport signatures,
error models, no registry in G5b, no propose/park/execute in G3a's
guard). The adaptation plan is recorded in REPORT.md (fix-round
section); convergence is sequenced after the G3a delta review passes.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

from sentinel.vault import Vault  # de-linked copy of the W23 vault module
from sentinel.vault import SURROGATE_RE


# User ids that can never be a real, resolvable user. Mirrors G3a's
# validate_user_id (INTERFACE.md v1): a placeholder identity fails
# closed instead of silently scoping data to a shared bucket (m9).
PLACEHOLDER_USER_IDS = frozenset({
    "unknown", "local", "anonymous", "null",
})


def validate_user_id(user_id: str) -> None:
    """Fail closed on any user id that is not a real, resolvable user:
    empty / non-string / placeholder / over 128 chars."""
    if not user_id or not isinstance(user_id, str):
        raise IsolationViolation("user_id is required (fail closed)")
    if user_id in PLACEHOLDER_USER_IDS or len(user_id) > 128:
        raise IsolationViolation(
            "user_id %r is not a resolvable user identity (fail closed)"
            % user_id)


class ConnectorError(Exception):
    """Provider call failed (transport, provider error, or bad input)."""


class IsolationViolation(Exception):
    """A call tried to cross user boundaries. Fail closed, audit-logged."""


class CredentialMissing(Exception):
    """No vault credential is stored for this user + connector."""


class NotConnected(Exception):
    """User has not paired/connected this provider yet."""


@dataclass
class Response:
    """Uniform envelope every connector method returns.

    ``provenance`` is ``"stub"`` for StubTransport, ``"sandbox"`` for a
    provider test mode, ``"live"`` only for a real provider response.
    Nothing in this candidate can ever return ``"live"`` without a real
    credential + real transport — tests assert that.
    """
    ok: bool
    data: Any = None
    error: Optional[str] = None
    provenance: str = "stub"
    provider_status: Optional[int] = None

    def to_dict(self) -> dict:
        return {"ok": self.ok, "data": self.data, "error": self.error,
                "provenance": self.provenance,
                "provider_status": self.provider_status}


class Transport:
    """Minimal HTTP-ish interface. ``request(method, url, headers, body)``
    returns ``(status, parsed_json_or_text)``."""

    def request(self, method: str, url: str, headers: Optional[dict] = None,
                body: Optional[dict] = None):
        raise NotImplementedError


class StubTransport(Transport):
    """Test double. Records every call; returns canned responses keyed by
    (method, url-prefix). Anything unregistered returns 404 so a test
    cannot silently pass on an unmodelled endpoint."""

    def __init__(self, canned: Optional[dict] = None):
        # canned: {(method, url_prefix): (status, payload)}
        self.canned = canned or {}
        self.calls: list[dict] = []

    def register(self, method: str, url_prefix: str, status: int, payload):
        self.canned[(method.upper(), url_prefix)] = (status, payload)

    def request(self, method, url, headers=None, body=None):
        self.calls.append({"method": method, "url": url,
                           "headers": dict(headers or {}),
                           "body": body, "at": time.time()})
        # Longest matching prefix wins: "/me/accounts" must beat "/me".
        matches = [(prefix, v) for (m, prefix), v in self.canned.items()
                   if m == method.upper() and url.startswith(prefix)]
        if matches:
            prefix, (status, payload) = max(matches, key=lambda kv: len(kv[0]))
            return status, payload
        return 404, {"error": "stub: no canned response for %s %s" % (method, url)}


class SandboxTransport(Transport):
    """Wraps a real HTTP transport but refuses any URL not on the
    provider's documented sandbox/test host list. A provider without a
    sandbox simply has an empty allow-list — every call fails closed
    instead of silently hitting production."""

    def __init__(self, inner: Transport, allowed_hosts: list[str]):
        self.inner = inner
        self.allowed_hosts = allowed_hosts

    def request(self, method, url, headers=None, body=None):
        from urllib.parse import urlparse
        host = urlparse(url).netloc
        if host not in self.allowed_hosts:
            raise ConnectorError(
                "sandbox transport refuses non-sandbox host: %s" % host)
        return self.inner.request(method, url, headers=headers, body=body)


class UrllibTransport(Transport):
    """Real HTTPS transport. Used only by live wiring, never by tests."""

    def __init__(self, timeout: float = 15.0):
        self.timeout = timeout

    def request(self, method, url, headers=None, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method.upper())
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        if body is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode()
                try:
                    return resp.status, json.loads(raw)
                except json.JSONDecodeError:
                    return resp.status, {"raw": raw}
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read().decode())
            except Exception:
                return e.code, {"error": "http %s" % e.code}
        except Exception as e:  # network failure — fail closed
            raise ConnectorError("transport failure: %s" % e)


@dataclass
class BaseConnector:
    """Base for every G5b provider connector.

    ``credential_name`` is the vault entry holding this user's credential
    for the provider (e.g. ``"home_assistant"``). The connector only ever
    holds the surrogate; :meth:`_resolve_credential` swaps it at the
    boundary.
    """
    user_id: str
    vault: Vault = field(repr=False)  # repr hidden: the vault holds secrets
    transport: Transport
    credential_name: str
    provider: str = "base"
    sandbox: bool = False

    def __post_init__(self):
        validate_user_id(self.user_id)

    # -- §36 helpers -------------------------------------------------
    def _check_user(self, user_id: str) -> None:
        validate_user_id(user_id)
        if user_id != self.user_id:
            raise IsolationViolation(
                "connector bound to user %r cannot serve user %r"
                % (self.user_id, user_id))

    # -- credentials --------------------------------------------------
    def is_connected(self) -> bool:
        """True when a usable credential is stored for this user.

        A revoked/empty credential counts as NOT connected (m4): the
        W23 vault has no delete, so unpairing overwrites the entry with
        the "__REVOKED__" marker — ``has()`` alone would still answer
        True for it, so the value itself is checked here."""
        try:
            real = self._resolve_credential()
        except CredentialMissing:
            return False
        return bool(real) and real != "__REVOKED__"

    def _surrogate(self) -> str:
        s = self.vault.surrogate_for(self.user_id, self.credential_name)
        if s is None:
            raise CredentialMissing(
                "no %s credential stored for user %r; connect the account "
                "first" % (self.provider, self.user_id))
        return s

    def _resolve_credential(self) -> str:
        """Swap surrogate -> real secret. Call ONLY at the network
        boundary, after an allow decision. Never log the result.

        An empty or "__REVOKED__" value is treated as missing (m4):
        the revoked marker left by unpairing must never authenticate
        a call."""
        real = self.vault.resolve(self.user_id, self._surrogate())
        if real is None or real == "" or real == "__REVOKED__":
            raise CredentialMissing(
                "credential %r unresolvable for user %r"
                % (self.credential_name, self.user_id))
        return real

    def _auth_headers(self, scheme: str = "Bearer") -> dict:
        # The resolved secret lives only in this local dict, passed
        # straight to the transport. It is never stored on self.
        return {"Authorization": "%s %s" % (scheme, self._resolve_credential())}

    # -- call plumbing ------------------------------------------------
    def _call(self, method: str, url: str, headers: Optional[dict] = None,
              body: Optional[dict] = None) -> Response:
        provenance = ("sandbox" if self.sandbox else
                      "stub" if isinstance(self.transport, StubTransport)
                      else "live")
        # Fail closed on an unresolved surrogate in the URL or body
        # (m8, as in G3a's _request): a "{{vault:…}}" that reaches here
        # was never resolved at the boundary — refuse it instead of
        # sending it to the provider as literal text. Headers are NOT
        # scanned: _auth_headers deliberately carries the resolved
        # secret there, and only there.
        if self._unresolved_surrogate(url, body):
            return Response(
                ok=False,
                error="refused: unresolved credential surrogate in the "
                      "request URL or body — resolve it at the boundary "
                      "first, never send it as literal text",
                provenance=provenance)
        try:
            status, payload = self.transport.request(
                method, url, headers=headers, body=body)
        except ConnectorError as e:
            return Response(ok=False, error=str(e), provenance=provenance)
        if 200 <= status < 300:
            return Response(ok=True, data=payload, provenance=provenance,
                            provider_status=status)
        if status == 401:
            # No token-refresh flow is built (gap #2 — static /
            # long-lived tokens only), so a 401 cannot be retried
            # here: surface it as an expired/revoked credential that
            # needs a re-connect, not a generic provider error (m9).
            return Response(
                ok=False, data=payload,
                error="provider returned 401: credential expired or "
                      "revoked — re-connect required (no token-refresh "
                      "flow built; see gap #2)",
                provenance=provenance, provider_status=401)
        return Response(ok=False, data=payload,
                        error=self._provider_error(payload, status),
                        provenance=provenance, provider_status=status)

    @staticmethod
    def _unresolved_surrogate(url: str, body) -> bool:
        """True when a {{vault:…}} stand-in appears in the URL or in the
        JSON-serialised body — i.e. a credential reference that was
        never swapped for the real value at the boundary."""
        if url and SURROGATE_RE.search(url):
            return True
        if body is None:
            return False
        try:
            text = json.dumps(body, sort_keys=True, ensure_ascii=False,
                              default=str)
        except Exception:
            text = repr(body)
        return SURROGATE_RE.search(text) is not None

    @staticmethod
    def _provider_error(payload, status: int) -> str:
        if isinstance(payload, dict):
            for key in ("error", "message", "error_description"):
                v = payload.get(key)
                if isinstance(v, str):
                    return v
                if isinstance(v, dict) and isinstance(v.get("message"), str):
                    return v["message"]
        return "provider HTTP %s" % status

    # -- introspection (documented API surface) -----------------------
    def api_surface(self) -> dict:
        """Documented methods, for the front agent's catalog + tests."""
        raise NotImplementedError

    def requires_live(self) -> dict:
        """Named gap: what unblocks live proof for this provider."""
        raise NotImplementedError

    @staticmethod
    def new_id(prefix: str) -> str:
        return prefix + "_" + uuid.uuid4().hex[:16]
