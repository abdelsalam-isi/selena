"""Payments + wallet + plan checkout — function 15's missing part (candidate).

What exists LIVE already (do NOT touch): the subscriptions/quota system —
plans FREE 300K / PRO 3M / MAX 9M / ULTRA 27M tokens/day, bank up to 3x,
hard block 350K, grace to 349,999, authority-path gate deployed live.
Manual payment is the only payment path today; 0 PaymentOrders exist.

What this module ADDS (candidate only):
* ``PaymentOrder`` — the record of a payment attempt: id, user, purpose
  (``plan:<slug>`` | ``marketplace:<listing>`` | ``booking:<id>``),
  amount (integer minor units), currency, status machine
  (``requires_action -> pending -> succeeded | failed | cancelled``,
  plus ``refunded`` and ``unknown`` — unknown means the provider
  failed with a 5xx/network error, so the money outcome is not known
  and the order must be reconciled, never auto-retried), provider
  payment-intent id, idempotency key.
  Every mutation is idempotent; a replay returns the stored order. A
  failed write claims NO idempotency key, so the same key can be
  retried (fix round 2026-11-11, D1).
* Stripe integration (test mode by default) — PaymentIntent create,
  retrieve, refund; Checkout Session for hosted card entry; webhook
  verification via ``verify_webhook_signature``. All Stripe calls go
  through the injected transport; a 4xx is definitively "not
  charged" (``unknown_outcome=False``) and only a 5xx/network
  failure on a write is unknown (D8).
* Wallet — saved payment methods as MASKED LABELS ONLY
  (``Visa ....4242``) + the Stripe payment-method id held as a vault
  surrogate reference. Selena never sees, stores or logs a PAN.
* Plan checkout mapping — plan slug -> Stripe Price id comes ONLY
  from explicit config passed in (``price_ids``). NO price id is
  invented here; with no config, ``create_plan_checkout`` refuses
  with ``plan_price_not_configured``. Prices, quotas and policies are
  NOT changed by this module — that is an owner decision + a quota-
  system change, not a payment-module change.
* Entitlement boundary — a ``succeeded`` PaymentOrder does NOT flip
  quota itself. It is the verified input the quota system consumes
  (via webhook event ``payment.succeeded``); honouring it is a
  separate owner-approved step, recorded as a named gap (G-PROV-9).
  The owner-marked-paid half of the precondition IS modelled here
  (``mark_user_paid`` / ``owner_marked_paid`` / ``paid_plan_eligible``,
  d14): a paid plan needs owner-marked-paid AND a succeeded
  PaymentOrder. This module never auto-upgrades anyone. Owner
  identity is ENFORCED in code (fix round 2, n4): ``mark_user_paid``
  requires a ``caller_user_id`` equal to the ``owner_user_id`` wired
  into the service at construction, and refuses fail-closed when no
  owner identity is configured. The remaining gap is the SOURCE of
  that id at live wiring: it must come from the authenticated owner
  session, never from agent input (G-PROV-9).

Billing model fit (owner's model): everyone is FREE except users he
explicitly marks paid. So: default plan is FREE with no payment
(object); a paid plan exists only after (a) the owner marks the user
paid AND (b) a succeeded PaymentOrder covers that plan. This module
never auto-upgrades anyone.
"""

from __future__ import annotations

import time
import uuid

from .errors import ApprovalRequired, CommerceError, ProviderError, ValidationError
from .gate_adapter import GateDecision
from .money import Money
from .providers.stripe_payments import StripeClient, verify_webhook_signature
from .store import CommerceStore
from .vault_adapter import mask_card

# Live plans — copied from the live quota system for DISPLAY ONLY.
# Do not edit prices/quotas here; they live in the quota system.
# The 350K hard block + 349,999 grace ceiling are display-only copies
# of the live quota values (d2): this module does NOT enforce quota —
# enforcement lives in the live quota system.
PLANS = {
    "FREE":  {"daily_tokens": 300_000,  "bank_max_x": 3, "paid": False,
              "hard_block_tokens": 350_000, "grace_ceiling_tokens": 349_999},
    "PRO":   {"daily_tokens": 3_000_000, "bank_max_x": 3, "paid": True},
    "MAX":   {"daily_tokens": 9_000_000, "bank_max_x": 3, "paid": True},
    "ULTRA": {"daily_tokens": 27_000_000, "bank_max_x": 3, "paid": True},
}

ORDER_STATUSES = ("requires_action", "pending", "succeeded", "failed",
                  "cancelled", "refunded", "unknown")
FINAL = ("succeeded", "failed", "cancelled", "refunded")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class PaymentService:
    def __init__(self, *, store: CommerceStore, gate=None,
                 stripe: StripeClient | None = None,
                 price_ids: dict[str, str] | None = None,
                 webhook_secret: str | None = None,
                 owner_user_id: str | None = None):
        self.store = store
        self.gate = gate
        self.stripe = stripe
        self.price_ids = dict(price_ids or {})  # plan slug -> Stripe price id
        self.webhook_secret = webhook_secret
        # Owner identity for mark_user_paid (fix round 2, n4): the
        # user id of the Selena owner, resolved by DEPLOYMENT wiring
        # from the authenticated owner session — never from agent
        # input. Until it is wired, owner-marking refuses fail-closed.
        # What still needs a real owner-identity provider at
        # integration: this id must come from the live auth layer
        # (the owner's authenticated session / Sentinel-resolved
        # owner id), not from a config string the agent can supply —
        # see G-PROV-9 in PROVIDERS.md.
        self.owner_user_id = owner_user_id
        # Verified webhook events, recorded in memory (d7). Webhooks
        # carry no user id, so they cannot be filed in a per-user
        # store; the entitlement step consumes these events.
        self.webhook_events: list[dict] = []

    # -- gate ----------------------------------------------------------------
    def _require_gate(self, user_id, tool, action, args, destination="stripe"):
        if self.gate is None:
            raise ApprovalRequired("No gate configured — payments denied fail-closed.")
        decision: GateDecision = self.gate.guard(
            user_id=user_id, tool=tool, action=action, args=dict(args),
            destination=destination)
        if not decision.allowed:
            raise ApprovalRequired(decision.reason)
        return decision

    def _stripe_or_missing(self):
        if self.stripe is None:
            raise CommerceError("provider_not_connected",
                                "Stripe is not connected yet — needs a Stripe "
                                "account + test key (named gap, PROVIDERS.md).")
        return self.stripe

    def _idempotent(self, user_id, key, kind, fn):
        prior = self.store.claim_idempotency(user_id, key, kind)
        if prior is not None:
            return prior
        result = fn()
        self.store.store_idempotency_result(user_id, key, kind, result)
        return result

    def _unknown_order(self, user_id, *, purpose, amount, idempotency_key,
                       note, **extra):
        """Record a PaymentOrder whose money outcome is UNKNOWN
        (provider 5xx/network on a write) instead of raising with no
        record at all (D4). The row exists so the charge can be
        reconciled; it must never be auto-retried."""
        order = {
            "id": _new_id("po"), "purpose": purpose,
            "amount_minor": amount.amount_minor, "currency": amount.currency,
            "status": "unknown",
            "provider": "stripe",
            "provider_payment_intent_id": None,
            "idempotency_key": idempotency_key,
            "note": note, "created_at": int(time.time()), **extra}
        return self.store.put(user_id, "payment_orders", order["id"], order)

    # -- payment orders ------------------------------------------------------
    def create_payment_order(self, user_id, *, purpose: str, amount: Money,
                             idempotency_key: str, payment_method_id: str | None = None,
                             _approval_id=None) -> dict:
        """Create a PaymentOrder + Stripe PaymentIntent (test mode default).

        ``payment_method_id`` must be a vault surrogate reference the
        gate already resolved, or a Stripe ``pm_…`` id — never a card
        number. An UNRESOLVED ``{{vault:…}}`` surrogate is refused
        fail-closed (D9): it is never silently dropped to None with
        the payment proceeding.
        """
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for payments.")
        if payment_method_id and (len(payment_method_id) < 4 or " " in payment_method_id):
            raise ValidationError("payment_method_id must be a Stripe id or vault surrogate.")
        if payment_method_id and "{{vault:" in payment_method_id:
            raise ValidationError(
                "payment_method_id is an unresolved vault surrogate — "
                "the payment is refused, not run without a payment method.")
        self._require_gate(user_id, "create_payment", "create_payment",
                           {"purpose": purpose,
                            "amount_minor": amount.amount_minor,
                            "currency": amount.currency,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id})

        def _do():
            stripe = self._stripe_or_missing()
            customer = self._stripe_customer_id(user_id)
            try:
                intent = stripe.create_payment_intent(
                    amount_minor=amount.amount_minor, currency=amount.currency,
                    customer_id=customer,
                    payment_method_id=payment_method_id,
                    description=f"Selena: {purpose}",
                    idempotency_key=idempotency_key)
            except ProviderError as exc:
                if exc.unknown_outcome:
                    return self._unknown_order(
                        user_id, purpose=purpose, amount=amount,
                        idempotency_key=idempotency_key,
                        note="Payment outcome unknown — check before "
                             "retrying; do NOT re-pay.")
                raise
            data = intent.get("data", intent)
            order = {
                "id": _new_id("po"), "purpose": purpose,
                "amount_minor": amount.amount_minor, "currency": amount.currency,
                "status": "pending" if data.get("status") in ("requires_payment_method",
                                                              "requires_confirmation",
                                                              "processing")
                          else data.get("status", "pending"),
                "provider": "stripe",
                "provider_payment_intent_id": data.get("id"),
                "idempotency_key": idempotency_key,
                "created_at": int(time.time()),
            }
            if order["status"] == "succeeded":
                order["status"] = "succeeded"
            elif order["status"] not in ORDER_STATUSES:
                order["status"] = "pending"
            return self.store.put(user_id, "payment_orders", order["id"], order)
        return self._idempotent(user_id, idempotency_key, "create_payment", _do)

    def get_payment_order(self, user_id, *, order_id: str) -> dict:
        return self.store.get(user_id, "payment_orders", order_id)

    def list_payment_orders(self, user_id):
        return self.store.list(user_id, "payment_orders")

    def refresh_payment_order(self, user_id, *, order_id: str,
                              _approval_id=None) -> dict:
        """Re-read the PaymentIntent from Stripe and sync the order status.
        The order is the source of truth for the user; Stripe is the
        source of truth for the money. A read-only tool (registry SAFE),
        so the gate is consulted only when one is configured — but it is
        consulted FIRST, before any store read, so an unresolvable
        identity is denied fail-closed instead of reading."""
        if self.gate is not None:
            self._require_gate(user_id, "refresh_payment_order",
                               "refresh_payment_order",
                               {"order_id": order_id,
                                "_approval_id": _approval_id})
        order = self.store.get(user_id, "payment_orders", order_id)
        if order["status"] in FINAL:
            return order
        if order.get("refund_unknown"):
            # A refund whose outcome is unknown cannot be resolved by
            # re-reading the PaymentIntent — it still needs reconciliation.
            return order
        if not order.get("provider_payment_intent_id"):
            # No intent was ever created (unknown outcome at creation);
            # there is nothing to refresh against.
            return order
        stripe = self._stripe_or_missing()
        intent = stripe.retrieve_payment_intent(order["provider_payment_intent_id"])
        data = intent.get("data", intent)
        status = data.get("status")
        mapping = {"succeeded": "succeeded", "canceled": "cancelled",
                   "requires_payment_method": "requires_action",
                   "requires_action": "requires_action",
                   "processing": "pending",
                   "requires_confirmation": "pending"}
        order["status"] = mapping.get(status, "pending")
        order["refreshed_at"] = int(time.time())
        return self.store.put(user_id, "payment_orders", order_id, order)

    def refund_payment(self, user_id, *, order_id: str,
                       amount_minor: int | None = None,
                       idempotency_key: str, _approval_id=None) -> dict:
        # Idempotency is checked FIRST (inside _idempotent): a replay
        # of a completed refund returns the stored result instead of
        # tripping the "only a succeeded payment" check below, which
        # the first refund already flipped to "refunded".
        self._require_gate(user_id, "refund_payment", "refund_payment",
                           {"order_id": order_id, "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id})

        def _do():
            order = self.store.get(user_id, "payment_orders", order_id)
            if order["status"] != "succeeded":
                raise ValidationError("Only a succeeded payment can be refunded.")
            stripe = self._stripe_or_missing()
            try:
                stripe.create_refund(payment_intent_id=order["provider_payment_intent_id"],
                                     amount_minor=amount_minor,
                                     idempotency_key=idempotency_key)
            except ProviderError as exc:
                if exc.unknown_outcome:
                    order["status"] = "unknown"
                    order["refund_unknown"] = True
                    order["note"] = ("Refund outcome unknown — check "
                                     "before retrying; do NOT re-refund.")
                    return self.store.put(user_id, "payment_orders", order_id, order)
                raise
            order["status"] = "refunded"
            order["refunded_at"] = int(time.time())
            return self.store.put(user_id, "payment_orders", order_id, order)
        return self._idempotent(user_id, idempotency_key, "refund_payment", _do)

    # -- plan checkout -------------------------------------------------------
    def create_plan_checkout(self, user_id, *, plan: str,
                             success_url: str, cancel_url: str,
                             idempotency_key: str,
                             _approval_id=None) -> dict:
        """Hosted Stripe Checkout for a paid plan. Returns the session
        (the user completes card entry on Stripe's page — no card data
        touches Selena). Does NOT change the user's plan or quota.
        Idempotent on ``idempotency_key`` (D8): a retry returns the
        stored session instead of minting a duplicate Checkout Session
        and a duplicate PaymentOrder row."""
        plan = plan.upper()
        if plan not in PLANS:
            raise ValidationError(f"Unknown plan '{plan}'.")
        if not PLANS[plan]["paid"]:
            raise ValidationError("FREE needs no payment — it is the default for everyone.")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for plan checkout.")
        price_id = self.price_ids.get(plan)
        if not price_id:
            raise CommerceError(
                "plan_price_not_configured",
                f"No Stripe Price is configured for {plan}. The owner must "
                "create the Price in Stripe and configure it — prices are "
                "never invented in code and quotas are not changed here.")
        self._require_gate(user_id, "create_plan_checkout", "create_plan_checkout",
                           {"plan": plan, "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id})

        def _do():
            stripe = self._stripe_or_missing()
            try:
                session = stripe.create_checkout_session(
                    price_id=price_id, customer_id=self._stripe_customer_id(user_id),
                    success_url=success_url, cancel_url=cancel_url, mode="subscription")
            except ProviderError as exc:
                if exc.unknown_outcome:
                    return self._unknown_order(
                        user_id, purpose=f"plan:{plan}", amount=Money(0, "USD"),
                        idempotency_key=idempotency_key,
                        note="Checkout outcome unknown — check before "
                             "retrying; do NOT re-pay.",
                        checkout_session_id=None, checkout_url=None)
                raise
            data = session.get("data", session)
            order = {"id": _new_id("po"), "purpose": f"plan:{plan}",
                     "amount_minor": 0, "currency": "USD", "status": "pending",
                     "provider": "stripe", "provider_payment_intent_id": None,
                     "checkout_session_id": data.get("id"),
                     "checkout_url": data.get("url"),
                     "idempotency_key": idempotency_key,
                     "created_at": int(time.time())}
            return self.store.put(user_id, "payment_orders", order["id"], order)
        return self._idempotent(user_id, idempotency_key, "create_plan_checkout", _do)

    # -- owner-marked-paid (d14 / G-PROV-9) ----------------------------------
    def mark_user_paid(self, user_id: str, *, plan: str,
                       caller_user_id: str | None = None) -> dict:
        """Owner marks a user paid for a plan. OWNER-ONLY, enforced in
        code (fix round 2, n4 — the old signature took ``marked_by``
        as free text and checked nothing, so anyone holding the
        service object could mark anyone paid).
        The caller must prove owner identity: ``caller_user_id`` must
        equal the ``owner_user_id`` wired into this service at
        construction (resolved by deployment from the authenticated
        owner session, never from agent input). If no owner identity
        is configured, marking refuses fail-closed. The recorded
        ``marked_by`` is the proven caller id, not caller text.
        This is NOT a registry tool (the agent cannot call it through
        the tool surface) — the exposure is to whoever holds the
        service object, which is exactly what the check gates."""
        if self.owner_user_id is None:
            raise CommerceError(
                "owner_identity_not_configured",
                "No owner identity is configured for this service — "
                "owner-marking is refused until deployment wires the "
                "owner's authenticated user id (see G-PROV-9).")
        if caller_user_id is None or caller_user_id != self.owner_user_id:
            raise CommerceError(
                "owner_only",
                "Only the owner can mark a user paid for a plan.")
        plan = plan.upper()
        if plan not in PLANS or not PLANS[plan]["paid"]:
            raise ValidationError(f"Only a paid plan can be owner-marked ({plan}).")
        rec = {"marked_paid": True, "plan": plan,
               "marked_by": caller_user_id,
               "marked_at": int(time.time())}
        return self.store.put(user_id, "owner_marks", plan, rec)

    def owner_marked_paid(self, user_id: str, *, plan: str | None = None) -> bool:
        """True if the owner marked this user paid (for ``plan``, or
        for any paid plan when ``plan`` is None)."""
        try:
            if plan is not None:
                rec = self.store.get(user_id, "owner_marks", plan.upper())
                return bool(rec.get("marked_paid"))
            return any(r.get("marked_paid")
                       for r in self.store.list(user_id, "owner_marks"))
        except Exception:  # noqa: BLE001 - no mark yet is normal
            return False

    def paid_plan_eligible(self, user_id: str, *, plan: str) -> bool:
        """A paid plan is eligible only when BOTH hold: the owner
        marked the user paid AND a succeeded PaymentOrder covers that
        plan. Eligibility is not entitlement — honouring it (flipping
        quota) is still the separate owner-approved step (G-PROV-9)."""
        if not self.owner_marked_paid(user_id, plan=plan):
            return False
        return any(o.get("purpose") == f"plan:{plan.upper()}"
                   and o.get("status") == "succeeded"
                   for o in self.store.list(user_id, "payment_orders"))

    # -- wallet ---------------------------------------------------------------
    def add_wallet_method(self, user_id, *, stripe_payment_method_id: str,
                          brand: str, last4: str, exp_month: int,
                          exp_year: int, _approval_id=None) -> dict:
        """Store a wallet method as a masked label + Stripe id reference.
        The id is stored as the value the gate layer gave us (a vault
        surrogate or a pm_ id); the PAN is never present. Sensitive
        tool: gated (D6)."""
        label = mask_card(brand, last4)
        self._require_gate(user_id, "add_wallet_method", "add_wallet_method",
                           {"stripe_payment_method_id": stripe_payment_method_id,
                            "_approval_id": _approval_id})
        rec = {"id": _new_id("wm"), "label": label, "brand": brand,
               "last4": last4, "exp_month": exp_month, "exp_year": exp_year,
               "stripe_payment_method_id": stripe_payment_method_id,
               "created_at": int(time.time())}
        return self.store.put(user_id, "wallet_methods", rec["id"], rec)

    def list_wallet_methods(self, user_id):
        """Masked labels only — safe for the agent and the UI."""
        return [{"id": r["id"], "label": r["label"], "brand": r["brand"],
                 "exp_month": r["exp_month"], "exp_year": r["exp_year"]}
                for r in self.store.list(user_id, "wallet_methods")]

    def remove_wallet_method(self, user_id, *, method_id: str,
                             _approval_id=None) -> dict:
        """Soft-remove a saved card reference. Sensitive tool: gated (D6)."""
        rec = self.store.get(user_id, "wallet_methods", method_id)
        self._require_gate(user_id, "remove_wallet_method", "remove_wallet_method",
                           {"method_id": method_id, "_approval_id": _approval_id})
        rec["removed"] = True
        rec["removed_at"] = int(time.time())
        return self.store.put(user_id, "wallet_methods", method_id, rec)

    # -- webhook ---------------------------------------------------------------
    def handle_webhook(self, *, payload: bytes, signature_header: str) -> dict:
        """Verify the Stripe signature, then apply the event.
        Unverified events are dropped (never trusted). Recognised
        events are RECORDED in the service's in-memory event log
        (``webhook_events`` — webhooks carry no user id, so they
        cannot be filed in a per-user store) and the summary is
        returned; entitlement honouring is out of scope — the caller
        (quota system) consumes the returned event (d7)."""
        if not self.webhook_secret:
            raise CommerceError("webhook_not_configured",
                                "No webhook secret configured — events are refused.")
        if not verify_webhook_signature(payload, signature_header,
                                        self.webhook_secret):
            raise CommerceError("webhook_signature_invalid",
                                "Webhook signature invalid — event dropped.")
        import json
        event = json.loads(payload)
        event_type = event.get("type", "")
        # Map only the events we act on; everything else is logged + ignored.
        if event_type in ("payment_intent.succeeded", "payment_intent.payment_failed",
                          "checkout.session.completed"):
            self.webhook_events.append(
                {"event": event_type, "event_id": event.get("id"),
                 "received_at": int(time.time())})
            return {"event": event_type, "event_id": event.get("id"),
                    "applied": "recorded — entitlement honouring is a "
                               "separate owner-approved step (see REPORT.md)."}
        return {"event": event_type, "event_id": event.get("id"), "applied": "ignored"}

    # -- internals ------------------------------------------------------------
    def _stripe_customer_id(self, user_id: str) -> str | None:
        try:
            profile = self.store.get(user_id, "stripe_profile", "profile")
            return profile.get("stripe_customer_id")
        except Exception:  # noqa: BLE001 - no profile yet is normal
            return None

    def link_stripe_customer(self, user_id, *, stripe_customer_id: str) -> dict:
        return self.store.put(user_id, "stripe_profile", "profile",
                              {"stripe_customer_id": stripe_customer_id})
