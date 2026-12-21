"""Channel adapters — WhatsApp + Selena chat. STAGING ONLY.

Design: both channels funnel into FlowEngine.handle_message(). The only
difference is the transport. In staging, transports record to an in-memory
outbox and send NOTHING to any real person.

Live sending is impossible by construction here: LiveTransport.send()
raises RuntimeError unconditionally, and there is no environment flag or
config that enables it. Enabling live messaging requires a code change +
deploy protocol + a separate owner deploy order.
"""
from __future__ import annotations

from .flow_engine import FlowEngine

CHANNELS = ("whatsapp", "selena_chat")


class StagingTransport:
    """Records what WOULD be sent. Sends nothing to anyone."""

    def __init__(self) -> None:
        self.outbox: list[dict] = []

    def send(self, channel: str, user_id: str, text: str) -> dict:
        record = {"channel": channel, "user_id": user_id, "text": text,
                  "transport": "staging", "sent": False}
        self.outbox.append(record)
        return record


class LiveTransport:
    """Live transport — deliberately disabled in staging."""

    def send(self, channel: str, user_id: str, text: str):
        raise RuntimeError(
            "LIVE messaging is disabled in staging. Live sends require a "
            "code change, the deploy protocol, and a separate owner deploy "
            "order. Refusing to send to %s/%s." % (channel, user_id)
        )


class ChannelAdapter:
    """One adapter for both channels: receive -> engine -> staging outbox."""

    def __init__(self, engine: FlowEngine | None = None,
                 transport: StagingTransport | None = None) -> None:
        self.engine = engine or FlowEngine()
        self.transport = transport or StagingTransport()

    def receive(self, channel: str, user_id: str, text: str) -> dict:
        """Handle one inbound message; returns the engine result."""
        if channel not in CHANNELS:
            raise ValueError(f"unknown channel: {channel}")
        result = self.engine.handle_message(channel, user_id, text)
        self.transport.send(channel, user_id, result["reply"])
        return result
