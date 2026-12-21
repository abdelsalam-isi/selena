# G2 — Surfaces completion, Hermes side (CANDIDATE ONLY, not live).
#
# Selena is frontend/interface ONLY; Hermes is the backend/foundation.
# This package is the Hermes implementation of the writer/completion
# half of the W39 surfaces contract (CONTRACTS.md in the W39 tree) plus
# the two missing surfaces (Goals, Library). It lives in the G2 group
# dir only; nothing here is installed, deployed, or reachable live.
#
# Layout (per-user, same as W39 CONTRACTS.md §4):
#   /srv/selena-users/su_<caller>/workspace/
#     goals/goals.json        ideas/ideas.json
#     feed/feed.json          library/  (index is DERIVED, see library.py)
#     artifacts/  uploads/  media/     (scanned by the Library indexer)
#
# Isolation (§36 hard stop): every public function takes the caller id
# from the authenticated session (never from a request body/query/path)
# and resolves paths only inside that caller's workspace root via a
# realpath jail. Cross-user / out-of-root access is answered exactly
# like a missing item (NotFound), never confirmed.
#
# Quota: fail-closed. If a quota gate callable raises QuotaDenied, the
# service returns the 429 envelope; a quota failure never opens access.
#
# Storage: one JSON document per collection, atomic write (tmp + rename)
# under the caller's workspace. No new database, no new infra — this
# matches the existing Hermes file-workspace convention (W23/W39).
"""Shared store + isolation helpers for the G2 surfaces service."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

WORKSPACE_ROOT = Path("/srv/selena-users")


class NotFound(Exception):
    """Unknown id, cross-user, or out-of-workspace — all answered as 404."""


class QuotaDenied(Exception):
    """Fail-closed quota gate fired (maps to 429, never an open bypass)."""


class BadRequest(Exception):
    """Malformed caller-supplied input (maps to 400)."""


def caller_root(caller: str) -> Path:
    """Resolve the caller's workspace root, jailed under WORKSPACE_ROOT.

    The caller id comes from the authenticated session only. Anything
    that is not a plain id (path separators, ``..``) is refused as
    NotFound — existence is never confirmed across users.
    """
    if not caller or not isinstance(caller, str):
        raise NotFound("unknown caller")
    if "/" in caller or "\\" in caller or caller in (".", ".."):
        raise NotFound("unknown caller")
    # Caller ids in this system are `su_<id>`-style or plain ids; reject
    # anything that could escape the jail.
    if caller.startswith("/") or ".." in caller:
        raise NotFound("unknown caller")
    root = (WORKSPACE_ROOT / f"su_{caller}" / "workspace").resolve()
    jail = WORKSPACE_ROOT.resolve()
    if root != jail and jail not in root.parents:
        raise NotFound("unknown caller")
    return root


def collection_path(caller: str, collection: str, filename: str) -> Path:
    """Path of one collection file inside the caller's workspace jail."""
    if collection in (".", "..") or "/" in collection or "\\" in collection:
        raise NotFound("unknown collection")
    root = caller_root(caller)
    p = (root / collection / filename).resolve()
    if p != root and root not in p.parents:
        raise NotFound("unknown collection")
    return p


def load_collection(caller: str, collection: str, filename: str) -> list:
    """Load a collection document; missing file == empty collection."""
    p = collection_path(caller, collection, filename)
    if not p.exists():
        return []
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        # A corrupt per-user file must not leak or crash the service:
        # treat as empty and let the next write repair it.
        return []
    return data if isinstance(data, list) else []


def save_collection(caller: str, collection: str, filename: str,
                    items: list) -> None:
    """Atomically persist a collection (tmp file + os.replace)."""
    p = collection_path(caller, collection, filename)
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(p.parent), prefix=".tmp-",
                               suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(items, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp, p)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def error_envelope(code: str, message: str) -> dict:
    return {"ok": False, "error": {"code": code, "message": message}}


def ok_list(items: list, next_cursor=None) -> dict:
    return {"ok": True, "items": items, "next_cursor": next_cursor}


def ok_item(item: dict) -> dict:
    return {"ok": True, "item": item}


def clamp_limit(limit) -> int:
    """W39 §2: limit default 20, min 1, max 100 — clamped, never an error."""
    try:
        n = int(limit)
    except (TypeError, ValueError):
        return 20
    return max(1, min(100, n))


def _encode_cursor(start: int) -> str:
    """Positional cursor: the index of the next page's first item."""
    return f"off:{start}"


def _decode_cursor(cursor) -> int | None:
    """Decode a cursor this module issued; anything else is None
    (unknown cursor -> empty page, same as an unknown id before)."""
    if not isinstance(cursor, str) or not cursor.startswith("off:"):
        return None
    try:
        n = int(cursor[4:])
    except ValueError:
        return None
    return n if n >= 0 else None


def paginate(items: list, limit: int, cursor: str | None):
    """Cursor = opaque OFFSET token (``off:<index>``), NOT an id.

    The page is a slice of `items` IN THE ORDER GIVEN — callers must
    pre-sort (all current callers sort created_at descending first);
    paginate itself never re-sorts. The next cursor is the INDEX of
    the next page's first item, so paging is strictly positional:
    the start index only ever increases, and duplicate ids can never
    make the cursor loop back — an offset cannot regress to an
    earlier occurrence of the same id, whatever the duplicate
    pattern. A cursor this function did not issue (a bare id from
    the pre-fix encoding, a malformed token, a negative or
    out-of-range offset) is treated as unknown and yields an empty
    page, exactly as an unknown id did before.
    """
    if not cursor:
        start = 0
    else:
        start = _decode_cursor(cursor)
        if start is None:
            start = len(items)  # unknown cursor -> empty page
    page = items[start:start + limit]
    nxt = (_encode_cursor(start + len(page))
           if page and start + len(page) < len(items) else None)
    return page, nxt
