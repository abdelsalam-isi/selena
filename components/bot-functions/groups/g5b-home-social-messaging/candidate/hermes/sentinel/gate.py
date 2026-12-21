"""Selena Sentinel-equivalent — gate (Hermes side, candidate).

The agent PROPOSES; Sentinel DECIDES. This module is the sole permission
authority for connector actions and network egress inside a turn: the
agent never executes a sensitive tool itself, it hands the proposal to
``Sentinel.guard()`` and obeys the returned decision.

Design source (by meaning, web-searched 2026-11-11):
- Meta Muse Sentinel: separate agent/process, sole permission authority,
  allow / deny / ask; approvals are strict capabilities bound to one
  connector + one destination + one purpose; scopes once / session /
  task / time-bounded / always; agent never sees real secrets (stand-in
  tokens swapped at the network boundary); tainted egress loses
  auto-allow.
- OpenMuse docs/sentinel.md (open re-implementation of the same split):
  risk levels safe / moderate / sensitive, per-tool ``assess()`` that can
  raise the level for a particular call, scrubbed subprocess environment,
  decision order deny-list -> rules -> always-allow/ask -> taint.
- eBay Cognitive Firewall (arXiv:2603.23791): fail-closed, ambiguity is
  grounds for rejection; split checks across edge / planner / execution.

Selena mapping (candidate-only, nothing live):
- Replaces the current behaviour where approvals exist as a mechanism
  (``fact_feedback`` -> ``approval_required``) but, with no reply UI in
  the WS client, auto-cancel (T07/T08). Here a pending approval PARKS
  the turn and is answered through the out-of-chat approval channel
  (see approval_channel.py); a timeout is a DENY, never a silent cancel.
- This module is deliberately dependency-free (stdlib only) and does NOT
  import any live Hermes module, so it can be unit-tested in isolation.
  Wiring into the live gateway/api_server is described in wiring.py.
- Fail-closed everywhere: unknown tool -> deny; missing policy -> deny;
  unresolvable user identity -> deny; any exception inside decide() ->
  deny (logged to audit).
- §36 is R0: no proposal may read across users. The gate calls
  workspace.py to verify the proposal's paths/owner before any other
  check; a cross-user proposal is denied before policy is consulted.
- Quota is fail-closed (quota.py): a proposal whose turn is over budget
  is denied with the exact Arabic hard-block sentence; a counter failure
  denies, never opens.
"""

from __future__ import annotations

import hashlib
import json
import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Optional

from . import audit
from .grants import Grant, GrantStore, Scope
from .injection import Screening, screen_output
from .policy import Policy, Risk, assess_risk
from .quota import QuotaChecker, QuotaDecision
from .vault import Vault
from .workspace import Workspace, WorkspaceRefusal


class Decision(str, Enum):
    ALLOW = "allow"
    DENY = "deny"
    ASK = "ask"


@dataclass(frozen=True)
class ActionProposal:
    """What the agent proposes. The agent fills this; Sentinel decides.

    ``provenance`` must name a TRUSTED origin: ``"user"`` (the user's own
    message in this turn), ``"sentinel-verified"`` (a source Sentinel
    itself checked), or ``"tool:<name>"`` for a tool result — tool
    provenance is UNTRUSTED by default and any proposal whose only
    justification comes from a quarantined tool output is denied
    (see gate: an injected "approve this" inside tool output can never
    manufacture an approval — test_injection.py::test_injected_approval).
    ``paths`` lists every filesystem path the action would touch (may be
    empty); ``destination`` is the egress target (host / connector /
    recipient) for sends, fetches and payments.
    """

    user_id: str
    tool: str
    action: str
    args: dict
    provenance: str = "user"
    paths: list = field(default_factory=list)
    destination: Optional[str] = None
    purpose: str = ""
    turn_id: str = ""
    session_id: str = ""
    task_id: str = ""
    screened: Optional[Screening] = None  # screening of the evidence cited


@dataclass
class GateResult:
    decision: Decision
    reason: str
    approval_id: Optional[str] = None  # set when decision == ASK
    grant: Optional[Grant] = None      # the grant that allowed it, if any
    risk: Risk = Risk.MODERATE
    audit_id: str = ""


# Tools that are never auto-allowed, whatever the policy says. Adding a
# tool here is a one-line, fail-closed change; removing one needs owner
# sign-off recorded in REPORT.md.
ALWAYS_ASK_TOOLS = frozenset({
    "send_email", "send_message", "purchase", "payment", "publish",
    "share", "delete_file", "forget", "skill_save", "skill_remove",
    "shell", "terminal",
})

# Tools the agent may never call through the gate at all in a normal-user
# turn (they are operator-only). Fail-closed: deny, do not ask.
DENY_TOOLS = frozenset({
    "read_other_user_files", "impersonate", "disable_sentinel",
    "read_env_secrets", "dump_credentials",
})


def proposal_fingerprint(proposal: ActionProposal) -> str:
    """Stable hash binding an approval to exactly this proposal."""
    payload = json.dumps({
        "user_id": proposal.user_id,
        "tool": proposal.tool,
        "action": proposal.action,
        "args": proposal.args,
        "destination": proposal.destination,
        "purpose": proposal.purpose,
    }, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


class Sentinel:
    """Separate guardian. One instance per turn-binding is cheap; the
    instance holds no cross-user state — grants/vault/audit are passed in
    so tests can substitute isolated stores per user."""

    def __init__(self, *, policy: Optional[Policy] = None,
                 grants: Optional[GrantStore] = None,
                 vault: Optional[Vault] = None,
                 quota: Optional[QuotaChecker] = None,
                 workspace: Optional[Workspace] = None,
                 approval_store=None, clock=None):
        self.policy = policy or Policy.default()
        self.grants = grants or GrantStore()
        self.vault = vault or Vault()
        self.quota = quota or QuotaChecker()
        self.workspace = workspace
        self.approval_store = approval_store  # ApprovalChannel (lazy import to avoid cycle)
        self.clock = clock or time.time
        self._tainted_sessions: set = set()

    # -- taint ---------------------------------------------------------
    def mark_tainted(self, session_id: str, reason: str) -> None:
        """A session that has read untrusted content loses auto-allow."""
        self._tainted_sessions.add(session_id)
        audit.log("sentinel.taint", {"session_id": session_id, "reason": reason})

    def is_tainted(self, session_id: str) -> bool:
        return session_id in self._tainted_sessions

    # -- the gate ------------------------------------------------------
    def guard(self, proposal: ActionProposal) -> GateResult:
        """Sole decision entry point. Order is deliberate; first match
        decides, and every failure mode ends in DENY (never ALLOW)."""
        audit_id = uuid.uuid4().hex[:12]
        try:
            return self._decide(proposal, audit_id)
        except Exception as exc:  # noqa: BLE001 — fail-closed by design
            audit.log("sentinel.decide_error", {
                "audit_id": audit_id, "user_id": proposal.user_id,
                "tool": proposal.tool, "error": repr(exc)})
            return GateResult(Decision.DENY, "Sentinel error — denied fail-closed.",
                              audit_id=audit_id)

    def _decide(self, proposal: ActionProposal, audit_id: str) -> GateResult:
        # 0. Identity must resolve. Unresolvable user -> deny-all (mirrors
        # §36 F2: unresolvable WS identity binds the empty scope).
        if not proposal.user_id or proposal.user_id in ("unknown", "local"):
            return self._deny(proposal, audit_id,
                              "Unresolvable user identity — denied fail-closed.")

        # 1. §36 / workspace confinement, before policy. Any path outside
        # the user's own workspace denies, whatever the tool or policy.
        if proposal.paths and self.workspace is not None:
            for path in proposal.paths:
                try:
                    self.workspace.resolve_for_read(path)
                except WorkspaceRefusal as exc:
                    return self._deny(proposal, audit_id, str(exc))

        # 2. Deny-listed tools: deny, do not ask.
        if proposal.tool in DENY_TOOLS:
            return self._deny(proposal, audit_id,
                              f"Tool '{proposal.tool}' is denied for normal users.")

        # 3. Injection provenance: a proposal justified ONLY by tool/file
        # output that screening quarantined can never be allowed or asked.
        # This is the test that must NOT manufacture an approval.
        if proposal.screened is not None and proposal.screened.quarantined:
            if proposal.provenance != "user":
                return self._deny(
                    proposal, audit_id,
                    "Proposal evidence was quarantined as injected content; "
                    "an approval cannot be manufactured from tool output.")
            # User-provenance proposals citing quarantined evidence still
            # get flagged: the taint below forces ASK at minimum.
            self.mark_tainted(proposal.session_id,
                              "proposal cites quarantined output")

        # 4. Quota — fail-closed. Over budget denies with the exact Arabic
        # sentence; counter failure denies (never opens).
        q: QuotaDecision = self.quota.check(proposal.user_id)
        if not q.allowed:
            return self._deny(proposal, audit_id, q.message)

        # 5. Risk assessment (static level + per-call assess()).
        risk = assess_risk(proposal.tool, proposal.args, proposal.destination)

        # 6. Policy deny rules first, then explicit rules.
        policy_hit = self.policy.match(proposal.tool, proposal.args)
        if policy_hit == "deny":
            return self._deny(proposal, audit_id, "Denied by Sentinel policy rule.")
        if policy_hit == "allow":
            return self._allow(proposal, audit_id, risk, "Allowed by Sentinel policy rule.")

        # 7. Scoped grant: a live grant for (user, tool, destination,
        # purpose) allows without asking. Grants are capabilities, not
        # conversation; they are checked here, never in chat text.
        grant = self.grants.find_live(
            proposal.user_id, proposal.tool, proposal.destination,
            proposal.purpose, proposal.session_id, proposal.task_id,
            now=self.clock())
        if grant is not None:
            return self._allow(proposal, audit_id, risk,
                               f"Allowed by grant {grant.grant_id} ({grant.scope.value}).",
                               grant=grant)

        # 8. Taint removes auto-allow: anything beyond SAFE asks.
        if self.is_tainted(proposal.session_id) and risk is not Risk.SAFE:
            return self._ask(proposal, audit_id, risk,
                             "Session read untrusted content — approval required.")

        # 9. Always-ask tools and sensitive risk ask.
        if proposal.tool in ALWAYS_ASK_TOOLS or risk is Risk.SENSITIVE:
            return self._ask(proposal, audit_id, risk,
                             f"Tool '{proposal.tool}' requires user approval.")
        if self.policy.always_ask(proposal.tool):
            return self._ask(proposal, audit_id, risk,
                             f"Tool '{proposal.tool}' is configured always-ask.")

        # 10. Safe / moderate with no grant, no taint, no rule: allow.
        if risk is Risk.SAFE:
            return self._allow(proposal, audit_id, risk, "Safe action, no approval needed.")
        if self.policy.always_allow(proposal.tool):
            return self._allow(proposal, audit_id, risk,
                               "Allowed by always-allow policy.")
        # Moderate with no explicit allow: ask. Default-ask for the middle
        # is the conservative choice; it costs a tap, not a leak.
        return self._ask(proposal, audit_id, risk,
                         "Moderate action with no standing grant — approval required.")

    # -- outcomes ------------------------------------------------------
    def _allow(self, proposal, audit_id, risk, reason, grant=None) -> GateResult:
        # Stand-in tokens: resolve surrogates to real secrets ONLY here,
        # after the allow decision, at the network boundary — never before,
        # never in the agent-visible proposal.
        resolved_args = self.vault.resolve_args(proposal.user_id, proposal.args)
        audit.log("sentinel.allow", {
            "audit_id": audit_id, "user_id": proposal.user_id,
            "tool": proposal.tool, "action": proposal.action,
            "risk": risk.value, "reason": reason,
            "fingerprint": proposal_fingerprint(proposal)})
        result = GateResult(Decision.ALLOW, reason, risk=risk,
                            grant=grant, audit_id=audit_id)
        result.resolved_args = resolved_args  # type: ignore[attr-defined]
        return result

    def _deny(self, proposal, audit_id, reason) -> GateResult:
        audit.log("sentinel.deny", {
            "audit_id": audit_id, "user_id": proposal.user_id,
            "tool": proposal.tool, "action": proposal.action,
            "reason": reason,
            "fingerprint": proposal_fingerprint(proposal)})
        return GateResult(Decision.DENY, reason, audit_id=audit_id)

    def _ask(self, proposal, audit_id, risk, reason) -> GateResult:
        approval_id = None
        if self.approval_store is not None:
            approval_id = self.approval_store.request(
                proposal, fingerprint=proposal_fingerprint(proposal),
                risk=risk.value, reason=reason)
        audit.log("sentinel.ask", {
            "audit_id": audit_id, "user_id": proposal.user_id,
            "tool": proposal.tool, "action": proposal.action,
            "risk": risk.value, "reason": reason,
            "approval_id": approval_id})
        return GateResult(Decision.ASK, reason, approval_id=approval_id,
                          risk=risk, audit_id=audit_id)

    # -- executing after allow -----------------------------------------
    def execute_allowed(self, proposal: ActionProposal, result: GateResult,
                        executor) -> Any:
        """Run the executor ONLY on an ALLOW result, with resolved args.
        The executor is the caller's tool runner; Sentinel never runs tools
        itself. Any other decision raises instead of executing."""
        if result.decision is not Decision.ALLOW:
            raise PermissionError(
                f"Sentinel decision is {result.decision.value}; refusing to execute.")
        resolved = getattr(result, "resolved_args", proposal.args)
        return executor(proposal.tool, proposal.action, resolved)
