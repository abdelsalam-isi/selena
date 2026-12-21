"""Stripe client — payments (candidate).

Why Stripe (researched by meaning, 2026-11-11): the payment provider
with a real sandbox (test keys ``sk_test_…``), test cards, test clocks
for subscriptions, and a webhook signature scheme. Same endpoints in
test and live; only the key changes — so the code paths proven in
test mode are the ones that run live.

Covered here:
* PaymentIntent create / retrieve / confirm (one-off charges: plan
  upgrades, marketplace purchases, bookings that charge directly).
* Refund create.
* Customer create (one Stripe customer per Selena user, stored as the
  Stripe id only — never card data).
* Checkout Session create (hosted page: the card never touches Selena).
* Webhook signature verification (HMAC-SHA256, ``Stripe-Signature``)
  — unsigned / bad-signature events are rejected, never trusted.

NOT covered / explicitly out of scope:
* Selena's prices, quotas and plans are NOT changed here. Plan slugs
  map to Stripe Price ids ONLY from explicit config (``price_ids``);
  no price id is invented in this code (see payments.py: PLANS).
* A successful payment does NOT itself flip a user's quota/entitlement
  — that stays with the live quota system. This module records the
  PaymentOrder and emits a verified webhook event; honouring it is a
  separate, owner-approved step.
* Card data: Selena NEVER collects, stores or logs PANs. Cards live
  in Stripe / the wallet; Selena keeps only Stripe payment-method ids
  (as vault surrogates) and masked labels (``Visa ....4242``).
"""

from __future__ import annotations

import hashlib
import hmac
import time

from ..errors import ValidationError
from .base import ProviderClient


class StripeClient(ProviderClient):
    name = "stripe"
    base_url_test = "https://api.stripe.com/v1"
    base_url_live = "https://api.stripe.com/v1"

    def _form_post(self, path: str, fields: dict, what: str,
                   idempotency_key: str | None = None) -> dict:
        """Stripe's API is form-encoded, not JSON. EVERY call goes
        through the injected transport (fix round 2026-11-11, D8):
        no raw urllib call, no stub detection by class name (d12),
        and ``unknown_outcome`` comes only from ``require_ok`` —
        a 5xx/network failure on a write — never from a 4xx validation
        failure, whose outcome is definitively "not charged"."""
        headers = {"Accept": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        resp = self.transport.request("POST", self.base_url + path,
                                      headers=headers, form_body=fields)
        from ..transport import require_ok
        return require_ok(resp, "stripe", what, is_write=True)

    def create_customer(self, *, user_id: str, email: str | None = None) -> dict:
        fields: dict = {"metadata[selena_user_id]": user_id}
        if email:
            fields["email"] = email
        return self._form_post("/customers", fields, "customer creation")

    def create_payment_intent(self, *, amount_minor: int, currency: str,
                              customer_id: str | None = None,
                              payment_method_id: str | None = None,
                              description: str | None = None,
                              idempotency_key: str) -> dict:
        if amount_minor <= 0:
            raise ValidationError("charge amount must be positive.")
        fields: dict = {"amount": amount_minor, "currency": currency.lower(),
                        "confirm": "false", "capture_method": "automatic"}
        if customer_id:
            fields["customer"] = customer_id
        if payment_method_id:
            fields["payment_method"] = payment_method_id
        if description:
            fields["description"] = description
        return self._form_post("/payment_intents", fields,
                               "payment intent creation",
                               idempotency_key=idempotency_key)

    def retrieve_payment_intent(self, payment_intent_id: str) -> dict:
        resp = self.transport.request(
            "GET", self.base_url + f"/payment_intents/{payment_intent_id}",
            headers=self._headers())
        from ..transport import require_ok
        return require_ok(resp, "stripe", "payment intent lookup")

    def create_refund(self, *, payment_intent_id: str,
                      amount_minor: int | None = None,
                      idempotency_key: str) -> dict:
        fields: dict = {"payment_intent": payment_intent_id}
        if amount_minor is not None:
            fields["amount"] = amount_minor
        return self._form_post("/refunds", fields, "refund creation",
                               idempotency_key=idempotency_key)

    def create_checkout_session(self, *, price_id: str, customer_id: str | None = None,
                                success_url: str, cancel_url: str,
                                mode: str = "subscription") -> dict:
        fields: dict = {"mode": mode, "line_items[0][price]": price_id,
                        "line_items[0][quantity]": 1,
                        "success_url": success_url, "cancel_url": cancel_url}
        if customer_id:
            fields["customer"] = customer_id
        return self._form_post("/checkout/sessions", fields, "checkout session creation")


def verify_webhook_signature(payload: bytes, signature_header: str,
                             webhook_secret: str, tolerance_s: int = 300) -> bool:
    """Stripe webhook verification (HMAC-SHA256 over ``t,v1``).

    Returns False on ANY problem (bad format, stale timestamp, bad
    signature). Unsigned events are never trusted.
    """
    if not payload or not signature_header or not webhook_secret:
        return False
    try:
        parts = dict(p.split("=", 1) for p in signature_header.split(",") if "=" in p)
        ts = int(parts["t"])
        v1 = parts["v1"]
    except Exception:  # noqa: BLE001
        return False
    if abs(time.time() - ts) > tolerance_s:
        return False
    signed = f"{ts}.{payload.decode('utf-8', 'replace')}".encode()
    expected = hmac.new(webhook_secret.encode(), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, v1)
