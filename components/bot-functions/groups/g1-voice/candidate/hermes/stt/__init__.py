"""Hermes speech-to-text (STT) engine — candidate-only (G1 voice completion).

End-to-end speech-to-text for Selena: voice turns (mic input -> chat
turn) and file transcription (upload -> transcript), on one engine.
See ``transcribe.py`` for the provider rationale and ``REPORT.md`` in
the group dir for evidence, tests and named gaps.
"""

from .errors import (
    AudioTooLargeError,
    AudioTooLongError,
    EmptyAudioError,
    ProviderError,
    ProviderNotConfiguredError,
    SttError,
    UnsupportedAudioError,
)
from .file_transcribe import handle_transcribe_upload, transcript_path_for
from .transcribe import (
    GeminiTranscribeProvider,
    LocalWhisperProvider,
    StubProvider,
    audio_duration_seconds,
    get_provider,
    normalize_language,
    sniff_mime_type,
    transcribe,
    wav_duration_seconds,
)
from .voice_turn import build_text_turn_payload, handle_voice_turn

__all__ = [
    "transcribe",
    "handle_voice_turn",
    "build_text_turn_payload",
    "handle_transcribe_upload",
    "transcript_path_for",
    "get_provider",
    "normalize_language",
    "sniff_mime_type",
    "wav_duration_seconds",
    "StubProvider",
    "LocalWhisperProvider",
    "GeminiTranscribeProvider",
    "SttError",
    "EmptyAudioError",
    "AudioTooLargeError",
    "AudioTooLongError",
    "UnsupportedAudioError",
    "ProviderError",
    "ProviderNotConfiguredError",
]
