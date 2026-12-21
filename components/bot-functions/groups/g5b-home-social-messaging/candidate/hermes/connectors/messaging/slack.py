"""Slack connector (Hermes side, candidate).

Provider API: Slack Web API — ``slack.com/api/chat.postMessage`` and
``conversations.list``. Bot token (``xoxb-…``) per workspace, vault
surrogate ``slack``. Slack has no 24 h window, but the same
approval-only rule applies: posting as the user's bot is an outbound
action, so the only caller is ``send_gate.OutboundSendGate``.
"""

from __future__ import annotations

from dataclasses import dataclass

from connectors.base import BaseConnector, Response
from connectors.messaging.whatsapp import SendNotApproved

API = "https://slack.com/api"


@dataclass
class SlackConnector(BaseConnector):
    provider: str = "slack"
    credential_name: str = "slack"

    def list_channels(self, user_id: str, *, limit: int = 100) -> Response:
        self._check_user(user_id)
        return self._call(
            "GET", "%s/conversations.list?limit=%d&exclude_archived=true"
            % (API, limit), headers=self._auth_headers())

    def post_message(self, user_id: str, channel: str, *, text: str,
                     approval_id: str | None = None) -> Response:
        self._check_user(user_id)
        if not approval_id:
            raise SendNotApproved(
                "Slack post requires a settled Sentinel approval id")
        if not text.strip():
            return Response(ok=False, error="message must not be empty",
                            provenance="stub")
        return self._call("POST", API + "/chat.postMessage",
                          headers=self._auth_headers(),
                          body={"channel": channel, "text": text})

    def api_surface(self) -> dict:
        return {
            "provider": "Slack Web API (slack.com/api)",
            "methods": {
                "list_channels": "GET /conversations.list",
                "post_message": "POST /chat.postMessage — APPROVAL-ONLY",
            },
            "auth": "per-workspace bot token, vault surrogate 'slack'",
            "sandbox": "Slack sandbox org / test workspace (owner decision)",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: a Slack app installed in a test workspace (owner "
                "decision: which workspace)",
                "credential: bot token in the vault",
                "verification: list_channels + a post to a test channel with "
                "approval; cross-user refusal proof",
            ],
        }
