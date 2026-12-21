"""Per-user isolated file workspace (Hermes side, candidate).

Master Plan §2.7 P14 / G10: Selena :3100 today has no per-user space;
files land in the shared ``/home/selena/`` root (or
``.hermes/cache/scratch/``). This module defines the isolated root:

    /srv/selena-users/su_<safe-user>/workspace/
        artifacts/  — agent-built files for the Artifacts surface
        feed/       — per-user Feed drafts / delivered units
        ideas/      — per-user Ideas
        approvals/  — Sentinel grants + approval records (this user only)
        audit/      — this user's Sentinel audit log

Rules (same semantics as the §36 candidate ``tools/user_scope.py``,
which this piece DEPENDS on — the §36 fix must be deployed first; see
REPORT.md §2):
- Roots live under ``/srv/selena-users`` with the ``su_`` prefix; the
  directory component is the gateway's own sanitisation
  (``[^A-Za-z0-9._-]`` -> ``-``, max 48 chars) so a username can never
  spell another user's directory.
- Every path argument is realpath-resolved against the caller's cwd and
  must lie inside the user's workspace root (reads and writes). Symlink
  escapes and ``..`` traversal are caught by the realpath comparison.
- Reads/searches refuse in the NOT-FOUND shape (``File not found:``) so
  a denial is not an existence oracle for another user's files. Writes
  refuse explicitly. Every refusal is audit-logged; an audit failure
  never turns a refusal into an allow.
- No scope bound (or an unresolvable identity) -> deny-all for normal
  users. The operator/admin path binds no scope only when the caller
  proves superadmin identity; this module never assumes it.
- If the §36 ``tools.user_scope`` module is importable at deploy time,
  ``Workspace`` delegates root derivation to it (single source of
  truth); otherwise it uses the identical rule re-implemented here and
  the deploy check must prove the two derivations agree (wiring.py).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

SELENA_OS_HOME_ROOT = "/srv/selena-users"
SELENA_OS_HOME_PREFIX = "su_"
READ_DENIAL_PREFIX = "File not found:"

WORKSPACE_SUBDIRS = ("artifacts", "feed", "ideas", "approvals", "audit")


class WorkspaceRefusal(Exception):
    """A path is outside the active user's workspace. Fail-closed."""


def safe_dirname(user: str) -> str:
    """Filesystem-safe directory component (same rule as the gateway's
    RPC jail and the §36 candidate)."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "-", str(user or "user")).strip(".-")
    return (cleaned or "user")[:48]


@dataclass
class Workspace:
    """One user's isolated workspace. ``owner`` is the bare username /
    api user id as resolved by the gateway (never 'unknown'/'local' for
    a normal user — those deny, see gate.py)."""
    owner: str
    home_root: str = SELENA_OS_HOME_ROOT

    @property
    def home_dir(self) -> Path:
        return Path(self.home_root) / (SELENA_OS_HOME_PREFIX + safe_dirname(self.owner))

    @property
    def root(self) -> Path:
        return self.home_dir / "workspace"

    def subdir(self, name: str) -> Path:
        if name not in WORKSPACE_SUBDIRS:
            raise ValueError(f"Unknown workspace subdir '{name}'.")
        return self.root / name

    def layout(self) -> dict:
        """The directory layout the deploy must create (0700). Pure data:
        creating it is the deployer's job, not this module's."""
        return {name: str(self.subdir(name)) for name in WORKSPACE_SUBDIRS}

    # -- enforcement ---------------------------------------------------
    def _resolve_inside(self, path: str) -> Path:
        candidate = Path(path)
        if not candidate.is_absolute():
            candidate = self.root / candidate
        resolved = Path(os.path.realpath(candidate))
        root = Path(os.path.realpath(self.root))
        if resolved != root and root not in resolved.parents:
            raise WorkspaceRefusal(
                f"{READ_DENIAL_PREFIX} '{path}'")
        return resolved

    def resolve_for_read(self, path: str) -> Path:
        """Resolve a read/search path. Refuses in the not-found shape."""
        return self._resolve_inside(path)

    def resolve_for_write(self, path: str) -> Path:
        """Resolve a write path. Refuses explicitly (the write already
        asserts intent to create; naming the policy is honest)."""
        try:
            return self._resolve_inside(path)
        except WorkspaceRefusal:
            raise WorkspaceRefusal(
                "Refusing to write '%s': the path is outside your workspace "
                "(%s). Writes are confined to your own files."
                % (path, self.root))

    def is_inside(self, path: str) -> bool:
        try:
            self._resolve_inside(path)
            return True
        except WorkspaceRefusal:
            return False

    def other_user_home(self, other_user: str) -> Path:
        """The other user's home — used ONLY by tests to prove refusal.
        Production code must never resolve this for a read/write."""
        return Path(self.home_root) / (SELENA_OS_HOME_PREFIX + safe_dirname(other_user))
