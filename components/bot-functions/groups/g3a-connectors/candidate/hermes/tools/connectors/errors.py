"""Connector errors (Hermes side, candidate, G3a).

Every failure a connector can produce is a ConnectorError with a stable
``code`` so the front agent (and the Selena UI) can branch on it without
parsing message text. Messages never contain credentials, tokens, or
surrogates — see base.py ``_safe_text``.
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
