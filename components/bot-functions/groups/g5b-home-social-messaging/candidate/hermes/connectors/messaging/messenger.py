"""Messenger connector — OUTBOUND to third parties (Hermes side, candidate).

Provider API: Messenger Platform Send API
(``graph.facebook.com/v21.0/me/messages``), page access token per Page
(vault surrogate ``messenger``). Same approval-only rule as WhatsApp:
the only caller is ``send_gate.OutboundSendGate``; direct sends without
a settled approval id are refused. 24-hour messaging window IS enforced
(fix-round §m11 — the old code only mirrored it in ``messaging_type``):
inside the window the send is ``RESPONSE``; outside it a send needs an
approved ``MESSAGE_TAG`` (``MESSAGE_TAG`` type), otherwise it is
refused here instead of being rejected by Meta.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from connectors.base import BaseConnector, Response
from connectors.messaging.whatsapp import (OptInMissing, OptInStore,
                                           SendNotApproved)

GRAPH = "https://graph.facebook.com/v21.0"
WINDOW_SECONDS = 24 * 3600


class MessengerWindowClosed(Exception):
    """Outside the 24 h messaging window and no MESSAGE_TAG supplied."""


@dataclass
class MessengerConnector(BaseConnector):
    provider: str = "messenger"
    credential_name: str = "messenger"
    opt_ins: OptInStore = field(default_factory=OptInStore)

    def check_sendable(self, user_id: str, recipient_id: str, *,
                       message_tag: Optional[str] = None,
                       now: Optional[float] = None) -> None:
        """Policy pre-check, mirroring WhatsApp's check_sendable.
        Raises on the first failing rule — the send is never even
        proposed to Sentinel when policy fails: no opt-in, or the 24 h
        window is closed and no approved MESSAGE_TAG was supplied."""
        self._check_user(user_id)
        if not self.opt_ins.has_opt_in(user_id, recipient_id):
            raise OptInMissing(
                "recipient %s has not opted in to Messenger messages"
                % recipient_id)
        if message_tag is None and not self.opt_ins.window_open(
                user_id, recipient_id, now=now):
            raise MessengerWindowClosed(
                "24 h messaging window closed for %s: free-form text is "
                "not allowed; send with an approved MESSAGE_TAG instead"
                % recipient_id)

    def send(self, user_id: str, recipient_id: str, *, text: str,
             approval_id: Optional[str] = None,
             message_tag: Optional[str] = None,
             now: Optional[float] = None) -> Response:
        self._check_user(user_id)
        if not approval_id:
            raise SendNotApproved(
                "Messenger send requires a settled Sentinel approval id")
        if not self.opt_ins.has_opt_in(user_id, recipient_id):
            return Response(ok=False, error=(
                "recipient %s has not opted in to Messenger messages"
                % recipient_id), provenance="stub")
        if not text.strip():
            return Response(ok=False, error="message must not be empty",
                            provenance="stub")
        # Window enforcement (m11): outside the window only a tagged
        # message may go out — a plain RESPONSE would be rejected by
        # Meta, so refuse it here instead of sending it.
        if message_tag is None and not self.opt_ins.window_open(
                user_id, recipient_id, now=now):
            return Response(ok=False, error=(
                "24 h messaging window closed for %s: send with an "
                "approved MESSAGE_TAG instead of RESPONSE" % recipient_id),
                provenance="stub")
        if message_tag:
            body = {"recipient": {"id": recipient_id},
                    "messaging_type": "MESSAGE_TAG",
                    "message": {"text": text}, "tag": message_tag}
        else:
            body = {"recipient": {"id": recipient_id},
                    "messaging_type": "RESPONSE",
                    "message": {"text": text}}
        return self._call("POST", GRAPH + "/me/messages",
                          headers=self._auth_headers(), body=body)

    def api_surface(self) -> dict:
        return {
            "provider": "Messenger Platform Send API v21.0",
            "methods": {
                "send": "POST /me/messages — APPROVAL-ONLY",
            },
            "auth": "per-user Page access token, vault surrogate 'messenger'",
            "sandbox": "Meta test users / test Page",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: a Facebook Page with Messenger enabled (owner "
                "decision: which Page)",
                "credential: Page access token in the vault",
                "verification: send to a test user inside the window; "
                "cross-user refusal proof",
            ],
        }
