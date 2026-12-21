# G2 — Library (Function 12, MISSING). Hermes side.
#
# There is no Library view/route anywhere in Selena or in W39: the
# closest live pieces are file upload/download (round-6 #3, live) and
# the Artifacts list (W39 candidate). The Library is therefore a NEW
# per-user collection INDEX, not a new copy of the files: it scans the
# caller's own workspace (artifacts/, uploads/, media/, plus the
# goals/ideas collections as metadata sources) and returns a
# unified, searchable list. Files are never moved, copied, or
# re-served here — an entry's content_url is only ever a Hermes-served
# URL for an item that already exists in the caller's workspace, and
# the download path is the existing artifact/file serving path, not a
# new one. Nothing from another user's workspace can appear: the scan
# root is the caller's jail (store.caller_root) and symlink escape is
# refused by the realpath check.
#
# Entry:
#   {id, title, kind, source, mime, size_bytes, created_at, tags[],
#    content_url|null, origin}
# kind: document | image | audio | video | file | artifact | note
# origin: artifacts | uploads | media | goals | ideas
# tags: derived from filename + parent dir (lowercased tokens, no PII
# beyond what the user already named their own files).
"""Per-user Library collection index (Hermes candidate)."""

from __future__ import annotations

import hashlib
import mimetypes
import re
from pathlib import Path

from .store import NotFound, caller_root, load_collection

SCAN_DIRS = ("artifacts", "uploads", "media")
MAX_ENTRIES = 500
_TOKEN = re.compile(r"[A-Za-z0-9\u0600-\u06FF]+")


def _kind_for(path: Path, mime: str | None) -> str:
    mime = mime or ""
    if mime.startswith("image/"):
        return "image"
    if mime.startswith("audio/"):
        return "audio"
    if mime.startswith("video/"):
        return "video"
    if mime in ("text/markdown", "text/plain", "application/pdf",
                "application/msword",
                "application/vnd.openxmlformats-officedocument."
                "wordprocessingml.document"):
        return "document"
    return "file"


def _tags_for(path: Path) -> list:
    toks = [t.lower() for t in _TOKEN.findall(path.stem)]
    toks += [t.lower() for t in _TOKEN.findall(path.parent.name)]
    seen, out = set(), []
    for t in toks:
        if len(t) >= 3 and t not in seen:
            seen.add(t)
            out.append(t)
    return out[:8]


def _entry_for_file(root: Path, path: Path, origin: str) -> dict:
    rel = path.relative_to(root)
    mime, _ = mimetypes.guess_type(str(path))
    try:
        size = path.stat().st_size
        mtime = path.stat().st_mtime
    except OSError:
        return None
    import datetime
    created = datetime.datetime.fromtimestamp(
        mtime, tz=datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    digest = hashlib.sha256(str(rel).encode("utf-8")).hexdigest()[:16]
    return {"id": f"lib_{origin}_{digest}",
            "title": path.name,
            "kind": _kind_for(path, mime),
            "source": origin,
            "mime": mime,
            "size_bytes": size,
            "created_at": created,
            "tags": _tags_for(path),
            "content_url": None,  # filled by the serving layer, never built here
            "origin": origin}


def build_index(caller: str) -> list:
    """Scan the caller's workspace; return entries newest-first."""
    root = caller_root(caller)
    entries = []
    for dirname in SCAN_DIRS:
        d = root / dirname
        try:
            real = d.resolve()
        except OSError:
            continue
        if real != root and root not in real.parents:
            continue  # symlink escape — refuse, do not scan
        if not d.is_dir():
            continue
        for path in sorted(d.rglob("*")):
            if not path.is_file() or path.name.startswith(".tmp-"):
                continue
            try:
                real_f = path.resolve()
            except OSError:
                continue
            if real_f != root and root not in real_f.parents:
                continue
            entry = _entry_for_file(root, path, dirname)
            if entry is not None:
                entries.append(entry)
            if len(entries) >= MAX_ENTRIES:
                break
        if len(entries) >= MAX_ENTRIES:
            break
    # Metadata-origin entries: goals / ideas the user built, as notes.
    for coll, fname, origin in (("goals", "goals.json", "goals"),
                                ("ideas", "ideas.json", "ideas")):
        try:
            items = load_collection(caller, coll, fname)
        except NotFound:
            items = []
        for it in items:
            title = it.get("title") or "(بدون عنوان)"
            entries.append({
                "id": f"lib_{origin}_{it.get('id', '')}",
                "title": title,
                "kind": "note",
                "source": origin,
                "mime": None,
                "size_bytes": None,
                "created_at": it.get("created_at") or it.get("updated_at") or "",
                "tags": [t.lower() for t in _TOKEN.findall(title)[:8]],
                "content_url": None,
                "origin": origin})
    entries.sort(key=lambda e: e.get("created_at", ""), reverse=True)
    return entries[:MAX_ENTRIES]


def list_library(caller: str, query: str | None = None,
                 kind: str | None = None) -> list:
    """List + substring search (title/tags) + kind filter. No new endpoint
    shape is invented: same list envelope as the other surfaces."""
    entries = build_index(caller)
    if kind:
        entries = [e for e in entries if e.get("kind") == kind]
    if query:
        q = query.strip().lower()
        if q:
            entries = [e for e in entries
                       if q in e.get("title", "").lower()
                       or any(q in t for t in e.get("tags", []))]
    return entries


def get_entry(caller: str, entry_id: str) -> dict:
    for e in build_index(caller):
        if e.get("id") == entry_id:
            return e
    raise NotFound("library entry not found")
