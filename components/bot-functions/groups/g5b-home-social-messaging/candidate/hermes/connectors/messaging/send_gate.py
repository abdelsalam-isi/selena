"""Outbound send gate (Hermes side, candidate).

THE single send path for function 25. There is no other way to send a
message to a third party from Selena: every provider connector's
``send``/``post_message`` refuses calls without a settled approval id,
and this gate is the only code that produces one.

Flow:
1. ``propose()`` — the agent proposes a send (channel, recipient,
   body, purpose, turn/session/task ids). Policy pre-checks run FIRST
   (opt-in, window/template rules on the provider connector). A policy
   failure means the send is never proposed to the user.
2. An approval request is opened on the Sentinel approval channel.
   Fingerprint = hash(channel, recipient, template, template_params,
   body) — re-proposing the identical send while one is pending reuses
   the pending approval, never spams the user (approval_channel
   behaviour). The template_params are part of the fingerprint: the
   same template with different params is a different send.
3. The turn PARKS. Only the user settling the approval through the
   out-of-chat channel (``ApprovalChannel.respond``) can continue it.
   Chat text saying "yes" settles nothing. Expiry is a DENY.
4. ``execute()`` — called only after the approval is APPROVED: it
   verifies the live grant (once/session/task scope, bound to this
   exact recipient + purpose), then BINDS the approval to the
   conversation — the approval's channel, recipient and purpose must
   match the conversation it is executed against, and the exact send
   args stashed by propose() must belong to that same conversation.
   An approval for send X can never execute send Y (fix-round §C1).
   Only then does it re-check policy, resolve the vault credential
   at the boundary, send ONCE with an idempotency key, and record the
   conversation in the follow-up tracker.
5. Any ``execute()`` without an APPROVED approval raises
   :class:`SendNotApproved`. There is no fallback, no auto-allow, no
   "trusted sender" shortcut.

``ApprovalChannel`` and ``GrantStore`` are the de-linked W23 copies in
``candidate/hermes/sentinel/``.
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass, field
from typing import Optional

from connectors.base import IsolationViolation
from connectors.messaging.followup import FollowUpTracker
from connectors.messaging.whatsapp import SendNotApproved
from sentinel.approval_channel import ApprovalChannel, ApprovalState
from sentinel.gate import ActionProposal
from sentinel.grants import Scope


@dataclass
class SendProposal:
    user_id: str
    channel: str             # whatsapp | messenger | slack
    recipient: str           # phone / PSID / channel id
    body: str                # exact message text (or template name + params)
    purpose: str             # why, in the user's words
    template: Optional[str] = None
    template_params: Optional[list] = None
    # Messenger only: an approved MESSAGE_TAG lets a send go out
    # outside the 24 h window (m11). None = plain RESPONSE (window
    # required). Carried through the approval stash like the body.
    message_tag: Optional[str] = None
    turn_id: str = ""
    session_id: str = ""
    task_id: str = ""


@dataclass
class OutboundSendGate:
    """Owns the approval-gated send flow for one deployment.

    ``connectors`` maps channel -> provider connector instance
    (whatsapp/messenger/slack). ``approvals`` is the Sentinel approval
    channel; ``tracker`` is the follow-up tracker.
    """
    connectors: dict = field(default_factory=dict)
    approvals: ApprovalChannel = field(default_factory=ApprovalChannel)
    tracker: FollowUpTracker = field(default_factory=FollowUpTracker)

    def propose(self, proposal: SendProposal) -> dict:
        """Policy first, approval second. Returns the approval id the
        user must settle, plus the tracked conversation id."""
        connector = self.connectors.get(proposal.channel)
        if connector is None:
            raise ValueError("unknown channel %r" % proposal.channel)
        # 1. Policy pre-check (opt-in / window / template). Raises on
        #    failure — the send is never shown to the user.
        if proposal.channel == "whatsapp":
            connector.check_sendable(
                proposal.user_id, proposal.recipient,
                template=proposal.template)
        elif proposal.channel == "messenger":
            # Opt-in + 24 h window, enforced before proposing (m11).
            # A MESSAGE_TAG, when supplied, is the outside-window path.
            connector.check_sendable(proposal.user_id, proposal.recipient,
                                     message_tag=proposal.message_tag)
        # 2. Fingerprint binds the approval to exactly this send. It
        #    is computed BEFORE the conversation is tracked, so an
        #    identical re-proposal can reuse the whole parked turn
        #    (approval + conversation + stashed args) instead of
        #    orphaning the first conversation: re-proposing must never
        #    overwrite the stash with a second conversation id while
        #    the first one still holds the approval (C1).
        params_json = json.dumps(list(proposal.template_params or []),
                                 sort_keys=True, ensure_ascii=False,
                                 default=str)
        fingerprint = hashlib.sha256(
            ("%s|%s|%s|%s|%s" % (proposal.channel, proposal.recipient,
                                 proposal.template or "", proposal.body,
                                 params_json)
             ).encode()).hexdigest()[:32]
        for pending in self.approvals.pending_for_user(proposal.user_id):
            if pending.fingerprint == fingerprint:
                stashed = _PROPOSAL_ARGS.get(pending.approval_id)
                if stashed is not None:
                    return {"approval_id": pending.approval_id,
                            "conversation_id": stashed["conversation_id"],
                            "state": "parked — waiting for the user's "
                                     "approval"}
                break  # stash evicted: fall through and re-stash below
        # 3. Track the conversation before the approval exists, so the
        #    outcome is followed up even if the user denies (denied =
        #    recorded, not dropped).
        conv = self.tracker.start(
            proposal.user_id, proposal.channel, proposal.recipient,
            purpose=proposal.purpose)
        # 4. Open the approval.
        action = ActionProposal(
            user_id=proposal.user_id, tool="send_message",
            action="send_%s" % proposal.channel,
            args={"channel": proposal.channel,
                  "recipient": proposal.recipient,
                  "body": proposal.body,
                  "template": proposal.template or "",
                  "template_params": list(proposal.template_params or [])},
            destination=proposal.recipient, purpose=proposal.purpose,
            turn_id=proposal.turn_id, session_id=proposal.session_id,
            task_id=proposal.task_id)
        approval_id = self.approvals.request(
            action, fingerprint=fingerprint,
            risk="sensitive: outbound message from the user's account to "
                 "a third party",
            reason="Selena will send this message as you. Approve only if "
                   "the recipient and wording are exactly right.")
        # The exact send args are the approval's authority: stash them
        # under the approval id so execute() can only send what was
        # approved — never caller-supplied text. The stash also records
        # the channel / recipient / purpose / conversation the approval
        # was proposed for, so execute() can bind the approval to the
        # conversation (C1). Stale entries are evicted (m6) — see
        # _evict_stale_proposal_args.
        _evict_stale_proposal_args()
        _PROPOSAL_ARGS[approval_id] = {
            "at": time.time(),
            "channel": proposal.channel,
            "recipient": proposal.recipient,
            "purpose": proposal.purpose,
            "conversation_id": conv.conversation_id,
            "text": proposal.body,
            "template": proposal.template,
            "template_params": proposal.template_params,
            "message_tag": proposal.message_tag,
        }
        return {"approval_id": approval_id,
                "conversation_id": conv.conversation_id,
                "state": "parked — waiting for the user's approval"}

    def execute(self, user_id: str, approval_id: str,
                conversation_id: str, *, now: Optional[float] = None) -> dict:
        """Send after approval. Fails closed on every wrong state.

        Binding (§C1): the approval must match the conversation on
        channel, recipient AND purpose — checked against BOTH the
        approval record (action/destination/purpose) and the stashed
        propose() args (channel/recipient/purpose/conversation_id).
        Any mismatch raises SendNotApproved BEFORE any provider call
        and WITHOUT consuming the grant, so the correct execute can
        still run afterwards."""
        now = now if now is not None else time.time()
        _evict_stale_proposal_args(now)
        req = self.approvals.get(user_id, approval_id)
        if req is None:
            raise SendNotApproved("no approval %r for this user" % approval_id)
        if req.state is not ApprovalState.APPROVED:
            raise SendNotApproved(
                "approval %s is %s — send refused (fail closed)"
                % (approval_id, req.state.value))
        # The approval binds tool + destination + purpose; verify the
        # grant the approval created is live for this exact send.
        grant = self.approvals.grants.find_live(
            user_id, req.tool, req.destination, req.purpose,
            session_id=req.session_id, task_id=req.task_id, now=now)
        if grant is None:
            raise SendNotApproved(
                "no live grant for this approval — send refused")
        try:
            conv = self.tracker.get(user_id, conversation_id)
        except (KeyError, IsolationViolation) as e:
            raise SendNotApproved(
                "no conversation %r for this user — send refused (%s)"
                % (conversation_id, e))
        # -- C1 binding: approval vs conversation ---------------------
        # The approval's action is "send_<channel>"; its destination is
        # the recipient and its purpose is the stated purpose. All three
        # must agree with the conversation, or this approval authorises
        # a different send than the one being executed.
        approved_channel = (req.action[len("send_"):]
                            if req.action.startswith("send_") else None)
        if (conv.channel != approved_channel
                or conv.recipient != req.destination
                or conv.purpose != req.purpose):
            raise SendNotApproved(
                "approval %s is for %s to %s (%r) but conversation %s is "
                "%s to %s (%r) — approval does not authorise this send"
                % (approval_id, approved_channel, req.destination,
                   req.purpose, conversation_id, conv.channel,
                   conv.recipient, conv.purpose))
        # The stashed propose() args must belong to this same
        # conversation. An approval with no stashed args (not created
        # by this gate's propose()) has nothing it may send.
        args = self._args_for(req)
        if (not args
                or args.get("conversation_id") != conversation_id
                or args.get("channel") != conv.channel
                or args.get("recipient") != conv.recipient
                or args.get("purpose") != conv.purpose):
            raise SendNotApproved(
                "no stashed send args matching approval %s + conversation "
                "%s — send refused" % (approval_id, conversation_id))
        connector = self.connectors.get(conv.channel)
        if connector is None:
            raise SendNotApproved(
                "no connector for channel %r — send refused" % conv.channel)
        # Re-derive the exact send args from the approval record, not
        # from any caller-supplied text: the approval is the authority.
        if conv.channel == "whatsapp":
            resp = connector.send(
                user_id, conv.recipient, text=args.get("text"),
                template=args.get("template") or None,
                template_params=args.get("template_params"),
                approval_id=approval_id)
        elif conv.channel == "messenger":
            resp = connector.send(
                user_id, conv.recipient, text=args.get("text"),
                approval_id=approval_id,
                message_tag=args.get("message_tag"))
        elif conv.channel == "slack":
            resp = connector.post_message(
                user_id, conv.recipient, text=args.get("text"),
                approval_id=approval_id)
        else:
            raise ValueError("unknown channel %r" % conv.channel)
        if not resp.ok:
            return {"ok": False, "error": resp.error,
                    "conversation_id": conversation_id,
                    "approval_id": approval_id}
        # Consume the once-grant (find_live already accounts for uses;
        # record the use explicitly so a ONCE grant cannot fire twice).
        grant.uses += 1
        # The send happened: the stashed args are spent, not retained
        # (m6 — nothing lingers for the process lifetime).
        _PROPOSAL_ARGS.pop(approval_id, None)
        message_id = None
        if isinstance(resp.data, dict):
            message_id = (resp.data.get("messages") or [{}])[0].get("id") \
                or resp.data.get("message_id") or resp.data.get("ts")
        self.tracker.mark_sent(user_id, conversation_id,
                               sent_message_id=str(message_id or ""),
                               thread_id=self._thread_of(conv, resp))
        # The provider accepted the send — that Response is the
        # delivery ack, so SENT → AWAITING_REPLY (m3).
        self.tracker.mark_acknowledged(user_id, conversation_id)
        return {"ok": True, "conversation_id": conversation_id,
                "approval_id": approval_id, "message_id": message_id,
                "state": "awaiting_reply",
                "provenance": resp.provenance}

    # -- helpers ---------------------------------------------------------
    @staticmethod
    def _args_for(req) -> dict:
        """Exact send args stashed by propose() under the approval id.
        Empty when the approval did not come from this gate — execute()
        then sends nothing (it refuses first: an approval with no
        stashed args authorises no send)."""
        entry = _PROPOSAL_ARGS.get(req.approval_id, {})
        return {k: v for k, v in entry.items()
                if k not in ("at",)}

    @staticmethod
    def _thread_of(conv, resp) -> Optional[str]:
        if isinstance(resp.data, dict):
            return resp.data.get("thread_id") or resp.data.get("channel")
        return None


# Side table: approval_id -> exact send args, written by propose(),
# read by execute(). Kept in this module (not on the request) so the
# approval record itself never carries a full message body into logs.
# Entries are evicted, not kept for the process lifetime (m6): spent on
# a successful execute, and swept when older than the approval TTL.
_PROPOSAL_ARGS: dict = {}
_PROPOSAL_TTL_SECONDS = 600.0  # matches ApprovalChannel.ttl_seconds


def _evict_stale_proposal_args(now: Optional[float] = None) -> int:
    """Drop stashed send args older than the approval TTL — a parked
    turn that never executes must not leave its message body in memory
    forever. Returns the number evicted."""
    now = now if now is not None else time.time()
    stale = [aid for aid, entry in _PROPOSAL_ARGS.items()
             if now - entry.get("at", 0) > _PROPOSAL_TTL_SECONDS]
    for aid in stale:
        _PROPOSAL_ARGS.pop(aid, None)
    return len(stale)
