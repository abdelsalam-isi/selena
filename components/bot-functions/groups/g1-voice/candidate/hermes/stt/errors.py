"""Errors for the Hermes speech-to-text (STT) engine.

Candidate-only (G1 voice completion, Selena bot functions program).
No live code is touched by this module.
"""


class SttError(Exception):
    """Base class for all STT engine errors."""


class EmptyAudioError(SttError):
    """The supplied audio payload is empty (zero bytes)."""


class AudioTooLargeError(SttError):
    """The supplied audio payload exceeds the configured size cap."""

    def __init__(self, size_bytes: int, max_bytes: int) -> None:
        super().__init__(
            "audio payload is %d bytes, over the %d-byte cap"
            % (size_bytes, max_bytes)
        )
        self.size_bytes = size_bytes
        self.max_bytes = max_bytes


class AudioTooLongError(SttError):
    """The audio duration (when measurable) exceeds the configured cap."""

    def __init__(self, seconds: float, max_seconds: float) -> None:
        super().__init__(
            "audio is %.1fs long, over the %.1fs cap" % (seconds, max_seconds)
        )
        self.seconds = seconds
        self.max_seconds = max_seconds


class UnsupportedAudioError(SttError):
    """The audio container/codec cannot be identified or is not supported."""


class ProviderError(SttError):
    """The configured STT provider failed (network, auth, model, or API error)."""

    def __init__(self, provider: str, message: str) -> None:
        super().__init__("[%s] %s" % (provider, message))
        self.provider = provider
        self.message = message


class ProviderNotConfiguredError(SttError):
    """The requested provider needs a credential/config value that is absent."""

    def __init__(self, provider: str, missing: str) -> None:
        super().__init__(
            "[%s] not configured: missing %s" % (provider, missing)
        )
        self.provider = provider
        self.missing = missing
