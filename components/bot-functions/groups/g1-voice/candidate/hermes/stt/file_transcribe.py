"""File-transcription surface: upload an audio file -> transcript (candidate-only).

This is function 19's transcription piece, built on the same STT
engine as voice turns (one engine, owned by G1 — G4 must not build a
second one). The endpoint contract for the gateway route is::

    POST /v1/stt/transcribe-file        (Hermes-side route, to be added
                                         at deploy time by the gateway
                                         owner; this module is the
                                         handler logic, not the route)
      multipart/form-data: file=<audio>, language=<optional tag>
      -> 200 {"id", "user_id", "filename", "text", "segments",
              "language", "audio_seconds", "provider", "model",
              "transcript_path", "created_at"}

Rules:

* Extension allowlist (``config.ALLOWED_AUDIO_EXTENSIONS``) + the
  engine's 25 MiB size cap + 1 h duration cap. Anything else is
  rejected before any provider is called.
* The transcript record's ``transcript_path`` is the per-user
  workspace path (``/srv/selena-users/su_<id>/transcripts/<id>.txt``,
  the same per-user layout the Sentinel workspace candidate uses).
  This module does NOT write that file: persistence is via the
  injected ``store`` callable, so the candidate never touches a live
  filesystem. The gateway's store implementation writes the file
  under the user's own directory at deploy time.
* Transcription itself debits no tokens; the record carries
  ``audio_seconds`` so a future billing decision has the number.
  If the user then chats about the transcript, that turn debits
  normally through the existing quota path. (Owner decision owed —
  see REPORT.md GAP-3.)
* Long files are synchronous here for simplicity of the contract;
  the gateway route SHOULD run this in a background task (the task
  store, function 6) for files over ~5 minutes and return the record
  id immediately — noted in the route contract, not faked here.
"""

from __future__ import annotations

import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from . import config
from .errors import UnsupportedAudioError
from .transcribe import sniff_mime_type, transcribe

__all__ = ["handle_transcribe_upload", "transcript_path_for"]

# Per-user path components: ticket-derived ids are expected to look
# like "u_abc123" (letters, digits, underscore, hyphen). Anything
# else — slashes, "..", backslashes, spaces, control characters —
# is rejected fail-closed so a crafted user id can never escape the
# per-user directory (D4 fix). The gateway must pass ids in this
# shape; if a future id format needs more characters, widen this
# pattern deliberately — never by stripping silently.
_SAFE_PATH_COMPONENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\Z")


def _safe_component(value: str, what: str) -> str:
    if not isinstance(value, str) or not _SAFE_PATH_COMPONENT.match(value):
        raise ValueError(
            "unsafe %s for a filesystem path: %r (expected [A-Za-z0-9_-]+)"
            % (what, value)
        )
    return value


def transcript_path_for(user_id: str, record_id: str) -> str:
    """Per-user transcript path (record field only — no file is written here).

    Both components are allowlist-validated before interpolation, so
    a hostile ``user_id`` (e.g. containing ``../``) raises instead of
    producing a path outside the user's own directory.
    """
    user_id = _safe_component(user_id, "user_id")
    record_id = _safe_component(record_id, "record_id")
    return "/srv/selena-users/su_%s/transcripts/%s.txt" % (user_id, record_id)


def _extension_of(filename: str) -> str:
    return os.path.splitext(filename or "")[1].lower().lstrip(".")


def handle_transcribe_upload(
    user_id: str,
    filename: str,
    audio_bytes: bytes,
    *,
    language: Optional[str] = None,
    provider: Any = None,
    model: Optional[str] = None,
    store: Optional[Callable[[dict[str, Any]], Any]] = None,
    title: Optional[str] = None,
) -> dict[str, Any]:
    """Transcribe an uploaded audio file and return the transcript record.

    ``store`` (optional) persists the record — e.g. writes the
    ``.txt`` under the user's workspace and indexes it in the Library
    (function 12). It receives the full record dict and its return
    value is reported as ``stored`` (truthy = persisted).
    """
    # FIX-ROUND-2 R3: validate user_id FIRST, before any transcription
    # runs — a hostile id must fail without burning a (billable)
    # provider call. transcript_path_for() re-validates at record
    # build time as well; this early check is the fail-fast one.
    _safe_component(user_id, "user_id")
    if not filename:
        raise UnsupportedAudioError("an audio file with a filename is required")
    ext = _extension_of(filename)
    if ext not in config.ALLOWED_AUDIO_EXTENSIONS:
        raise UnsupportedAudioError(
            "extension .%s is not an accepted audio format "
            "(accepted: %s)" % (ext or "?", ", ".join(sorted(config.ALLOWED_AUDIO_EXTENSIONS)))
        )
    mime = sniff_mime_type(audio_bytes)
    result = transcribe(
        audio_bytes,
        language,
        provider=provider,
        model=model or config.DEFAULT_FILE_MODEL,
        mime_type=mime,
    )
    record_id = uuid.uuid4().hex
    record: dict[str, Any] = {
        "id": record_id,
        "user_id": user_id,
        "filename": filename,
        "title": title or os.path.splitext(os.path.basename(filename))[0],
        "text": result.get("text", ""),
        "segments": result.get("segments", []),
        "language": result.get("language"),
        "dialect_hint": result.get("dialect_hint"),
        "audio_seconds": result.get("audio_seconds"),
        "processing_seconds": result.get("processing_seconds"),
        "provider": result.get("provider"),
        "model": result.get("model"),
        "transcript_path": transcript_path_for(user_id, record_id),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    stored = None
    if store is not None:
        stored = store(record)
    record["stored"] = bool(stored) if store is not None else None
    return record
