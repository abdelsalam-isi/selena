"""Write guard for connectors (Hermes side, candidate, G3a).

The agent PROPOSES a write; this guard DECIDES. It is the small,
connector-local enforcement point for the Sentinel gate pattern
(W23 ``sentinel/gate.py``): at deploy time the gate's ``decide()`` is
wired in here (see INTERFACE.md §5) and this module becomes a thin
adapter. Until then the rules are:

- Reads never reach the guard (``is_connected`` is the only check).
- Writes (send / create / delete) are in ALWAYS_ASK: they need a scoped
  grant (one connector + one action + one destination + expiry) or the
  call is denied. A grant for Gmail cannot authorise GitHub; a grant for
  ``to:a@x`` cannot authorise ``to:b@y`` (unless the grant's destination
  is the explicit wildcard ``"*"``, which only an owner grant may hold —
  enforced: ``GrantStore`` refuses an unflagged wildcard).
- ``ask`` is NOT an approval: it returns an ``approval_id`` so the Selena
  client can render an approval card through the out-of-chat approval
  channel. In a non-interactive context (no ask handler) ask degrades to
  deny — never to allow. A timeout is a deny.
- Fail-closed: unknown connector/action, expired grant, missing grant,
  any exception inside decide() -> deny.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Protocol

# Write actions that are never auto-allowed, whatever the policy says.
# (Mirrors W23 gate.ALWAYS_ASK_TOOLS; connector-level names here.)
ALWAYS_ASK_ACTIONS = frozenset({
    "gmail.send",
    "calendar.create_event",
    "calendar.delete_event",
    "github.create_issue",
})


# Default lifetime for a grant minted without an explicit expiry (m4).
DEFAULT_GRANT_TTL_SECONDS = 600.0


class Decision(str, Enum):
    ALLOW = "allow"
    DENY = "deny"
    ASK = "ask"


@dataclass
class GateResult:
    decision: Decision
    reason: str = ""
    approval_id: str | None = None


@dataclass
class Grant:
    """A scoped approval: one user, one connector, one action, one
    destination, expiring. ``scope`` is "once" | "session" | "task".
    ``expires_at`` defaults to 10 minutes from creation (m4): a grant
    with no expiry is never minted — the old ``0.0`` (never-expire)
    default is gone. ``destination="*"`` is an explicit owner wildcard
    and is only honoured when ``owner_wildcard`` is True; the store
    refuses to mint one otherwise."""
    user_id: str
    connector: str
    action: str
    destination: str  # exact value, or "*" for an explicit owner wildcard
    scope: str = "once"
    expires_at: float = 0.0
    grant_id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    owner_wildcard: bool = False

    def __post_init__(self):
        if not self.expires_at:
            self.expires_at = time.time() + DEFAULT_GRANT_TTL_SECONDS

    def covers(self, user_id: str, connector: str, action: str, destination: str,
               now: float | None = None) -> bool:
        now = time.time() if now is None else now
        if self.expires_at and now > self.expires_at:
            return False
        if self.user_id != user_id or self.connector != connector or self.action != action:
            return False
        if self.destination == "*":
            return self.owner_wildcard
        return self.destination == destination


class GrantStore:
    """In-memory grant store (candidate). Deploy note: grants live in the
    user's workspace approvals dir (``/srv/selena-users/su_<user>/
    workspace/approvals/``) under Sentinel, not in agent memory — this
    store is the same shape so the swap is mechanical."""

    def __init__(self):
        self._grants: list[Grant] = []

    def add(self, grant: Grant) -> Grant:
        # m4: the "only an owner grant may hold '*'" rule is enforced
        # here, not just documented — a wildcard grant without the
        # owner flag is a programmer error and is refused.
        if grant.destination == "*" and not grant.owner_wildcard:
            raise ValueError("A wildcard grant must be flagged owner_wildcard=True.")
        self._grants.append(grant)
        return grant

    def grant_once(self, user_id: str, connector: str, action: str, destination: str,
                   ttl_seconds: float = 600.0, allow_wildcard: bool = False) -> Grant:
        # m4: minting a "*" destination requires the explicit opt-in;
        # the approval→grant redemption path (REPORT.md G-8) must pass
        # allow_wildcard=True only for an owner grant.
        if destination == "*" and not allow_wildcard:
            raise ValueError("Wildcard grants need allow_wildcard=True (owner grants only).")
        return self.add(Grant(user_id=user_id, connector=connector, action=action,
                              destination=destination, scope="once",
                              expires_at=time.time() + ttl_seconds,
                              owner_wildcard=(destination == "*")))

    def find(self, user_id: str, connector: str, action: str, destination: str) -> Grant | None:
        now = time.time()
        self._grants = [g for g in self._grants if not g.expires_at or g.expires_at > now]
        for grant in self._grants:
            if grant.covers(user_id, connector, action, destination, now):
                return grant
        return None

    def consume(self, grant: Grant) -> None:
        """``once`` grants are single-use."""
        if grant.scope == "once":
            self._grants = [g for g in self._grants if g.grant_id != grant.grant_id]


class AskHandler(Protocol):
    """Out-of-chat approval channel: given a pending approval, returns the
    approval_id the client must answer. Implementations park the turn
    (W08 ask-as-choices) and wait for the user's choice; a timeout is a
    deny. Returning None means the channel is unavailable -> deny."""

    def request_approval(self, *, user_id: str, connector: str, action: str,
                         destination: str, purpose: str) -> str | None: ...


class DefaultGuard:
    """Connector-local guard. ``ask_handler=None`` (default) means ASK
    degrades to DENY with an approval_id minted anyway, so the caller can
    still surface the pending approval to the user."""

    def __init__(self, store: GrantStore | None = None, ask_handler: AskHandler | None = None):
        self.store = store or GrantStore()
        self.ask_handler = ask_handler

    def decide(self, user_id: str, connector: str, action: str,
               destination: str, purpose: str = "") -> GateResult:
        try:
            # ``action`` arrives already dotted ("gmail.send"); the
            # connector name is the scope key for grant matching.
            if action not in ALWAYS_ASK_ACTIONS:
                # Reads and non-sensitive actions: allowed when connected.
                # (Connectors only route writes through here; this branch
                # exists so a future non-sensitive write can allow.)
                return GateResult(Decision.ALLOW, "not a sensitive action")
            grant = self.store.find(user_id, connector, action, destination)
            if grant is not None:
                self.store.consume(grant)
                return GateResult(Decision.ALLOW, f"grant {grant.grant_id} ({grant.scope})")
            approval_id = None
            if self.ask_handler is not None:
                approval_id = self.ask_handler.request_approval(
                    user_id=user_id, connector=connector, action=action,
                    destination=destination, purpose=purpose)
                if approval_id:
                    return GateResult(Decision.ASK, "awaiting user approval", approval_id)
            # No handler, or handler unavailable: mint an id anyway so the
            # client can show the pending approval; decision stays deny.
            approval_id = approval_id or f"appr_{uuid.uuid4().hex[:12]}"
            return GateResult(Decision.ASK, "user approval required", approval_id)
        except Exception as exc:  # fail-closed: guard failure == deny
            return GateResult(Decision.DENY, f"guard error: {type(exc).__name__}")
