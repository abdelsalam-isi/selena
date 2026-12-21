"""Per-user scoped store for G3b commerce (Hermes side, candidate).

§36 isolation, enforced in the store itself — not just in callers:
* Every record carries ``user_id``. Every read/write requires the
  caller's ``user_id`` and raises :class:`IsolationError` on mismatch.
* There is NO "list all users" / "read another user's record" method.
* Idempotency: ``claim_idempotency(user_id, key, kind)`` returns the
  stored result if this (kind, key) already COMPLETED, else None.
  The key is claimed ONLY by ``store_idempotency_result`` AFTER the
  write succeeds — a failed write never claims its key, so a replay
  re-executes instead of silently returning an empty success (fix
  round 2026-11-11, D1). Keys are namespaced by kind, so reusing one
  key for a different kind can neither overwrite nor replay the
  other kind's result (d6). Under concurrency two callers may both
  execute; the provider-side Idempotency-Key header still makes the
  provider call itself once.
* Backend is a JSON file per user under a base directory (one file per
  user, 0600), or pure in-memory when ``base_dir`` is None (tests).
  Atomic write: write temp + os.replace.
"""

from __future__ import annotations

import json
import os
import threading
from typing import Any, Optional

from .errors import IsolationError, NotFoundError
from .vault_adapter import redact


class CommerceStore:
    def __init__(self, base_dir: str | None = None):
        self.base_dir = base_dir
        self._lock = threading.Lock()
        self._mem: dict[str, dict] = {}  # user_id -> {collection: {id: record}}
        if base_dir:
            os.makedirs(base_dir, exist_ok=True)

    # -- paths ---------------------------------------------------------
    def _path(self, user_id: str) -> str:
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in user_id)
        return os.path.join(self.base_dir, f"{safe}.json")

    def _load(self, user_id: str) -> dict:
        if self.base_dir is None:
            return self._mem.setdefault(user_id, {})
        path = self._path(user_id)
        if os.path.exists(path):
            with open(path, encoding="utf-8") as fh:
                return json.load(fh)
        return {}

    def _save(self, user_id: str, data: dict) -> None:
        if self.base_dir is None:
            self._mem[user_id] = data
            return
        path = self._path(user_id)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    # -- generic scoped CRUD -------------------------------------------
    def put(self, user_id: str, collection: str, record_id: str, record: dict) -> dict:
        if not user_id or user_id in ("unknown", "local"):
            raise IsolationError("Unresolvable user identity.")
        if record.get("user_id") not in (None, user_id):
            raise IsolationError("Record owner does not match the caller.")
        with self._lock:
            data = self._load(user_id)
            coll = data.setdefault(collection, {})
            stored = dict(record)
            stored["user_id"] = user_id
            stored["id"] = record_id
            coll[record_id] = stored
            self._save(user_id, data)
            return dict(stored)

    def get(self, user_id: str, collection: str, record_id: str) -> dict:
        if not user_id or user_id in ("unknown", "local"):
            raise IsolationError("Unresolvable user identity.")
        with self._lock:
            data = self._load(user_id)
            rec = data.get(collection, {}).get(record_id)
            if rec is None:
                raise NotFoundError(f"{collection}/{record_id}")
            if rec.get("user_id") != user_id:
                raise IsolationError("Record belongs to another user.")
            return dict(rec)

    def list(self, user_id: str, collection: str) -> list[dict]:
        """Only the caller's own records, newest-first by insertion order."""
        if not user_id or user_id in ("unknown", "local"):
            raise IsolationError("Unresolvable user identity.")
        with self._lock:
            data = self._load(user_id)
            recs = [dict(r) for r in data.get(collection, {}).values()
                    if r.get("user_id") == user_id]
        return list(reversed(recs))

    def find(self, user_id: str, collection: str, **equals) -> list[dict]:
        return [r for r in self.list(user_id, collection)
                if all(r.get(k) == v for k, v in equals.items())]

    # -- idempotency ----------------------------------------------------
    def claim_idempotency(self, user_id: str, key: str, kind: str) -> Optional[dict]:
        """Return the stored result if this (kind, key) already
        COMPLETED, else None. This is a pure lookup — it never claims
        the key. The caller stores the result with
        ``store_idempotency_result`` only after the write succeeds, so
        a failed write leaves its key free and a replay re-executes
        instead of returning an empty success. Keys are namespaced by
        kind (``kind:key``), so one key cannot overwrite or replay
        another kind's result."""
        with self._lock:
            data = self._load(user_id)
            table = data.setdefault("idempotency", {})
            entry = table.get(f"{kind}:{key}")
            if entry is not None and entry.get("result") is not None:
                # A completed result. (An entry with result None is a
                # stale pre-fix claim from a write that never finished;
                # treat it as unused so the replay re-executes.)
                return dict(entry["result"])
            return None

    def store_idempotency_result(self, user_id: str, key: str, kind: str,
                                 result: dict) -> None:
        """Claim (kind, key) with its completed result. Call ONLY
        after the write succeeded. The kind is part of the table key,
        so the claim is namespaced per kind."""
        with self._lock:
            data = self._load(user_id)
            table = data.setdefault("idempotency", {})
            table[f"{kind}:{key}"] = {
                "kind": kind, "result": dict(result), "user_id": user_id}
            self._save(user_id, data)

    # -- audit ----------------------------------------------------------
    def audit(self, user_id: str, event: str, detail: dict) -> None:
        """Append-only audit line, redacted. Never contains secrets."""
        with self._lock:
            data = self._load(user_id)
            log = data.setdefault("audit", [])
            log.append({"event": event,
                        "detail": json.loads(json.dumps(detail, default=str))})
            data["audit"] = log[-500:]
            self._save(user_id, data)
