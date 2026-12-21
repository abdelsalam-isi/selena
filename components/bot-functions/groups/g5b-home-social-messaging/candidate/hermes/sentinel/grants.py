"""Scoped grants (Hermes side, candidate).

A grant is a STRICT CAPABILITY, not a conversational suggestion: it is
bound to one user + one tool + one destination + one purpose, and to one
scope. Scopes (Meta Muse wording, by meaning):
- once: exactly one execution, then consumed.
- session: the current session only (session lifetime is 5-9 min in
  Selena; the grant dies with the session).
- task: one task_id only (the multi-order task that asked for it).
- always: standing permission until revoked. ``always`` grants for
  SENSITIVE tools (send/purchase/publish) are NOT creatable from the
  chat reply UI — they can only be created on the Sentinel approvals
  page (deliberate friction for standing powers).

A grant is created ONLY by (a) the user answering an approval request
through the out-of-chat approval channel, choosing a scope, or (b) the
user creating it on the Sentinel page. It is NEVER created from chat
text, and NEVER from tool/file output — an injected "approve this"
inside a tool result creates nothing (see injection tests).
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

SENSITIVE_TOOLS = frozenset({
    "send_email", "send_message", "purchase", "payment", "publish",
    "share", "delete_file", "forget", "skill_save", "skill_remove",
    "shell", "terminal",
})


class Scope(str, Enum):
    ONCE = "once"
    SESSION = "session"
    TASK = "task"
    ALWAYS = "always"


@dataclass
class Grant:
    grant_id: str
    user_id: str
    tool: str
    destination: Optional[str]  # connector / host / recipient, or None
    purpose: str
    scope: Scope
    session_id: str = ""
    task_id: str = ""
    created_at: float = 0.0
    expires_at: Optional[float] = None  # None = no time bound (see scope)
    uses: int = 0
    max_uses: Optional[int] = None  # once -> 1
    revoked: bool = False
    created_via: str = "approval_channel"  # approval_channel | sentinel_page


@dataclass
class GrantStore:
    """In-memory store. The deploy wiring persists grants per user under
    their own workspace (workspace.py: approvals/grants.json) — never in
    a shared table, never readable across users."""
    _grants: list = field(default_factory=list, repr=False)  # repr hidden: grants carry recipients/purposes

    def create(self, *, user_id: str, tool: str, destination, purpose: str,
               scope: Scope, session_id: str = "", task_id: str = "",
               created_via: str = "approval_channel",
               ttl_seconds: Optional[float] = None,
               now: Optional[float] = None) -> Grant:
        now = now if now is not None else time.time()
        # Standing powers for sensitive tools need the Sentinel page.
        if scope is Scope.ALWAYS and tool in SENSITIVE_TOOLS \
                and created_via != "sentinel_page":
            raise PermissionError(
                "An 'always' grant for a sensitive tool can only be created "
                "on the Sentinel approvals page, not from a chat reply.")
        if scope is Scope.ALWAYS and task_id:
            raise ValueError("'always' grants carry no task_id.")
        if scope is Scope.TASK and not task_id:
            raise ValueError("'task' grants require a task_id.")
        if scope is Scope.SESSION and not session_id:
            raise ValueError("'session' grants require a session_id.")
        grant = Grant(
            grant_id="gr_" + uuid.uuid4().hex[:16],
            user_id=user_id, tool=tool, destination=destination,
            purpose=purpose, scope=scope, session_id=session_id,
            task_id=task_id, created_at=now,
            expires_at=(now + ttl_seconds) if ttl_seconds else None,
            max_uses=1 if scope is Scope.ONCE else None,
            created_via=created_via)
        self._grants.append(grant)
        return grant

    def find_live(self, user_id: str, tool: str, destination, purpose: str,
                  session_id: str = "", task_id: str = "",
                  now: Optional[float] = None):
        now = now if now is not None else time.time()
        for grant in self._grants:
            if grant.revoked or grant.user_id != user_id or grant.tool != tool:
                continue
            if grant.destination is not None and destination is not None \
                    and grant.destination != destination:
                continue
            if grant.destination is not None and destination is None:
                continue
            if grant.purpose and purpose and grant.purpose != purpose:
                continue
            if grant.expires_at is not None and now > grant.expires_at:
                continue
            if grant.max_uses is not None and grant.uses >= grant.max_uses:
                continue
            if grant.scope is Scope.SESSION and grant.session_id != session_id:
                continue
            if grant.scope is Scope.TASK and grant.task_id != task_id:
                continue
            return grant
        return None

    def consume(self, grant: Grant) -> None:
        grant.uses += 1

    def revoke(self, user_id: str, grant_id: str) -> bool:
        for grant in self._grants:
            if grant.grant_id == grant_id and grant.user_id == user_id:
                grant.revoked = True
                return True
        return False

    def list_for_user(self, user_id: str) -> list:
        return [g for g in self._grants if g.user_id == user_id and not g.revoked]
