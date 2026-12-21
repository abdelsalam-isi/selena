"""Flow engine — one entry point for every channel.

handle_message(channel, user_id, text) -> result dict:
  {reply, intent, confidence, action: "answer" | "escalate",
   escalation_id (only when escalated),
   static_intent (only when a greeting/thanks was answered in the same
   message as a substantive question)}

Rules (in order):
1. Score ALL intents. A content intent at/above threshold is served
   (verified KB answer / placeholder escalate / unknown escalate).
2. A content intent present but BELOW threshold is still escalated
   (low_confidence) — a greeting/thanks in the same message must NEVER
   swallow a real question (fix round 2026-11-17, M1). The static reply
   is answered AND the question is queued, in one combined reply.
3. Static intents (greeting/thanks) at/above STATIC_THRESHOLD answer
   directly when no content intent is present.
4. Verified KB entry for the intent -> answer from the KB.
5. Placeholder KB entry for the intent -> honest "no confirmed info"
   reply + escalate (placeholder_topic). Never fabricate.
6. Unknown intent -> escalate (unknown).

Sessions are keyed (channel, user_id): per-user history, last 5 turns.
No cross-user state exists anywhere in this module (§36 isolation).
"""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from . import escalation, identity, intents
from .knowledge_base import KnowledgeBase

QUEUE_PATH = escalation.QUEUE_PATH


class FlowEngine:
    def __init__(self, kb: KnowledgeBase | None = None,
                 queue_path: Path = QUEUE_PATH) -> None:
        self.kb = kb or KnowledgeBase()
        self.queue_path = queue_path
        # (channel, user_id) -> list of {text, reply, intent}; per-user only.
        self._sessions: dict[tuple[str, str], list[dict]] = defaultdict(list)

    @staticmethod
    def _compose_reply(static_text: str | None, body: str) -> str:
        """Combine an optional static sentence with the main reply body.

        One "مساعد الدفعة: " prefix; the whole reply runs through the
        identity guard. With no static part this is exactly the old
        behaviour (wrap_answer of the body alone).
        """
        if static_text:
            return identity.wrap_answer(f"{static_text} {body}")
        return identity.wrap_answer(body)

    def _escalate(self, channel: str, user_id: str, text: str, intent: str,
                  confidence: float, reason: str,
                  static_text: str | None,
                  static_intent: str | None) -> dict:
        entry = escalation.enqueue(
            self.queue_path, channel=channel, user_id=user_id,
            question=text, intent=intent, confidence=confidence,
            reason=reason)
        body = (identity.NO_CONFIRMED_INFO_REPLY
                if reason == "placeholder_topic"
                else identity.HOLDING_REPLY)
        result: dict = {
            "intent": intent, "confidence": confidence,
            "action": "escalate", "escalation_id": entry["id"],
            "reply": self._compose_reply(static_text, body),
        }
        if static_intent is not None:
            result["static_intent"] = static_intent
        return result

    def handle_message(self, channel: str, user_id: str, text: str) -> dict:
        if channel not in ("whatsapp", "selena_chat"):
            raise ValueError(f"unknown channel: {channel}")
        if not user_id or not text or not text.strip():
            raise ValueError("user_id and non-empty text are required")

        scored = intents.route_all(text)
        static_hits = [(i, c) for i, c in scored
                       if intents.static_reply(i) is not None
                       and c >= intents.STATIC_THRESHOLD]
        content = [(i, c) for i, c in scored
                   if intents.static_reply(i) is None]
        static_intent = static_hits[0][0] if static_hits else None
        static_text = (intents.static_reply(static_intent)
                       if static_intent else None)

        if content and content[0][1] >= intents.CONFIDENCE_THRESHOLD:
            intent, confidence = content[0]
            if (entry_kb := self.kb.verified_for_intent(intent)) is not None:
                result: dict = {
                    "intent": intent, "confidence": confidence,
                    "action": "answer",
                    "reply": self._compose_reply(
                        static_text, entry_kb["answer_ar"]),
                }
                if static_intent is not None:
                    result["static_intent"] = static_intent
            elif self.kb.has_placeholder_for_intent(intent):
                result = self._escalate(
                    channel, user_id, text, intent, confidence,
                    "placeholder_topic", static_text, static_intent)
            else:
                result = self._escalate(
                    channel, user_id, text, intent, confidence,
                    "unknown", static_text, static_intent)
        elif content:
            # Recognised topic, too weak to serve — escalate it rather
            # than letting a greeting/thanks in the same message swallow
            # it (M1). The static reply is still answered in the reply.
            intent, confidence = content[0]
            result = self._escalate(
                channel, user_id, text, intent, confidence,
                "low_confidence", static_text, static_intent)
        elif static_hits:
            intent, confidence = static_hits[0]
            result = {
                "intent": intent, "confidence": confidence,
                "action": "answer",
                "reply": identity.wrap_answer(static_text),
            }
        elif scored:
            # Only a weak static hit (below STATIC_THRESHOLD): escalate,
            # same reason as before the fix round.
            intent, confidence = scored[0]
            result = self._escalate(
                channel, user_id, text, intent, confidence,
                "low_confidence", None, None)
        else:
            result = self._escalate(
                channel, user_id, text, "unknown", 0.0, "unknown", None, None)

        # Per-user history only — never shared across users.
        history = self._sessions[(channel, user_id)]
        history.append({"text": text, "reply": result["reply"],
                        "intent": result["intent"]})
        del history[:-5]
        return result

    def history_for(self, channel: str, user_id: str) -> list[dict]:
        """History visible to exactly one user (their own)."""
        return list(self._sessions.get((channel, user_id), []))
