"""Shared error types for G4 — adapted to the canonical G3a interface (D1).

The canonical error type is ``ConnectorError`` (G3a v1 ``errors.py``):
one exception class with 7 stable codes (``not_connected`` / ``denied`` /
``invalid_args`` / ``provider_error`` / ``rate_limited`` / ``auth_expired`` /
``not_found``) so the front agent and the Selena UI can branch on the code
without parsing message text. Messages never contain credentials, tokens,
or surrogates.

``Refused`` / ``NotConnected`` / ``NotFound`` / ``ProviderError`` are thin
subclasses that fix the code, kept so the existing G4 call sites in
``files/`` / ``share.py`` / ``tools.py`` (which raise and catch these names)
work unchanged — and so ``pytest.raises(Refused)`` still reads as the §36
refusal shape. Every one of them IS a ``ConnectorError``: ``dispatch``
catches ``ConnectorError`` and renders ``exc.as_dict()`` as JSON, and
``except ConnectorError`` catches all of them. New connector code should
raise ``ConnectorError("<code>", ...)`` directly (see
``connectors/g3a_compat.py``); the named subclasses are compatibility
aliases, not a second error model.

``G4Error`` is kept as an alias of ``ConnectorError`` for import
compatibility (``hermes.g4.__init__`` re-exports it).
"""

from __future__ import annotations


class ConnectorError(Exception):
    """A connector failure. ``code`` is one of the CODES below."""

    CODES = frozenset({
        "not_connected",   # no connection for this user+service; connect first
        "denied",          # §36 / guard / approval refusal (fail-closed)
        "invalid_args",    # caller-side validation failed
        "provider_error",  # provider returned 4xx/5xx or transport failed
        "rate_limited",    # provider 429 / quota exhausted; retryable
        "auth_expired",    # credential rejected and refresh failed/revoked
        "not_found",       # provider says the resource does not exist
    })

    def __init__(self, code: str, message: str, *, status: int | None = None,
                 retryable: bool = False, approval_id: str | None = None):
        if code not in self.CODES:
            raise ValueError(f"Unknown connector error code '{code}'.")
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.retryable = retryable
        self.approval_id = approval_id

    def as_dict(self) -> dict:
        out = {"code": self.code, "message": self.message}
        if self.status is not None:
            out["status"] = self.status
        if self.retryable:
            out["retryable"] = True
        if self.approval_id:
            out["approval_id"] = self.approval_id
        return out


# Backwards-compatible alias: the old G4 base error is the canonical one.
G4Error = ConnectorError


class Refused(ConnectorError):
    """The call is outside the requesting user's scope. Fail closed.
    Canonical code: ``denied``. Refusals are rendered as not-found to
    callers that must not become existence oracles (see docs/DESIGN.md)."""

    def __init__(self, message: str, *, status: int | None = None,
                 approval_id: str | None = None):
        super().__init__("denied", message, status=status, approval_id=approval_id)


class NotConnected(ConnectorError):
    """No per-user credential / connection exists for this provider.
    Canonical code: ``not_connected``."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__("not_connected", message, status=status)


class NotFound(ConnectorError):
    """The named object does not exist *for this user* (or access is
    refused and rendered as not-found). Canonical code: ``not_found``."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__("not_found", message, status=status)


class ProviderError(ConnectorError):
    """The upstream provider failed (network, 4xx/5xx, malformed
    response). The provider's raw body is never attached — it may
    contain secrets; attach only status + a redacted summary.
    Canonical code: ``provider_error``."""

    def __init__(self, message: str, *, status: int | None = None,
                 retryable: bool = False):
        super().__init__("provider_error", message, status=status, retryable=retryable)


class RateLimited(ConnectorError):
    """Provider 429 / quota exhausted; retryable. Canonical code:
    ``rate_limited``."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__("rate_limited", message, status=status, retryable=True)


class AuthExpired(ConnectorError):
    """Credential rejected and refresh failed/revoked. Canonical code:
    ``auth_expired``."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__("auth_expired", message, status=status)
