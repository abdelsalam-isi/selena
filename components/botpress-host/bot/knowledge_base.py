"""Knowledge-base loader.

Rule: only ``status == "verified"`` entries may be answered as fact.
Placeholder entries exist so the router can recognise the topic and
escalate honestly instead of guessing or saying "I don't understand".

Fix round 2026-11-17:
- H1: ``promote()`` now persists to disk (atomic write: temp file +
  fsync + rename, with a ``.bak`` of the previous version), validates
  the answer and the source, and refuses to silently overwrite an
  already-verified entry — that needs explicit ``force=True`` (owner
  confirmation), which is logged.
- M3: loading validates the schema and fails closed with ONE clear
  ``ValueError`` (missing file / malformed JSON / missing keys / bad
  status / verified entry without an answer) instead of a raw
  ``FileNotFoundError`` / ``JSONDecodeError`` / ``KeyError`` traceback.
- N1 (2026-11-17): ``promote()`` runs the identity guard
  (``identity.check_reply``) on the answer BEFORE mutating or
  persisting anything, so an answer containing the owner's name can
  never be stored - previously it persisted and every later turn on
  that intent raised from the guard at serve time (crash loop).
"""
from __future__ import annotations

import json
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from . import identity

KB_PATH = Path(__file__).resolve().parent.parent / "data" / "knowledge_base.json"

logger = logging.getLogger(__name__)

_STATUSES = ("verified", "placeholder")
_REQUIRED_KEYS = ("id", "intent", "status")
# A real source is a URL, or a named batch announcement WITH a date.
_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4}")
_URL_RE = re.compile(r"^https?://\S+")


def _valid_source(source: str) -> bool:
    """True only for a real source: a URL, or a named batch announcement
    carrying a date (e.g. "إعلان الدفعة 2026-11-17"). Junk like "x", a
    bare date with no description, or an announcement with no date fails.
    """
    s = (source or "").strip()
    if not s:
        return False
    if _URL_RE.match(s):
        return True
    if _DATE_RE.search(s):
        described = _DATE_RE.sub("", s).strip(" \t-–—/.,")
        return len(described) >= 3
    return False


class KnowledgeBase:
    def __init__(self, path: Path = KB_PATH) -> None:
        self._path = Path(path)
        try:
            with open(self._path, encoding="utf-8") as f:
                raw = json.load(f)
        except FileNotFoundError:
            raise ValueError(
                f"knowledge base not found: {self._path} — refusing to "
                f"start serving without a KB"
            ) from None
        except json.JSONDecodeError as e:
            raise ValueError(
                f"knowledge base is not valid JSON: {self._path}: {e}"
            ) from None
        except OSError as e:
            raise ValueError(
                f"cannot read knowledge base {self._path}: {e}"
            ) from None
        if not isinstance(raw, dict):
            raise ValueError(
                f"knowledge base schema error: {self._path}: top level "
                f"must be a JSON object, got {type(raw).__name__}"
            )
        entries = raw.get("entries")
        if not isinstance(entries, list):
            raise ValueError(
                f"knowledge base schema error: {self._path}: missing or "
                f"invalid entries list"
            )
        seen_ids: set[str] = set()
        for i, entry in enumerate(entries):
            if not isinstance(entry, dict):
                raise ValueError(
                    f"knowledge base schema error: {self._path}: entry "
                    f"#{i} is not a JSON object"
                )
            for key in _REQUIRED_KEYS:
                if key not in entry:
                    raise ValueError(
                        f"knowledge base schema error: {self._path}: "
                        f"entry #{i} is missing required key {key!r}"
                    )
            if entry["id"] in seen_ids:
                raise ValueError(
                    f"knowledge base schema error: {self._path}: "
                    f"duplicate entry id {entry["id"]!r}"
                )
            seen_ids.add(entry["id"])
            if entry["status"] not in _STATUSES:
                raise ValueError(
                    f"knowledge base schema error: {self._path}: entry "
                    f"{entry["id"]!r} has invalid status "
                    f"{entry["status"]!r} (expected verified or "
                    f"placeholder)"
                )
            if entry["status"] == "verified":
                answer = entry.get("answer_ar")
                if not isinstance(answer, str) or not answer.strip():
                    raise ValueError(
                        f"knowledge base schema error: {self._path}: "
                        f"verified entry {entry["id"]!r} has no answer_ar"
                    )
        self.version = raw.get("version")
        self._raw = raw
        self.entries = {e["id"]: e for e in entries}

    def verified_for_intent(self, intent: str):
        """Return the verified entry for an intent, or None."""
        for entry in self.entries.values():
            if entry["intent"] == intent and entry["status"] == "verified":
                return entry
        return None

    def has_placeholder_for_intent(self, intent: str) -> bool:
        return any(
            e["intent"] == intent and e["status"] == "placeholder"
            for e in self.entries.values()
        )

    def promote(self, entry_id: str, answer_ar: str, source: str,
                *, force: bool = False) -> dict:
        """Promote a placeholder to verified, and persist it to disk.

        Requires a non-empty answer and a real source (a URL, or a named
        batch announcement with a date). The answer is run through
        the identity guard first: an answer containing the owner's
        name (any spelling the guard normalises to) is refused with
        ``ValueError`` before anything is mutated or written to disk,
        so no poisoned answer can ever be persisted. Refuses to
        overwrite an
        already-verified entry unless ``force=True`` — an explicit owner
        confirmation, which is logged. The write is atomic (temp file +
        fsync + rename) and keeps a ``.bak`` of the previous version.
        """
        if not answer_ar or not answer_ar.strip():
            raise ValueError(
                "promotion requires a non-empty answer — refusing")
        # N1: identity guard BEFORE any mutation/persist. A poisoned
        # answer must fail here, at promotion time - never be written
        # to disk and crash every later turn on this intent.
        try:
            identity.check_reply(answer_ar.strip())
        except ValueError as e:
            raise ValueError(
                "promotion refused: answer trips the identity guard "
                f"({e}) - the bot answers as 'مساعد الدفعة', never "
                "as the owner"
            ) from None
        if not _valid_source(source):
            raise ValueError(
                "promotion requires a real source — a URL, or a named "
                "batch announcement with a date — refusing")
        if entry_id not in self.entries:
            raise KeyError(entry_id)
        entry = self.entries[entry_id]
        was_verified = entry["status"] == "verified"
        if was_verified and not force:
            raise ValueError(
                f"refusing to overwrite verified entry {entry_id!r} "
                f"without explicit owner confirmation (force=True)")
        entry["status"] = "verified"
        entry["answer_ar"] = answer_ar.strip()
        entry["source"] = source.strip()
        if was_verified and force:
            logger.warning(
                "overwriting verified KB entry %r with force=True "
                "(explicit owner confirmation)", entry_id)
        self._save()
        return entry

    def _save(self) -> None:
        """Atomically persist the KB: temp file + fsync + rename."""
        self._raw["updated"] = datetime.now(timezone.utc).isoformat()
        data = json.dumps(self._raw, ensure_ascii=False,
                          sort_keys=True, separators=(",", ":")
                          ).encode("utf-8")
        path = self._path
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        if path.exists():
            backup = path.with_name(path.name + ".bak")
            with open(backup, "wb") as f:
                f.write(path.read_bytes())
                f.flush()
                os.fsync(f.fileno())
        os.replace(tmp, path)
        _fsync_dir(path.parent)

    def verified_count(self) -> int:
        return sum(1 for e in self.entries.values() if e["status"] == "verified")

    def placeholder_count(self) -> int:
        return sum(1 for e in self.entries.values() if e["status"] == "placeholder")


def _fsync_dir(directory: Path) -> None:
    """Best-effort fsync of a directory so a rename is durable."""
    try:
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        pass
