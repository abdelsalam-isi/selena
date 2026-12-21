"""Approval channel OUTSIDE the chat (Hermes side, candidate).

The bug this fixes (Verified, T07/T08): approvals exist as a mechanism
(``fact_feedback`` -> ``approval_required``) but with no reply UI in
the WS client they auto-cancel. The turn dies silently and the user
never sees the question.

The fix has three parts, all in this module + the webapp component:
1. The approval request is a FIRST-CLASS record, not a chat message:
   it lives in the ApprovalChannel (deploy: per-user store under
   ``workspace/approvals/`` + a WS event ``sentinel.approval_request``
   in a namespace separate from chat deltas). The chat transcript shows
   only a pointer card (ApprovalCard.tsx) that renders the record.
2. The turn PARKS. ``request()`` returns an approval id and the turn
   waits in ``parked`` state; it resumes when the user answers, or
   fails with a structured failure card when the approval expires.
   Expiry is a DENY (fail-closed), never a silent cancel and never an
   auto-allow.
3. The answer returns DIRECTLY to Sentinel, not to the agent. Only a
   reply through ``respond()`` (REST ``POST /api/sentinel/approvals/:id/
   respond`` or the WS ``sentinel.approval_reply`` frame) settles an
   approval. A chat message saying "yes" / "approved" does NOT settle
   anything — that is exactly how an injected "user approved" line in
   tool output would otherwise manufacture consent.

Timeout: default 600 s (session lifetime is 5-9 min; an approval that
outlives the session cannot resume the dead turn, so the turn fails
closed and the approval is recorded as expired/denied).
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from .grants import GrantStore, Scope


class ApprovalState(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    EXPIRED = "expired"


@dataclass
class ApprovalRequest:
    approval_id: str
    user_id: str
    turn_id: str
    session_id: str
    task_id: str
    fingerprint: str  # binds the approval to exactly one proposal
    tool: str
    action: str
    args_summary: str  # human-readable, secret-redacted summary
    destination: Optional[str]
    purpose: str
    risk: str
    reason: str
    state: ApprovalState = ApprovalState.PENDING
    created_at: float = 0.0
    expires_at: float = 0.0
    decided_at: Optional[float] = None
    decided_scope: Optional[Scope] = None
    decided_by: str = ""  # "user:channel" | "user:sentinel_page" | "system:timeout"


@dataclass
class ApprovalChannel:
    """Per-user approval queue. Deploy: one instance per user, backed by
    that user's workspace store; the in-memory list here is the testable
    core."""
    grants: GrantStore = field(default_factory=GrantStore)
    ttl_seconds: float = 600.0
    _requests: list = field(default_factory=list, repr=False)  # repr hidden: requests carry message bodies
    _clock = time.time

    def request(self, proposal, *, fingerprint: str, risk: str,
                reason: str, now: Optional[float] = None) -> str:
        now = now if now is not None else time.time()
        # Never create a second live approval for the same proposal
        # fingerprint: the agent re-proposing an identical action while
        # one is pending must reuse the pending one, not spam the user.
        for req in self._requests:
            if req.fingerprint == fingerprint and req.state is ApprovalState.PENDING \
                    and req.user_id == proposal.user_id and now < req.expires_at:
                return req.approval_id
        approval_id = "appr_" + uuid.uuid4().hex[:16]
        summary = ", ".join(
            f"{k}={v}" for k, v in list(proposal.args.items())[:5])
        self._requests.append(ApprovalRequest(
            approval_id=approval_id, user_id=proposal.user_id,
            turn_id=proposal.turn_id, session_id=proposal.session_id,
            task_id=proposal.task_id, fingerprint=fingerprint,
            tool=proposal.tool, action=proposal.action,
            args_summary=summary, destination=proposal.destination,
            purpose=proposal.purpose, risk=risk, reason=reason,
            created_at=now, expires_at=now + self.ttl_seconds))
        return approval_id

    def get(self, user_id: str, approval_id: str) -> Optional[ApprovalRequest]:
        for req in self._requests:
            if req.approval_id == approval_id and req.user_id == user_id:
                return req
        return None

    def pending_for_user(self, user_id: str, now: Optional[float] = None) -> list:
        now = now if now is not None else time.time()
        self.sweep_expired(now)
        return [r for r in self._requests
                if r.user_id == user_id and r.state is ApprovalState.PENDING]

    def respond(self, user_id: str, approval_id: str, *, approve: bool,
                scope: Scope = Scope.ONCE, via: str = "user:channel",
                now: Optional[float] = None) -> ApprovalRequest:
        """Settle an approval. ONLY this method (and the Sentinel page
        path that calls it with via='user:sentinel_page') settles one.
        Chat text never reaches here."""
        now = now if now is not None else time.time()
        req = self.get(user_id, approval_id)
        if req is None:
            raise KeyError(f"No approval '{approval_id}' for this user.")
        if req.state is not ApprovalState.PENDING:
            raise ValueError(f"Approval is already {req.state.value}.")
        if now > req.expires_at:
            req.state = ApprovalState.EXPIRED
            req.decided_at = now
            req.decided_by = "system:timeout"
            raise TimeoutError("Approval expired — denied fail-closed.")
        req.state = ApprovalState.APPROVED if approve else ApprovalState.DENIED
        req.decided_at = now
        req.decided_by = via
        req.decided_scope = scope if approve else None
        if approve:
            self.grants.create(
                user_id=user_id, tool=req.tool, destination=req.destination,
                purpose=req.purpose, scope=scope,
                session_id=req.session_id, task_id=req.task_id,
                created_via=("sentinel_page" if via == "user:sentinel_page"
                             else "approval_channel"),
                now=now)
        return req

    def sweep_expired(self, now: Optional[float] = None) -> int:
        """Expire pending approvals past TTL. Expiry == deny (fail-closed).
        Returns the number expired."""
        now = now if now is not None else time.time()
        count = 0
        for req in self._requests:
            if req.state is ApprovalState.PENDING and now > req.expires_at:
                req.state = ApprovalState.EXPIRED
                req.decided_at = now
                req.decided_by = "system:timeout"
                count += 1
        return count
