"""G3b commerce — shared errors and money value (Hermes side, candidate).

Stdlib only. No live writes, no network here.
"""

from __future__ import annotations


class CommerceError(Exception):
    """Base error; ``code`` is machine-readable, message is user-safe."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class IsolationError(CommerceError):
    """§36: an operation tried to cross a user boundary. Fail closed."""

    def __init__(self, message: str = "Cross-user access denied."):
        super().__init__("isolation_denied", message)


class ApprovalRequired(CommerceError):
    """Money-moving action without a live Sentinel allow / user approval."""

    def __init__(self, message: str = "This step needs your approval before any money moves."):
        super().__init__("approval_required", message)


class IdempotencyReplay(CommerceError):
    """Raised internally only; callers should return the stored result."""

    def __init__(self, key: str):
        super().__init__("idempotent_replay", f"Replay of idempotency key {key}")
        self.key = key


class ProviderError(CommerceError):
    """The upstream provider failed; no money moved (or unknown — see flag)."""

    def __init__(self, provider: str, message: str, *, unknown_outcome: bool = False):
        super().__init__("provider_error", f"{provider}: {message}")
        self.provider = provider
        self.unknown_outcome = unknown_outcome


class ValidationError(CommerceError):
    def __init__(self, message: str):
        super().__init__("validation_error", message)


class NotFoundError(CommerceError):
    def __init__(self, what: str):
        super().__init__("not_found", f"{what} not found.")
