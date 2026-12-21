"""Voice-turn wiring: spoken input -> transcript -> chat turn (candidate-only).

This is the Selena chat voice-input path. The frontend (Selena, the
interface layer) records audio and POSTs it to Hermes; Hermes
transcribes it here and feeds the text into the turn pipeline exactly
as if the user had typed it. Selena itself stays frontend-only: no
turn logic lives in this module, only the seam.

The seam to the real turn pipeline is an injected ``turn_runner``
callable — Hermes' gateway owns the live runner (turn admission,
quota, streaming) and the deploy ban means this candidate must not
edit it. The callable contract is::

    turn_runner(user_id=..., text=..., source="voice", metadata={...})
        -> dict   # whatever the gateway's turn admission returns

``build_text_turn_payload()`` builds the payload dict the gateway's
turn admission consumes, so the gateway-side change at deploy time is
one small adapter: transcribe here, hand the payload to the existing
``admit_api_turn``/turn-runner path. The payload deliberately mirrors
a typed text turn plus provenance (``source="voice"``,
``transcript`` metadata) so quota, history and the audit trail treat
a voice turn exactly like a text turn — the token debit happens on
the text turn through the existing quota path, not here.

Flow guarantees:

* Empty transcript (silence / no speech detected) -> the turn runner
  is NEVER called; the result carries ``status="empty"`` and an
  Arabic user-facing message the client can show. No empty turn is
  ever burned, and no quota is ever debited for silence.
* Provider/validation errors propagate; the caller (gateway route)
  turns them into the normal error reply. Nothing here invents a
  reply or swallows a failure.
* The transcript is returned alongside the turn result so the client
  can show it as the user's message (the "what I said" bubble) —
  the same way Live Mode shows the user's spoken words.
"""

from __future__ import annotations

from typing import Any, Callable, Optional

from . import config
from .errors import SttError  # noqa: F401  (re-exported for gateway callers)
from .transcribe import transcribe

__all__ = ["handle_voice_turn", "build_text_turn_payload"]

#: Shown by the client when the mic captured no speech. Arabic first:
#: the user base speaks Egyptian Arabic, and this string is user-facing.
EMPTY_VOICE_MESSAGE_AR = "لم أسمع شيئًا، جرّب التحدث مجددًا."
EMPTY_VOICE_MESSAGE_EN = "I didn't catch anything — please try speaking again."


def build_text_turn_payload(
    user_id: str,
    text: str,
    *,
    source: str = "voice",
    language: Optional[str] = None,
    transcript: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Build the payload a voice turn hands to the gateway turn runner.

    Mirrors a typed text turn, plus voice provenance. ``user_id`` is
    the Hermes owner scope (e.g. ``"u_..."``); it is carried through
    untouched — this module never invents or rewrites identity, per
    §36 isolation (a voice turn from user A must never be admitted
    as user B).
    """
    payload: dict[str, Any] = {
        "user_id": user_id,
        "text": text,
        "source": source,
        "channel": "selena-chat",
    }
    if language:
        payload["language"] = language
    if transcript is not None:
        payload["transcript"] = {
            "provider": transcript.get("provider"),
            "model": transcript.get("model"),
            "language": transcript.get("language"),
            "audio_seconds": transcript.get("audio_seconds"),
            "segments": transcript.get("segments", []),
        }
    return payload


def handle_voice_turn(
    user_id: str,
    audio_bytes: bytes,
    *,
    language: Optional[str] = None,
    turn_runner: Optional[Callable[..., Any]] = None,
    provider: Any = None,
    model: Optional[str] = None,
    max_seconds: float = config.MAX_VOICE_SECONDS,
    mime_type: Optional[str] = None,
) -> dict[str, Any]:
    """Run one voice turn: transcribe, then (optionally) run the chat turn.

    Returns::

        {
          "status": "ok" | "empty" | "transcribed",
          "transcript": {...},          # transcribe() result dict
          "turn_payload": {...} | None, # what was handed to the runner
          "turn": {...} | None,         # turn_runner's return, if any
          "user_message": str | None,   # client-display string (empty only)
        }

    ``status="transcribed"`` means transcription succeeded but no
    ``turn_runner`` was supplied, so no turn ran (deferred turn: the
    gateway may run it later from the returned payload).
    ``status="empty"`` means no speech was detected and no turn ran.
    """
    transcript = transcribe(
        audio_bytes,
        language,
        provider=provider,
        model=model,
        max_seconds=max_seconds,
        mime_type=mime_type,
    )
    text = (transcript.get("text") or "").strip()
    if not text:
        return {
            "status": "empty",
            "transcript": transcript,
            "turn_payload": None,
            "turn": None,
            "user_message": EMPTY_VOICE_MESSAGE_AR,
        }
    payload = build_text_turn_payload(
        user_id, text, language=transcript.get("language"), transcript=transcript
    )
    if turn_runner is None:
        return {
            "status": "transcribed",
            "transcript": transcript,
            "turn_payload": payload,
            "turn": None,
            "user_message": None,
        }
    turn_result = turn_runner(
        user_id=user_id, text=text, source="voice", metadata=payload
    )
    return {
        "status": "ok",
        "transcript": transcript,
        "turn_payload": payload,
        "turn": turn_result,
        "user_message": None,
    }
