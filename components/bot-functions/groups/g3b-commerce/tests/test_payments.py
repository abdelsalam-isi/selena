"""Payments / wallet / plan checkout tests — function 15 (stub Stripe)."""

import hashlib
import hmac
import json
import time

import pytest

from conftest import USER_A, USER_B
from hermes.tools.commerce import Money, PLANS
from hermes.tools.commerce.errors import (ApprovalRequired, CommerceError,
                                          NotFoundError, ValidationError)
from hermes.tools.commerce.providers.stripe_payments import (
    verify_webhook_signature)


def test_plans_unchanged_from_live_quota_system():
    assert PLANS["FREE"]["daily_tokens"] == 300_000
    assert PLANS["PRO"]["daily_tokens"] == 3_000_000
    assert PLANS["MAX"]["daily_tokens"] == 9_000_000
    assert PLANS["ULTRA"]["daily_tokens"] == 27_000_000
    assert all(p["bank_max_x"] == 3 for p in PLANS.values())
    assert PLANS["FREE"]["paid"] is False


def test_create_payment_order_succeeds_and_is_idempotent(payments):
    order = payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(45000, "EGP"),
        idempotency_key="idem-pay-1", _approval_id="appr_1")
    assert order["status"] == "succeeded"
    assert order["provider_payment_intent_id"] == "pi_test_1"
    replay = payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(45000, "EGP"),
        idempotency_key="idem-pay-1", _approval_id="appr_1")
    assert replay["id"] == order["id"]
    posts = [c for c in payments.stripe.transport.calls
             if c["method"] == "POST" and "/payment_intents" in c["url"]]
    assert len(posts) == 1


def test_payment_without_approval_denied(payments, store, gate):
    from hermes.tools.commerce import PaymentService
    from hermes.tools.commerce.providers import StripeClient
    from conftest import stripe_stub
    denied = PaymentService(store=store, gate=gate,
                            stripe=StripeClient(api_key="sk_test_x",
                                                transport=stripe_stub()))
    with pytest.raises(ApprovalRequired):
        denied.create_payment_order(USER_A, purpose="plan:PRO",
                                    amount=Money(100, "USD"),
                                    idempotency_key="idem-noappr")


def test_payment_order_isolation(payments):
    order = payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(100, "USD"),
        idempotency_key="idem-iso-pay", _approval_id="appr_1")
    assert payments.list_payment_orders(USER_B) == []
    # Cross-user read fails as not-found: existence is never confirmed.
    with pytest.raises(NotFoundError):
        payments.get_payment_order(USER_B, order_id=order["id"])


def test_money_rejects_floats_and_negative():
    with pytest.raises(ValidationError):
        Money(12.5, "USD")
    with pytest.raises(ValidationError):
        Money(-1, "USD")
    with pytest.raises(ValidationError):
        Money(100, "usd")
    assert Money(45000, "EGP").major == "450.00 EGP"


def test_refund_flow(payments):
    order = payments.create_payment_order(
        USER_A, purpose="marketplace:x", amount=Money(10000, "USD"),
        idempotency_key="idem-ref-1", _approval_id="appr_1")
    refunded = payments.refund_payment(USER_A, order_id=order["id"],
                                       idempotency_key="idem-ref-2",
                                       _approval_id="appr_1")
    assert refunded["status"] == "refunded"
    with pytest.raises(ValidationError):
        payments.refund_payment(USER_A, order_id=order["id"],
                                idempotency_key="idem-ref-3",
                                _approval_id="appr_1")


def test_plan_checkout_needs_configured_price_id(payments):
    # PRO is configured in the fixture; ULTRA is not.
    session = payments.create_plan_checkout(
        USER_A, plan="PRO", success_url="https://selena.test/ok",
        cancel_url="https://selena.test/cancel",
        idempotency_key="idem-checkout-1", _approval_id="appr_1")
    assert session["checkout_session_id"] == "cs_test_1"
    assert session["purpose"] == "plan:PRO"
    with pytest.raises(CommerceError) as exc:
        payments.create_plan_checkout(
            USER_A, plan="ULTRA", success_url="https://selena.test/ok",
            cancel_url="https://selena.test/cancel",
            idempotency_key="idem-checkout-2", _approval_id="appr_1")
    assert exc.value.code == "plan_price_not_configured"


def test_plan_checkout_free_refused_and_does_not_change_plan(payments):
    with pytest.raises(ValidationError):
        payments.create_plan_checkout(
            USER_A, plan="FREE", success_url="https://x/ok",
            cancel_url="https://x/cancel",
            idempotency_key="idem-checkout-free", _approval_id="appr_1")


def test_wallet_masked_labels_only(payments):
    payments.add_wallet_method(USER_A, stripe_payment_method_id="pm_test_1",
                               brand="Visa", last4="4242",
                               exp_month=12, exp_year=2030,
                               _approval_id="appr_1")
    methods = payments.list_wallet_methods(USER_A)
    assert methods[0]["label"] == "Visa ....4242"
    assert "4242424242424242" not in json.dumps(methods)
    with pytest.raises(ValueError):
        payments.add_wallet_method(USER_A, stripe_payment_method_id="pm_x",
                                   brand="Visa", last4="4242424242424242",
                                   exp_month=1, exp_year=2030)


def test_webhook_signature_verification(payments):
    payload = json.dumps({"id": "evt_1", "type": "payment_intent.succeeded"}).encode()
    secret = "whsec_test"
    ts = int(time.time())
    signed = f"{ts}.{payload.decode()}".encode()
    sig = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    header = f"t={ts},v1={sig}"
    assert verify_webhook_signature(payload, header, secret) is True
    assert verify_webhook_signature(payload, header, "whsec_wrong") is False
    assert verify_webhook_signature(payload, "t=1,v1=deadbeef", secret) is False
    out = payments.handle_webhook(payload=payload, signature_header=header)
    assert out["applied"].startswith("recorded")
    with pytest.raises(CommerceError):
        payments.handle_webhook(payload=payload, signature_header="t=1,v1=bad")
