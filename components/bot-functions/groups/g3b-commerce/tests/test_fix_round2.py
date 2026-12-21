"""Fix-round-2 regression tests (delta review 2026-11-11, conditions R1–R5).

Every test pins a defect the delta reviewer reproduced on a fresh copy
(REVIEW-DELTA.md: N-D1 flight cancel, n1 decline gate bypass, n2
unknown-hold accept, n3 unknown-booking cancel, n4 owner-marking
without an owner check) plus the C3-train path, which was code-wrapped
but test-unproven. Stub providers only; no network, no credentials.
"""

import pytest

from conftest import OWNER_ID, USER_A, USER_B, duffel_stub
from hermes.tools.commerce import (BookingTools, CommerceStore,
                                   MarketplaceTools, Money, PaymentService)
from hermes.tools.commerce.errors import (ApprovalRequired, CommerceError,
                                          ProviderError, ValidationError)
from hermes.tools.commerce.providers import DuffelClient
from hermes.tools.commerce.providers.rail import FailingRailProvider
from hermes.tools.commerce.transport import StubRoute


def _fail_route(transport, method, path_contains, status):
    transport.routes = [r for r in transport.routes
                        if not (r.method == method and r.path_contains == path_contains)]
    transport.routes.insert(0, StubRoute(method, path_contains, status,
                                         {"error": "boom"}))


def _posts(transport, substr, exclude=None):
    return [c for c in transport.calls
            if c["method"] == "POST" and substr in c["url"]
            and (exclude is None or exclude not in c["url"])]


def _listing_with_open_offer(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Used camera", price=Money(12000, "EGP"),
        condition="good", _approval_id="appr_1")
    offer = marketplace.make_offer(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        amount=Money(10000, "EGP"), _approval_id="appr_1")
    return listing, offer


def _stay_kwargs():
    return dict(quote_id="quo_1",
                guests=[{"given_name": "Test", "family_name": "User",
                         "born_on": "1990-01-15"}],
                email="user@example.com", phone_number="+201000000000",
                idempotency_key="idem-r4-stay", _approval_id="appr_1")


def _book_flight(bookings, key="idem-r1-fl-1"):
    return bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key=key, _approval_id="appr_1")


# ---------------------------------------------------------------- R1 (N-D1)
def test_r1_duffel_cancel_is_two_step_create_then_confirm():
    """The client itself: cancel = create quote -> confirm quote, in
    that order, with the order id in the create body. No single
    POST /air/orders/{id}/actions/cancel anywhere (Duffel's own
    'Cancelling an Order' guide, duffel.com/docs/guides/
    cancelling-an-order)."""
    client = DuffelClient(api_key="duffel_test_key",
                          transport=duffel_stub())
    confirmed = client.cancel_order("ord_1")
    data = confirmed.get("data", confirmed)
    assert data["id"] == "ore_1"
    assert data["confirmed_at"]
    calls = [c for c in client.transport.calls if c["method"] == "POST"]
    assert len(calls) == 2
    assert calls[0]["url"].endswith("/air/order_cancellations")
    assert calls[0]["json_body"] == {"data": {"order_id": "ord_1"}}
    assert calls[1]["url"].endswith(
        "/air/order_cancellations/ore_1/actions/confirm")
    assert not any("/air/orders/ord_1/actions/cancel" in c["url"]
                   for c in calls)


def test_r1_flight_cancel_records_refund_preview(bookings):
    booked = _book_flight(bookings)
    bookings.duffel.transport.calls.clear()
    cancelled = bookings.cancel_booking(
        USER_A, booking_id=booked["id"], idempotency_key="idem-r1-cancel",
        _approval_id="appr_1")
    assert cancelled["status"] == "cancelled"
    # The confirmed quote's refund preview is recorded on the row.
    assert cancelled["cancellation_id"] == "ore_1"
    assert cancelled["cancellation_refund_amount"] == "90.80"
    assert cancelled["cancellation_refund_currency"] == "USD"
    assert cancelled["cancellation_refund_to"] == "original_form_of_payment"
    creates = _posts(bookings.duffel.transport, "/air/order_cancellations",
                     "actions/confirm")
    confirms = _posts(bookings.duffel.transport,
                       "/air/order_cancellations/ore_1/actions/confirm")
    assert len(creates) == 1 and len(confirms) == 1


def test_r1_cancel_create_5xx_leaves_booking_unknown(bookings):
    """A 5xx on the FIRST step (create the quote) is unknown-outcome:
    the booking stays unknown, never 'cancelled'."""
    booked = _book_flight(bookings, key="idem-r1-fl-2")
    _fail_route(bookings.duffel.transport, "POST",
                "/air/order_cancellations", 500)
    res = bookings.cancel_booking(
        USER_A, booking_id=booked["id"], idempotency_key="idem-r1-cancel-5xx",
        _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert "do NOT assume cancelled" in res["note"]


# ---------------------------------------------------------------- R2 (n1)
def test_r2_decline_without_approval_is_refused(marketplace, store, gate):
    """decide_offer(accept=False) is a state change on a sensitive
    tool: without a live approval it must raise, exactly like accept."""
    listing, offer = _listing_with_open_offer(marketplace)
    unapproved = MarketplaceTools(store=store, gate=gate,
                                  payment_service=marketplace.payments)
    with pytest.raises(ApprovalRequired):
        unapproved.decide_offer(USER_A, offer_id=offer["id"], accept=False,
                                buyer_id=USER_B)
    # Nothing moved: the offer is still open, the listing still pending.
    assert marketplace.list_offers_for_listing(
        USER_A, listing_id=listing["id"])[0]["status"] == "open"
    assert marketplace.get_listing(
        USER_A, listing_id=listing["id"])["status"] == "offer_pending"
    # The same decline WITH approval goes through.
    decided = marketplace.decide_offer(USER_A, offer_id=offer["id"],
                                       accept=False, buyer_id=USER_B,
                                       _approval_id="appr_1")
    assert decided["status"] == "declined"
    assert marketplace.get_listing(
        USER_A, listing_id=listing["id"])["status"] == "active"


# ---------------------------------------------------------------- R3 (n2)
def test_r3_accept_with_5xx_hold_keeps_offer_open_and_redecideable(marketplace):
    """Accept when the hold 5xx's: the offer must NOT flip to accepted
    with an unknown hold. It stays open (re-decideable), the listing
    stays offer_pending (never stuck), buy refuses cleanly, and after
    the provider recovers the SAME offer can be accepted and sold."""
    listing, offer = _listing_with_open_offer(marketplace)
    stripe_t = marketplace.payments.stripe.transport
    _fail_route(stripe_t, "POST", "/payment_intents", 500)
    with pytest.raises(ProviderError) as exc:
        marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=True,
                                 buyer_id=USER_B, _approval_id="appr_1")
    assert exc.value.unknown_outcome is True
    assert marketplace.list_offers_for_listing(
        USER_A, listing_id=listing["id"])[0]["status"] == "open"
    assert marketplace.get_listing(
        USER_A, listing_id=listing["id"])["status"] == "offer_pending"
    # Buy on the merely-open offer refuses cleanly — no stuck listing.
    with pytest.raises(ValidationError, match="accepted"):
        marketplace.buy_listing(
            USER_B, listing_id=listing["id"], seller_id=USER_A,
            offer_id=offer["id"], amount=Money(10000, "EGP"),
            idempotency_key="idem-r3-buy", _approval_id="appr_1")
    assert marketplace.get_listing(
        USER_A, listing_id=listing["id"])["status"] == "offer_pending"
    # Provider recovers: re-deciding the SAME (still open) offer works
    # — it mints the hold under a fresh retry key and completes.
    stripe_t.routes = [r for r in stripe_t.routes
                       if not (r.method == "POST"
                               and r.path_contains == "/payment_intents")]
    stripe_t.add("POST", "/payment_intents", 200,
                 {"data": {"id": "pi_test_1", "status": "succeeded"}})
    decided = marketplace.decide_offer(USER_A, offer_id=offer["id"],
                                       accept=True, buyer_id=USER_B,
                                       _approval_id="appr_1")
    assert decided["status"] == "accepted"
    assert decided["payment_order_id"]
    result = marketplace.buy_listing(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        offer_id=offer["id"], amount=Money(10000, "EGP"),
        idempotency_key="idem-r3-buy-2", _approval_id="appr_1")
    assert result["listing_status"] == "sold"


def test_r3_accept_with_failed_hold_keeps_offer_open(marketplace):
    """A hold that definitively FAILED is not payable either: the
    offer stays open, it is never accepted on a dead hold."""
    listing, offer = _listing_with_open_offer(marketplace)
    stripe_t = marketplace.payments.stripe.transport
    stripe_t.routes = [r for r in stripe_t.routes
                       if not (r.method == "POST"
                               and r.path_contains == "/payment_intents")]
    stripe_t.add("POST", "/payment_intents", 200,
                 {"data": {"id": "pi_failed_1", "status": "failed"}})
    with pytest.raises(ProviderError) as exc:
        marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=True,
                                 buyer_id=USER_B, _approval_id="appr_1")
    assert exc.value.unknown_outcome is False
    kept = marketplace.list_offers_for_listing(
        USER_A, listing_id=listing["id"])[0]
    assert kept["status"] == "open"
    assert kept["last_hold_status"] == "failed"
    assert marketplace.get_listing(
        USER_A, listing_id=listing["id"])["status"] == "offer_pending"


# ---------------------------------------------------------------- R4 (n3)
def test_r4_cancel_unknown_booking_refused_with_zero_provider_calls(bookings):
    """An unknown-outcome booking may exist at the provider: cancelling
    it must be REFUSED, the row stays unknown, and zero provider
    calls are made — it is never silently shown as 'cancelled'."""
    _fail_route(bookings.duffel.transport, "POST", "/stays/bookings", 500)
    res = bookings.book_hotel(USER_A, **_stay_kwargs())
    assert res["status"] == "unknown"
    booking_id = res["booking"]["id"]
    bookings.duffel.transport.calls.clear()
    with pytest.raises(CommerceError) as exc:
        bookings.cancel_booking(USER_A, booking_id=booking_id,
                                idempotency_key="idem-r4-cancel",
                                _approval_id="appr_1")
    assert exc.value.code == "cancel_unknown_outcome"
    assert bookings.get_booking(USER_A, booking_id=booking_id)["status"] \
        == "unknown"
    assert bookings.duffel.transport.calls == []


# ---------------------------------------------------------------- R5 (n4)
def test_r5_non_owner_marking_fails(payments):
    """mark_user_paid enforces owner identity in code: any caller
    other than the wired owner — including no caller at all — fails,
    and nothing is recorded."""
    with pytest.raises(CommerceError) as exc:
        payments.mark_user_paid(USER_A, plan="PRO", caller_user_id=USER_B)
    assert exc.value.code == "owner_only"
    with pytest.raises(CommerceError) as exc:
        payments.mark_user_paid(USER_A, plan="PRO")
    assert exc.value.code == "owner_only"
    assert payments.owner_marked_paid(USER_A, plan="PRO") is False
    # Free-text marking is gone from the signature entirely.
    with pytest.raises(TypeError):
        payments.mark_user_paid(USER_A, plan="PRO",
                                marked_by="anyone_at_all")


def test_r5_marking_refused_when_no_owner_configured(store, approved_gate,
                                                     payments):
    """Fail closed: a PaymentService with no owner_user_id wired
    refuses to mark anyone, even for the would-be owner id."""
    unconfigured = PaymentService(store=CommerceStore(),
                                  gate=approved_gate,
                                  stripe=payments.stripe,
                                  webhook_secret="whsec_test")
    with pytest.raises(CommerceError) as exc:
        unconfigured.mark_user_paid(USER_A, plan="PRO",
                                    caller_user_id=OWNER_ID)
    assert exc.value.code == "owner_identity_not_configured"


# ------------------------------------------------- C3-train (was unpinned)
def test_c3_train_5xx_records_unknown_booking(store, approved_gate):
    """Train 5xx -> unknown row with 'do NOT re-book', pinned at last:
    FailingRailProvider produces the rail 5xx the plain stub cannot."""
    tools = BookingTools(store=store, gate=approved_gate,
                         rail=FailingRailProvider())
    res = tools.book_train(USER_A, offer_id="rail-offer-1", passengers=[{}],
                           idempotency_key="idem-r5-train-5xx",
                           _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert "do NOT re-book" in res["booking"]["note"]
    rows = tools.list_bookings(USER_A, kind="train")
    assert len(rows) == 1 and rows[0]["status"] == "unknown"
