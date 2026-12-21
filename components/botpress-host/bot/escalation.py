"""Escalation queue — questions the bot will not guess at.

Staging store: one JSON object per line in data/escalation_queue.jsonl.
Fields: id, created_at (UTC ISO), channel, user_id (opaque, channel-given),
question (verbatim), intent, confidence, reason, status.

Fix round 2026-11-17 (H2):
- ``read_all()`` SKIPS corrupt lines (bad JSON, non-object, missing
  required fields) and logs them, instead of raising and wedging the
  whole queue — the good entries stay readable.
- ``enqueue()`` fsyncs on append and all queue writes take an exclusive
  lock on a ``<queue>.lock`` file (``fcntl.flock``; no-op where fcntl is
  unavailable), so concurrent writers cannot interleave lines.
- ``mark_answered(id)`` resolves a pending item (atomic rewrite) so it
  stops listing in the owner digest forever. A rewrite drops lines that
  were already unparseable (they were invisible to readers already).
"""
from __future__ import annotations

import json
import logging
import os
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

try:
    import fcntl
except ImportError:  # non-Unix: locking degrades to no locking
    fcntl = None  # type: ignore[assignment]

QUEUE_PATH = Path(__file__).resolve().parent.parent / "data" / "escalation_queue.jsonl"

REASONS = ("low_confidence", "unknown", "placeholder_topic")

_REQUIRED_KEYS = ("id", "created_at", "channel", "user_id", "question",
                  "intent", "confidence", "reason", "status")

logger = logging.getLogger(__name__)


@contextmanager
def _queue_lock(queue_path: Path, *, exclusive: bool):
    """Hold the queue lock file (exclusive for writes, shared for reads).

    Readers take a shared lock so they never see a torn line from a
    writer mid-append; writers take it exclusively.
    """
    lock_path = queue_path.with_name(queue_path.name + ".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+", encoding="utf-8") as lock_file:
        if fcntl is not None:
            fcntl.flock(lock_file,
                        fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)
        try:
            yield
        finally:
            if fcntl is not None:
                fcntl.flock(lock_file, fcntl.LOCK_UN)


def _fsync_dir(directory: Path) -> None:
    """Best-effort fsync of a directory so a create/rename is durable."""
    try:
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        pass


def enqueue(queue_path: Path, *, channel: str, user_id: str, question: str,
            intent: str, confidence: float, reason: str) -> dict:
    if reason not in REASONS:
        raise ValueError(f"bad escalation reason: {reason}")
    entry = {
        "id": uuid.uuid4().hex[:12],
        "created_at": datetime.now(timezone.utc).isoformat(),
        "channel": channel,
        "user_id": user_id,
        "question": question,
        "intent": intent,
        "confidence": confidence,
        "reason": reason,
        "status": "pending",
    }
    queue_path.parent.mkdir(parents=True, exist_ok=True)
    with _queue_lock(queue_path, exclusive=True):
        with open(queue_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            f.flush()
            os.fsync(f.fileno())
    return entry


def _read_all_unlocked(queue_path: Path) -> list[dict]:
    """Parse the queue, skipping (and logging) corrupt lines.

    Callers must hold the queue lock (shared for reads, exclusive when
    the caller is about to rewrite the file).
    """
    if not queue_path.exists():
        return []
    entries: list[dict] = []
    with open(queue_path, encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as e:
                logger.warning(
                    "skipping corrupt queue line %d in %s: %s (line: %r)",
                    lineno, queue_path, e, line.strip()[:200])
                continue
            if not isinstance(obj, dict) or any(
                    key not in obj for key in _REQUIRED_KEYS):
                logger.warning(
                    "skipping malformed queue line %d in %s: not an "
                    "object with all required fields (line: %r)",
                    lineno, queue_path, line.strip()[:200])
                continue
            entries.append(obj)
    return entries


def read_all(queue_path: Path) -> list[dict]:
    with _queue_lock(queue_path, exclusive=False):
        return _read_all_unlocked(queue_path)


def pending(queue_path: Path) -> list[dict]:
    return [e for e in read_all(queue_path) if e["status"] == "pending"]


def mark_answered(queue_path: Path, entry_id: str) -> dict:
    """Resolve a pending item so it stops listing in the digest.

    Returns the updated entry. Raises KeyError for an unknown id.
    """
    with _queue_lock(queue_path, exclusive=True):
        entries = _read_all_unlocked(queue_path)
        for entry in entries:
            if entry["id"] == entry_id:
                entry["status"] = "answered"
                entry["answered_at"] = datetime.now(timezone.utc).isoformat()
                _rewrite(queue_path, entries)
                return entry
    raise KeyError(entry_id)


def _rewrite(queue_path: Path, entries: list[dict]) -> None:
    """Atomically rewrite the queue (temp file + fsync + rename).

    Caller must hold the exclusive queue lock.
    """
    tmp = queue_path.with_name(queue_path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for entry in entries:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, queue_path)
    _fsync_dir(queue_path.parent)


def digest_pending(queue_path: Path) -> str:
    """Owner digest: the pending questions to work through, oldest first."""
    items = pending(queue_path)
    if not items:
        return "لا توجد أسئلة معلّقة."
    lines = [f"أسئلة معلّقة ({len(items)}):"]
    for e in items:
        lines.append(
            f"- [{e["id"]}] ({e["channel"]}/{e["user_id"]}) {e["created_at"]}: "
            f"{e["question"]} [intent={e["intent"]} conf={e["confidence"]} "
            f"reason={e["reason"]}]"
        )
    return "\n".join(lines)
