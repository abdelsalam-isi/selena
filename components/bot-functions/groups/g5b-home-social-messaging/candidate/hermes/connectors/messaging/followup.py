"""Conversation follow-up tracking (Hermes side, candidate).

Function 25's second half: when Selena messages someone on the user's
behalf, the delegation does not end at the send. The conversation is
tracked until it has a result — a reply, a resolution, or an expiry.

State machine (terminal states are final; expiry is a terminal outcome,
never a silent drop):

    pending → sent → awaiting_reply → replied → resolved
                     ↘ expired (no reply within the window)
    awaiting_reply → expired   (same)
    replied → resolved (agent/user marks the outcome, with a summary)

Inbound replies arrive through ``ingest_inbound`` (the webhook handler
calls this after verifying the provider signature — signature
verification itself is deploy wiring, not this module). A reply is
matched to the open conversation by (channel, thread id); an unmatched
reply is recorded as ``unmatched`` and returned, never silently dropped.

Every record is scoped to one user; ``list_for_user`` cannot return
another user's conversations (``_check_user`` fails closed).
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from connectors.base import validate_user_id


class ConvState(str, Enum):
    PENDING = "pending"            # proposed, not yet sent
    SENT = "sent"                  # sent, awaiting provider delivery ack
    AWAITING_REPLY = "awaiting_reply"
    REPLIED = "replied"            # at least one inbound reply recorded
    RESOLVED = "resolved"          # outcome recorded
    EXPIRED = "expired"            # no reply within reply_window_seconds


@dataclass
class DelegatedConversation:
    conversation_id: str
    user_id: str
    channel: str                   # whatsapp | messenger | slack
    recipient: str                 # phone / PSID / channel id
    purpose: str                   # why Selena messaged them (user's words)
    sent_message_id: Optional[str] = None
    thread_id: Optional[str] = None   # provider thread/conversation id
    state: ConvState = ConvState.PENDING
    created_at: float = 0.0
    sent_at: Optional[float] = None
    reply_window_seconds: float = 48 * 3600
    expires_at: Optional[float] = None
    replies: list = field(default_factory=list)  # {at, text, sender}
    outcome: Optional[str] = None  # outcome summary recorded at resolve
    resolved_at: Optional[float] = None


@dataclass
class FollowUpTracker:
    """In-memory tracker. Deploy: per-user workspace store."""
    _conversations: dict = field(default_factory=dict, repr=False)  # id -> record (carries message text)
    _unmatched: list = field(default_factory=list, repr=False)  # inbound replies, kept

    def start(self, user_id: str, channel: str, recipient: str, *,
              purpose: str, thread_id: Optional[str] = None,
              reply_window_seconds: float = 48 * 3600,
              now: Optional[float] = None) -> DelegatedConversation:
        self._require_user(user_id)
        now = now if now is not None else time.time()
        conv = DelegatedConversation(
            conversation_id="conv_" + uuid.uuid4().hex[:16],
            user_id=user_id, channel=channel, recipient=recipient,
            purpose=purpose, thread_id=thread_id,
            created_at=now, reply_window_seconds=reply_window_seconds,
            expires_at=now + reply_window_seconds)
        self._conversations[conv.conversation_id] = conv
        return conv

    def mark_sent(self, user_id: str, conversation_id: str, *,
                  sent_message_id: str, thread_id: Optional[str] = None,
                  now: Optional[float] = None) -> DelegatedConversation:
        """PENDING → SENT: the provider accepted the send. SENT is a
        real state now (m3 — it used to be skipped straight to
        AWAITING_REPLY): the conversation leaves SENT only when the
        provider delivery ack is recorded via mark_acknowledged, or
        when it expires / a reply arrives."""
        conv = self._get(user_id, conversation_id)
        if conv.state is not ConvState.PENDING:
            raise ValueError("conversation %s is %s, cannot mark sent"
                             % (conversation_id, conv.state.value))
        now = now if now is not None else time.time()
        conv.state = ConvState.SENT
        conv.sent_at = now
        conv.sent_message_id = sent_message_id
        if thread_id:
            conv.thread_id = thread_id
        return conv

    def mark_acknowledged(self, user_id: str, conversation_id: str, *,
                          now: Optional[float] = None) -> DelegatedConversation:
        """SENT → AWAITING_REPLY: the provider's delivery ack for the
        sent message was recorded. The send gate calls this right after
        mark_sent when the provider accepted the send (the Response is
        the ack in this candidate)."""
        conv = self._get(user_id, conversation_id)
        if conv.state is not ConvState.SENT:
            raise ValueError("conversation %s is %s, cannot acknowledge"
                             % (conversation_id, conv.state.value))
        conv.state = ConvState.AWAITING_REPLY
        return conv

    def ingest_inbound(self, user_id: str, channel: str, *,
                       thread_id: Optional[str] = None,
                       sender: str = "", text: str = "",
                       now: Optional[float] = None) -> dict:
        """Record an inbound reply. Matches an open conversation by
        (channel, thread_id). Returns the match result; unmatched replies
        are kept in ``_unmatched`` for the user to inspect."""
        self._require_user(user_id)
        now = now if now is not None else time.time()
        for conv in self._conversations.values():
            if (conv.user_id == user_id and conv.channel == channel
                    and conv.thread_id and conv.thread_id == thread_id
                    and conv.state in (ConvState.SENT,
                                       ConvState.AWAITING_REPLY,
                                       ConvState.REPLIED)):
                conv.replies.append({"at": now, "text": text, "sender": sender})
                conv.state = ConvState.REPLIED
                return {"matched": True, "conversation_id": conv.conversation_id,
                        "state": conv.state.value}
        entry = {"user_id": user_id, "channel": channel,
                 "thread_id": thread_id, "sender": sender, "text": text,
                 "at": now}
        self._unmatched.append(entry)
        return {"matched": False, "reason": "no open conversation for thread",
                "recorded_as": "unmatched"}

    def resolve(self, user_id: str, conversation_id: str, *,
                outcome: str, now: Optional[float] = None) -> DelegatedConversation:
        conv = self._get(user_id, conversation_id)
        if conv.state not in (ConvState.REPLIED, ConvState.AWAITING_REPLY):
            raise ValueError("conversation %s is %s, cannot resolve"
                             % (conversation_id, conv.state.value))
        now = now if now is not None else time.time()
        conv.state = ConvState.RESOLVED
        conv.outcome = outcome
        conv.resolved_at = now
        return conv

    def sweep_expired(self, user_id: str,
                      now: Optional[float] = None) -> list[str]:
        """Expire open conversations past their window. Expiry is a
        recorded terminal outcome, not a silent drop."""
        self._require_user(user_id)
        now = now if now is not None else time.time()
        expired = []
        for conv in self._conversations.values():
            if (conv.user_id == user_id
                    and conv.state in (ConvState.SENT,
                                       ConvState.AWAITING_REPLY,
                                       ConvState.REPLIED)
                    and conv.expires_at is not None and now > conv.expires_at):
                conv.state = ConvState.EXPIRED
                expired.append(conv.conversation_id)
        return expired

    def get(self, user_id: str, conversation_id: str) -> DelegatedConversation:
        return self._get(user_id, conversation_id)

    def list_for_user(self, user_id: str, *,
                      state: Optional[ConvState] = None) -> list:
        self._require_user(user_id)
        return [c for c in self._conversations.values()
                if c.user_id == user_id
                and (state is None or c.state is state)]

    def unmatched_for_user(self, user_id: str) -> list:
        self._require_user(user_id)
        return [u for u in self._unmatched if u["user_id"] == user_id]

    # -- helpers ---------------------------------------------------------
    def _get(self, user_id: str, conversation_id: str) -> DelegatedConversation:
        self._require_user(user_id)
        conv = self._conversations.get(conversation_id)
        if conv is None or conv.user_id != user_id:
            raise KeyError("no conversation %r for this user"
                           % conversation_id)
        return conv

    @staticmethod
    def _require_user(user_id: str) -> None:
        validate_user_id(user_id)
