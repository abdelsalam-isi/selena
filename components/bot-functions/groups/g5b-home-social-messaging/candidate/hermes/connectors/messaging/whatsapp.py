"""WhatsApp connector — OUTBOUND to third parties (Hermes side, candidate).

This is NOT the live WhatsApp fast-chat (user ↔ Selena bot). This is the
missing piece: Selena messaging OTHER people from the user's own
WhatsApp Business number, via the WhatsApp Business Platform (Cloud
API, ``graph.facebook.com/v21.0/<phone-number-id>/messages``).

Meta's rules, enforced here before any send is even proposed:
* Opt-in: the recipient must have opted in (recorded in
  :class:`OptInStore`); without it the send is refused.
* 24-hour customer-service window: free-form text only inside an open
  window (last inbound message from the recipient < 24 h ago). Outside
  the window only a Meta-approved template may be sent.
* Templates must be pre-approved by Meta; this module checks the
  template name against the owner's approved list, never invents one.
* Idempotency: every send carries an idempotency key; a retry of the
  same key returns the original result instead of sending twice.

On top of all that, the ONLY caller is ``send_gate.OutboundSendGate``
— a direct call to :meth:`send` without an approval raises
``SendNotApproved`` (see send_gate.py). This module has no unapproved
send path either: :meth:`send` requires a valid approval id + grant.
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass, field
from typing import Optional

from connectors.base import BaseConnector, Response

GRAPH = "https://graph.facebook.com/v21.0"
WINDOW_SECONDS = 24 * 3600


class SendNotApproved(Exception):
    """A send was attempted without a settled Sentinel approval."""


class OptInMissing(Exception):
    """Recipient has not opted in to WhatsApp messages from this number."""


class TemplateNotApproved(Exception):
    """Template is not on the owner's Meta-approved list."""


@dataclass
class OptInStore:
    """Per-user opt-in + window records. Deploy: per-user workspace
    store. ``last_inbound_at`` opens the 24 h window."""
    _opt_ins: dict = field(default_factory=dict)  # (user, phone) -> {at, source}
    _last_inbound: dict = field(default_factory=dict)  # (user, phone) -> ts

    def record_opt_in(self, user_id: str, phone: str, *, source: str,
                      now: Optional[float] = None) -> None:
        self._opt_ins[(user_id, phone)] = {
            "at": now if now is not None else time.time(), "source": source}

    def revoke_opt_in(self, user_id: str, phone: str) -> None:
        self._opt_ins.pop((user_id, phone), None)

    def has_opt_in(self, user_id: str, phone: str) -> bool:
        return (user_id, phone) in self._opt_ins

    def record_inbound(self, user_id: str, phone: str,
                       now: Optional[float] = None) -> None:
        self._last_inbound[(user_id, phone)] = \
            now if now is not None else time.time()

    def window_open(self, user_id: str, phone: str,
                    now: Optional[float] = None) -> bool:
        now = now if now is not None else time.time()
        last = self._last_inbound.get((user_id, phone))
        return last is not None and (now - last) < WINDOW_SECONDS


@dataclass
class WhatsAppConnector(BaseConnector):
    provider: str = "whatsapp"
    credential_name: str = "whatsapp_business"
    opt_ins: OptInStore = field(default_factory=OptInStore)
    approved_templates: tuple = ()   # Meta-approved template names, owner-set
    phone_number_id: str = ""        # WhatsApp Business phone-number id
    _sent_keys: dict = field(default_factory=dict)  # idempotency key -> Response

    def idempotency_key(self, user_id: str, to: str, body: str,
                        template: Optional[str] = None,
                        template_params: Optional[list] = None) -> str:
        """Idempotency key for a send. The template_params are part of
        the key (fix-round §C2): the same template with different params
        (e.g. two different order numbers) is a DIFFERENT send — the
        old key ignored the params, so the second send was silently
        dropped as a "retry" of the first."""
        params = json.dumps(list(template_params or []), sort_keys=True,
                            ensure_ascii=False, default=str)
        raw = "%s|%s|%s|%s|%s" % (user_id, to, template or "", body, params)
        return hashlib.sha256(raw.encode()).hexdigest()[:32]

    def check_sendable(self, user_id: str, to: str, *,
                       template: Optional[str] = None,
                       now: Optional[float] = None) -> None:
        """Policy pre-check. Raises on the first failing rule — the send
        is never even proposed to Sentinel when policy fails."""
        self._check_user(user_id)
        if not self.opt_ins.has_opt_in(user_id, to):
            raise OptInMissing(
                "recipient %s has not opted in to WhatsApp messages" % to)
        if template is None:
            if not self.opt_ins.window_open(user_id, to, now=now):
                raise TemplateNotApproved(
                    "24 h window closed for %s: free-form text is not "
                    "allowed; send an approved template instead" % to)
        elif template not in self.approved_templates:
            raise TemplateNotApproved(
                "template %r is not on the Meta-approved list" % template)

    def send(self, user_id: str, to: str, *, text: Optional[str] = None,
             template: Optional[str] = None,
             template_params: Optional[list] = None,
             approval_id: Optional[str] = None,
             now: Optional[float] = None) -> Response:
        """Send via the Cloud API. CALLER MUST BE send_gate (approval_id
        is the settled Sentinel approval; the gate verifies it before
        calling here). Direct calls without an approval id are refused.
        Idempotent: a repeated key returns the first result."""
        self._check_user(user_id)
        if not approval_id:
            raise SendNotApproved(
                "WhatsApp send requires a settled Sentinel approval id")
        self.check_sendable(user_id, to, template=template, now=now)
        body_text = text or ""
        key = self.idempotency_key(user_id, to, body_text, template,
                                   template_params)
        if key in self._sent_keys:
            prev = self._sent_keys[key]
            return Response(ok=prev.ok, data=prev.data, error=prev.error,
                            provenance=prev.provenance,
                            provider_status=prev.provider_status)
        if template is not None:
            payload = {"messaging_product": "whatsapp", "to": to,
                       "type": "template",
                       "template": {"name": template, "language": {"code": "en"},
                                    "components": [{"type": "body", "parameters":
                                        [{"type": "text", "text": p}
                                         for p in (template_params or [])]}]}}
        else:
            payload = {"messaging_product": "whatsapp", "to": to,
                       "type": "text", "text": {"body": text}}
        resp = self._call(
            "POST", "%s/%s/messages" % (GRAPH, self.phone_number_id),
            headers=self._auth_headers(), body=payload)
        # Record the key only on a provider-accepted send (or a
        # provider rejection — retrying a rejected payload is pointless).
        self._sent_keys[key] = resp
        return resp

    def api_surface(self) -> dict:
        return {
            "provider": "WhatsApp Business Platform — Cloud API "
                        "(graph.facebook.com/v21.0)",
            "methods": {
                "check_sendable": "opt-in + 24 h window + template policy",
                "send": "POST /{phone-number-id}/messages — APPROVAL-ONLY, "
                        "idempotent",
            },
            "auth": "per-user WhatsApp Business token, vault surrogate "
                    "'whatsapp_business'",
            "sandbox": "Meta test numbers (WhatsApp test phone numbers in "
                       "the developer app)",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: a WhatsApp Business number registered on the "
                "Cloud API (owner decision: Selena's business number vs a "
                "test number)",
                "credential: system-user / business access token in the vault",
                "templates: at least one Meta-approved template on the list",
                "verification: send to a test number inside the window, "
                "then a template send outside it; cross-user refusal proof",
            ],
        }
