"""File organization (function 17, missing part).

Builds ON the Sentinel workspace pattern — it does NOT rebuild
per-user isolation. Every path is resolved through
``sentinel.workspace.Workspace`` (de-linked copy in
``candidate/hermes/sentinel/``): the user's root is
``/srv/selena-users/su_<user>/workspace/`` and any path outside it
(or any symlink/traversal escape) is refused.

What this module adds on top of the workspace:
- a per-user Library index (``library/index.json`` in the workspace)
  recording every file the user registers: name, kind, size, sha256,
  folder, tags, origin (upload / artifact / generated / connector),
  created time. The index is the Library (function 12's data model
  reuses this — G2 owns the Library surface).
- organization: folders (virtual, stored in the index + mirrored as
  real subdirectories under the workspace), tags, rename, move,
  delete, dedupe by content hash, search by name/tag/kind.
- register(): adopt an existing file already inside the workspace
  (e.g. an upload or an artifact) into the index.
- No file is ever read/written outside the caller's workspace.
  ``Refused`` is rendered as not-found to the caller.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path

try:
    import fcntl
except ImportError:  # non-POSIX fallback: no cross-process lock available
    fcntl = None  # type: ignore

from ...sentinel.workspace import Workspace, WorkspaceRefusal
from ..connectors.g3a_compat import validate_user_id
from ..errors import ConnectorError, NotFound, Refused

INDEX_REL = "library/index.json"
MAX_TAG_LEN = 48
ALLOWED_KINDS = ("document", "image", "audio", "video", "archive",
                 "code", "other")


@contextmanager
def library_lock(ws_root):
    """Exclusive cross-process lock for one user's library JSON files
    (index + shares). Same-host processes serialise at this lock; a
    crash releases it (flock is tied to the open file description).
    Multi-host / multi-machine writers are still out of scope (named
    gap 11). On platforms without ``fcntl`` this is a no-op, recorded
    here rather than silently assumed."""
    lock_path = Path(ws_root) / "library" / ".lock"
    if fcntl is None:
        yield
        return
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def _require_user(user_id: str) -> str:
    """G3a-aligned identity check (§36). Raises G4's ``Refused``
    (code ``denied``) for the full refusal set: "", unknown, local,
    anonymous, null, none, non-string, >128 chars."""
    try:
        return validate_user_id(user_id)
    except ConnectorError as e:
        raise Refused(str(e)) from e


@dataclass
class LibraryEntry:
    id: str            # sha256 of content (dedupe key) + name suffix if needed
    name: str
    rel_path: str      # path relative to the workspace root
    kind: str
    size_bytes: int
    sha256: str
    folder: str = ""   # virtual folder, e.g. "lectures/biochem"
    tags: list[str] = field(default_factory=list)
    origin: str = "upload"
    created_at: float = 0.0


def kind_for(name: str) -> str:
    ext = Path(name).suffix.lower().lstrip(".")
    if ext in ("pdf", "doc", "docx", "txt", "md", "ppt", "pptx", "xls", "xlsx"):
        return "document"
    if ext in ("png", "jpg", "jpeg", "gif", "webp", "svg"):
        return "image"
    if ext in ("mp3", "wav", "ogg", "m4a", "flac"):
        return "audio"
    if ext in ("mp4", "mov", "webm", "mkv"):
        return "video"
    if ext in ("zip", "tar", "gz"):
        return "archive"
    if ext in ("py", "js", "ts", "json", "html", "css"):
        return "code"
    return "other"


class Library:
    """One user's file library. ``home_root`` is the Sentinel root
    (``/srv/selena-users`` in production; a temp dir in tests)."""

    def __init__(self, user_id: str, home_root: str = "/srv/selena-users"):
        user_id = _require_user(user_id)
        from ...sentinel.workspace import safe_dirname  # noqa
        self.user_id = user_id
        self.ws = Workspace(user_id, home_root=home_root)
        self._index: dict[str, LibraryEntry] | None = None

    @contextmanager
    def _locked(self):
        """Hold the library lock AND drop the in-memory index cache, so
        a mutating operation re-reads the file fresh inside the lock
        (read-modify-write is atomic per lock hold, not per process).
        Reads (get/list/search) do not take the lock: ``os.replace``
        makes every index write atomic, so a reader sees the old or
        the new file, never a torn one."""
        with library_lock(self.ws.root):
            self._index = None
            yield

    # -- paths --------------------------------------------------------------
    def _resolve(self, rel_path: str) -> Path:
        try:
            return self.ws.resolve_for_read(rel_path)
        except WorkspaceRefusal as e:
            raise NotFound(f"File not found: '{rel_path}'") from e

    def _resolve_write(self, rel_path: str) -> Path:
        try:
            return self.ws.resolve_for_write(rel_path)
        except WorkspaceRefusal as e:
            raise Refused(str(e)) from e

    # -- index ---------------------------------------------------------------
    @property
    def _index_path(self) -> Path:
        return self.ws.root / INDEX_REL

    def _load(self) -> dict[str, LibraryEntry]:
        if self._index is not None:
            return self._index
        self._index = {}
        try:
            raw = json.loads(self._index_path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return self._index
        for row in raw.get("entries", []):
            try:
                e = LibraryEntry(**row)
                self._index[e.id] = e
            except TypeError:
                continue  # skip a corrupt row, never crash the library
        return self._index

    def _save(self) -> None:
        # Caller must hold _locked(): the write is atomic (temp file +
        # os.replace) and serialised by the library lock.
        idx = self._load()
        path = self._index_path
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(
            {"version": 1, "owner": self.user_id,
             "entries": [asdict(e) for e in idx.values()]},
            ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)  # atomic: a crash never leaves a half-index

    @staticmethod
    def _entry_id(sha256: str, name: str) -> str:
        return f"{sha256[:16]}-{Path(name).name}"

    # -- organization ---------------------------------------------------------
    def register(self, rel_path: str, *, folder: str = "",
                 tags: list[str] | None = None,
                 origin: str = "upload") -> LibraryEntry:
        """Adopt a file already inside the workspace into the index."""
        p = self._resolve(rel_path)
        if not p.is_file():
            raise NotFound(f"File not found: '{rel_path}'")
        data = p.read_bytes()
        sha = hashlib.sha256(data).hexdigest()
        entry = LibraryEntry(
            id=self._entry_id(sha, p.name), name=p.name,
            rel_path=str(p.relative_to(Path(os.path.realpath(self.ws.root)))),
            kind=kind_for(p.name), size_bytes=len(data), sha256=sha,
            folder=folder.strip("/"),
            tags=[t[:MAX_TAG_LEN] for t in (tags or [])],
            origin=origin, created_at=time.time())
        with self._locked():
            idx = self._load()
            idx[entry.id] = entry
            self._save()
        return entry

    def get(self, entry_id: str) -> LibraryEntry:
        entry = self._load().get(entry_id)
        if entry is None:
            raise NotFound(f"File not found: '{entry_id}'")
        return entry

    def list(self, *, folder: str = "", kind: str = "",
             tag: str = "") -> list[LibraryEntry]:
        out = list(self._load().values())
        if folder:
            out = [e for e in out if e.folder == folder.strip("/")]
        if kind:
            out = [e for e in out if e.kind == kind]
        if tag:
            out = [e for e in out if tag in e.tags]
        return sorted(out, key=lambda e: e.name.lower())

    def search(self, query: str) -> list[LibraryEntry]:
        q = query.lower()
        return [e for e in self._load().values()
                if q in e.name.lower()
                or any(q in t.lower() for t in e.tags)
                or q in e.folder.lower()]

    def duplicates(self) -> list[list[LibraryEntry]]:
        by_hash: dict[str, list[LibraryEntry]] = {}
        for e in self._load().values():
            by_hash.setdefault(e.sha256, []).append(e)
        return [g for g in by_hash.values() if len(g) > 1]

    def _check_collision(self, entry: LibraryEntry, dest: Path, *,
                         dest_folder: str, dest_name: str) -> None:
        """Refuse a move/rename whose destination is already taken (D2).
        The old ``os.replace`` silently overwrote the destination file
        AND left two index entries with the same name. A no-op
        (destination is the source itself) is allowed."""
        src = Path(os.path.realpath(self._resolve(entry.rel_path)))
        if dest.exists():
            if Path(os.path.realpath(dest)) == src:
                return  # no-op: destination IS the source
            raise Refused(
                f"A file named '{dest_name}' already exists in "
                f"'{dest_folder or '/'}'; refusing to overwrite it.")
        for other in self._load().values():
            if other.id != entry.id and other.folder == dest_folder \
                    and other.name == dest_name:
                raise Refused(
                    f"A file named '{dest_name}' already exists in "
                    f"'{dest_folder or '/'}'; refusing to overwrite it.")

    def move(self, entry_id: str, *, folder: str = "") -> LibraryEntry:
        folder = folder.strip("/")
        with self._locked():
            entry = self.get(entry_id)
            target_dir = self.ws.root / folder if folder else self.ws.root
            target = target_dir / entry.name
            src = self._resolve(entry.rel_path)
            dest = self._resolve_write(str(target.relative_to(self.ws.root))
                                       if folder else entry.name)
            self._check_collision(entry, dest,
                                dest_folder=folder, dest_name=entry.name)
            target_dir.mkdir(parents=True, exist_ok=True)
            os.replace(src, dest)
            entry.folder = folder
            entry.rel_path = str(dest.relative_to(Path(os.path.realpath(self.ws.root))))
            self._save()
        return entry

    def rename(self, entry_id: str, *, new_name: str) -> LibraryEntry:
        if "/" in new_name or new_name in ("", ".", ".."):
            raise ValueError("Invalid file name.")
        entry = self.get(entry_id)
        if new_name == entry.name:
            return entry  # no-op: same name, nothing to overwrite
        with self._locked():
            entry = self.get(entry_id)
            src = self._resolve(entry.rel_path)
            dest = self._resolve_write(str(Path(entry.rel_path).with_name(new_name)))
            self._check_collision(entry, dest,
                                dest_folder=entry.folder, dest_name=new_name)
            os.replace(src, dest)
            entry.name = new_name
            entry.rel_path = str(dest.relative_to(Path(os.path.realpath(self.ws.root))))
            entry.kind = kind_for(new_name)
            self._save()
        return entry

    def tag(self, entry_id: str, *, add: list[str] | None = None,
            remove: list[str] | None = None) -> LibraryEntry:
        with self._locked():
            entry = self.get(entry_id)
            tags = set(entry.tags)
            for t in (add or []):
                tags.add(t[:MAX_TAG_LEN])
            for t in (remove or []):
                tags.discard(t)
            entry.tags = sorted(tags)
            self._save()
        return entry

    def delete(self, entry_id: str) -> None:
        with self._locked():
            entry = self.get(entry_id)
            p = self._resolve(entry.rel_path)
            if p.is_file():
                p.unlink()
            del self._load()[entry_id]
            self._save()
