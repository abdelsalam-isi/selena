"""Fix-round regression tests (review 2026-11-11, conditions C1–C7 + minors).

Every test pins a defect the reviewer reproduced empirically on a
fresh copy. Stub providers only; no network, no credentials.
"""

import os

import pytest

from conftest import OWNER_ID, USER_A, USER_B, duffel_stub, stripe_stub
from hermes.tools.commerce import (BookingTools, CommerceStore,
                                   DenyByDefaultGate, MarketplaceTools,
                                   Money, PaymentService, build_registry)
from hermes.tools.commerce.errors import (ApprovalRequired, CommerceError,
                                          NotFoundError, ProviderError,
                                          ValidationError)
from hermes.tools.commerce.gate_adapter import MONEY_TOOLS, READ_TOOLS
from hermes.tools.commerce.providers import (AmadeusClient, DuffelClient,
                                             StripeClient, TicketmasterClient)
from hermes.tools.commerce.transport import (HttpResponse, StubRoute,
                                             StubTransport, require_ok)

SENTINEL_ROOT = os.path.expanduser(
    "~/workspace/muse-replication-program-20261110/parallel/"
    "sentinel-surfaces/candidate/hermes")


def _fail_route(transport, method, path_contains, status):
    transport.routes = [r for r in transport.routes
                        if not (r.method == method and r.path_contains == path_contains)]
    # Insert FIRST: the stub matches on path substring, so a replacement
    # must win over broader routes (e.g. a 500 cancel route must win
    # over the generic 200 "/air/orders" route).
    transport.routes.insert(0, StubRoute(method, path_contains, status,
                                         {"error": "boom"}))


def _posts(transport, substr, exclude=None):
    return [c for c in transport.calls
            if c["method"] == "POST" and substr in c["url"]
            and (exclude is None or exclude not in c["url"])]


# ---------------------------------------------------------------- C1 (D1)
def test_c1_failed_flight_write_does_not_poison_key(bookings):
    _fail_route(bookings.duffel.transport, "POST", "/air/orders", 400)
    kwargs = dict(offer_id="off_1", passengers=[{"type": "adult"}],
                  payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
                  idempotency_key="idem-c1-400", _approval_id="appr_1")
    with pytest.raises(ProviderError):
        bookings.book_flight(USER_A, **kwargs)
    # Replay re-executes (never silently returns {}) — still raises.
    with pytest.raises(ProviderError):
        bookings.book_flight(USER_A, **kwargs)
    assert len(_posts(bookings.duffel.transport, "/air/orders", "cancel")) == 2
    # Provider recovers: the SAME key now succeeds.
    bookings.duffel.transport.routes = [
        r for r in bookings.duffel.transport.routes
        if not (r.method == "POST" and r.path_contains == "/air/orders")]
    bookings.duffel.transport.add("POST", "/air/orders", 200, {
        "data": {"id": "ord_9", "booking_reference": "ZZZZZZ"}})
    booked = bookings.book_flight(USER_A, **kwargs)
    assert booked["status"] == "confirmed"


def test_c1_failed_payment_does_not_poison_key_and_leaves_no_row(payments):
    _fail_route(payments.stripe.transport, "POST", "/payment_intents", 400)
    kwargs = dict(purpose="plan:PRO", amount=Money(100, "USD"),
                  idempotency_key="idem-c1-pay", _approval_id="appr_1")
    with pytest.raises(ProviderError):
        payments.create_payment_order(USER_A, **kwargs)
    assert payments.list_payment_orders(USER_A) == []
    with pytest.raises(ProviderError):
        payments.create_payment_order(USER_A, **kwargs)
    assert len(_posts(payments.stripe.transport, "/payment_intents")) == 2
    payments.stripe.transport.routes = [
        r for r in payments.stripe.transport.routes
        if not (r.method == "POST" and r.path_contains == "/payment_intents")]
    payments.stripe.transport.add("POST", "/payment_intents", 200, {
        "data": {"id": "pi_test_1", "status": "succeeded"}})
    order = payments.create_payment_order(USER_A, **kwargs)
    assert order["status"] == "succeeded"


def test_c1_idempotency_key_namespaced_by_kind(store):
    store.store_idempotency_result(USER_A, "k1", "kind_a", {"a": 1})
    assert store.claim_idempotency(USER_A, "k1", "kind_b") is None
    assert store.claim_idempotency(USER_A, "k1", "kind_a") == {"a": 1}


def test_c1_stale_unfinished_claim_is_not_a_result(store):
    # A pre-fix entry (claimed, result None) must not replay as {}.
    data = store._load(USER_A)
    data.setdefault("idempotency", {})["book_flight:stale"] = {
        "kind": "book_flight", "result": None, "user_id": USER_A}
    store._save(USER_A, data)
    assert store.claim_idempotency(USER_A, "stale", "book_flight") is None


def test_c1_refund_replay_returns_stored_result(payments):
    order = payments.create_payment_order(
        USER_A, purpose="marketplace:x", amount=Money(10000, "USD"),
        idempotency_key="idem-c1-ref-1", _approval_id="appr_1")
    refunded = payments.refund_payment(USER_A, order_id=order["id"],
                                       idempotency_key="idem-c1-ref-2",
                                       _approval_id="appr_1")
    assert refunded["status"] == "refunded"
    replay = payments.refund_payment(USER_A, order_id=order["id"],
                                     idempotency_key="idem-c1-ref-2",
                                     _approval_id="appr_1")
    assert replay["status"] == "refunded"
    assert len(_posts(payments.stripe.transport, "/refunds")) == 1


# ---------------------------------------------------------------- C2 (D2+D3)
def _listing_with_open_offer(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Used camera", price=Money(12000, "EGP"),
        condition="good", _approval_id="appr_1")
    offer = marketplace.make_offer(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        amount=Money(10000, "EGP"), _approval_id="appr_1")
    return listing, offer


def test_c2_buy_without_accepted_offer_refused(marketplace):
    listing, offer = _listing_with_open_offer(marketplace)
    # Zero decisions so far: the offer is merely open.
    with pytest.raises(ValidationError, match="accepted"):
        marketplace.buy_listing(
            USER_B, listing_id=listing["id"], seller_id=USER_A,
            offer_id=offer["id"], amount=Money(10000, "EGP"),
            idempotency_key="idem-c2-1", _approval_id="appr_1")
    assert marketplace.get_listing(USER_A, listing_id=listing["id"])["status"] \
        == "offer_pending"


def test_c2_buy_with_never_made_offer_refused(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Bike", price=Money(9000, "EGP"), condition="good",
        _approval_id="appr_1")
    with pytest.raises(NotFoundError):
        marketplace.buy_listing(
            USER_B, listing_id=listing["id"], seller_id=USER_A,
            offer_id="off_never_made", amount=Money(9000, "EGP"),
            idempotency_key="idem-c2-2", _approval_id="appr_1")
    assert marketplace.get_listing(USER_A, listing_id=listing["id"])["status"] == "active"


def test_c2_buy_after_decline_and_wrong_amount_refused(marketplace):
    listing, offer = _listing_with_open_offer(marketplace)
    marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=False,
                             buyer_id=USER_B, _approval_id="appr_1")
    with pytest.raises(ValidationError, match="accepted"):
        marketplace.buy_listing(
            USER_B, listing_id=listing["id"], seller_id=USER_A,
            offer_id=offer["id"], amount=Money(10000, "EGP"),
            idempotency_key="idem-c2-3", _approval_id="appr_1")
    listing2, offer2 = _listing_with_open_offer(marketplace)
    marketplace.decide_offer(USER_A, offer_id=offer2["id"], accept=True,
                             buyer_id=USER_B, _approval_id="appr_1")
    with pytest.raises(ValidationError, match="equal the accepted offer"):
        marketplace.buy_listing(
            USER_B, listing_id=listing2["id"], seller_id=USER_A,
            offer_id=offer2["id"], amount=Money(9999, "EGP"),
            idempotency_key="idem-c2-4", _approval_id="appr_1")


def test_c2_buy_own_listing_refused(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Thing", price=Money(1000, "EGP"), condition="new",
        _approval_id="appr_1")
    with pytest.raises(ValidationError, match="own listing"):
        marketplace.buy_listing(
            USER_A, listing_id=listing["id"], seller_id=USER_A,
            offer_id="off_x", amount=Money(1000, "EGP"),
            idempotency_key="idem-c2-5", _approval_id="appr_1")


def test_c2_accept_without_payments_wired_fails_closed(store, approved_gate):
    tools = MarketplaceTools(store=store, gate=approved_gate,
                             payment_service=None)
    listing = tools.create_listing(USER_A, title="Thing", price=Money(1000, "EGP"),
                                   condition="new", _approval_id="appr_1")
    offer = tools.make_offer(USER_B, listing_id=listing["id"], seller_id=USER_A,
                             amount=Money(900, "EGP"), _approval_id="appr_1")
    with pytest.raises(CommerceError) as exc:
        tools.decide_offer(USER_A, offer_id=offer["id"], accept=True,
                           buyer_id=USER_B, _approval_id="appr_1")
    assert exc.value.code == "provider_not_connected"
    # The offer stays open: no half-accepted state.
    assert tools.list_offers_for_listing(USER_A, listing_id=listing["id"])[0]["status"] == "open"


def test_c2_buy_replay_returns_stored_result(marketplace):
    listing, offer = _listing_with_open_offer(marketplace)
    marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=True,
                             buyer_id=USER_B, _approval_id="appr_1")
    kwargs = dict(listing_id=listing["id"], seller_id=USER_A,
                  offer_id=offer["id"], amount=Money(10000, "EGP"),
                  idempotency_key="idem-c2-replay", _approval_id="appr_1")
    first = marketplace.buy_listing(USER_B, **kwargs)
    assert first["listing_status"] == "sold"
    second = marketplace.buy_listing(USER_B, **kwargs)
    assert second["listing_status"] == "sold"
    assert second["payment_order"]["id"] == first["payment_order"]["id"]
    # And a NEW key after the sale still refuses (listing is sold).
    with pytest.raises(ValidationError, match="not open for sale"):
        marketplace.buy_listing(USER_B, **{**kwargs, "idempotency_key": "idem-c2-new"})


# ---------------------------------------------------------------- C3 (D4)
def _stay_kwargs():
    return dict(quote_id="quo_1",
                guests=[{"given_name": "Test", "family_name": "User",
                         "born_on": "1990-01-15"}],
                email="user@example.com", phone_number="+201000000000",
                idempotency_key="idem-c3-stay", _approval_id="appr_1")


def test_c3_hotel_5xx_records_unknown_booking(bookings):
    _fail_route(bookings.duffel.transport, "POST", "/stays/bookings", 500)
    res = bookings.book_hotel(USER_A, **_stay_kwargs())
    assert res["status"] == "unknown"
    assert "do NOT re-book" in res["booking"]["note"]
    rows = bookings.list_bookings(USER_A, kind="hotel")
    assert len(rows) == 1 and rows[0]["status"] == "unknown"


def test_c3_car_5xx_records_unknown_booking(bookings):
    _fail_route(bookings.duffel.transport, "POST", "/cars/bookings", 500)
    res = bookings.book_car(USER_A, car_offer_id="car_1", driver={},
                            idempotency_key="idem-c3-car", _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert bookings.list_bookings(USER_A, kind="car")[0]["status"] == "unknown"


def test_c3_restaurant_5xx_records_unknown_booking(bookings):
    _fail_route(bookings.opentable.transport, "POST",
                "/v2/booking/12345/reservations", 500)
    res = bookings.book_restaurant(
        USER_A, rid="12345", party_size=2, datetime_local="2026-11-12T19:30",
        first_name="Test", last_name="User", email="user@example.com",
        phone="+201000000000", idempotency_key="idem-c3-ot",
        _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert bookings.list_bookings(USER_A, kind="restaurant")[0]["status"] == "unknown"


def test_c3_purchase_5xx_records_unknown_booking(bookings):
    _fail_route(bookings.shopify_ucp.transport, "POST", "/checkout/complete", 500)
    res = bookings.purchase_product(USER_A, checkout_id="chk_1",
                                    wallet_provider="shop-pay",
                                    idempotency_key="idem-c3-ucp",
                                    _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert bookings.list_bookings(USER_A, kind="purchase")[0]["status"] == "unknown"


def test_c3_payment_5xx_records_unknown_order(payments):
    _fail_route(payments.stripe.transport, "POST", "/payment_intents", 500)
    order = payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(100, "USD"),
        idempotency_key="idem-c3-pay", _approval_id="appr_1")
    assert order["status"] == "unknown"
    assert "do NOT re-pay" in order["note"]
    rows = payments.list_payment_orders(USER_A)
    assert len(rows) == 1 and rows[0]["status"] == "unknown"
    # Refresh cannot resolve an order with no intent id — it stays unknown.
    assert payments.refresh_payment_order(
        USER_A, order_id=order["id"], _approval_id="appr_1")["status"] == "unknown"


def test_c3_refund_5xx_records_unknown_order(payments):
    order = payments.create_payment_order(
        USER_A, purpose="marketplace:x", amount=Money(10000, "USD"),
        idempotency_key="idem-c3-ref-1", _approval_id="appr_1")
    _fail_route(payments.stripe.transport, "POST", "/refunds", 500)
    refunded = payments.refund_payment(USER_A, order_id=order["id"],
                                       idempotency_key="idem-c3-ref-2",
                                       _approval_id="appr_1")
    assert refunded["status"] == "unknown"
    assert refunded["refund_unknown"] is True
    assert "do NOT re-refund" in refunded["note"]
    # Refresh must not silently flip an unknown refund back to succeeded.
    assert payments.refresh_payment_order(
        USER_A, order_id=order["id"], _approval_id="appr_1")["status"] == "unknown"


def test_c3_plan_checkout_5xx_records_unknown_order(payments):
    _fail_route(payments.stripe.transport, "POST", "/checkout/sessions", 500)
    order = payments.create_plan_checkout(
        USER_A, plan="PRO", success_url="https://selena.test/ok",
        cancel_url="https://selena.test/cancel",
        idempotency_key="idem-c3-chk", _approval_id="appr_1")
    assert order["status"] == "unknown"
    assert order["checkout_session_id"] is None
    assert payments.list_payment_orders(USER_A)[0]["status"] == "unknown"


# ---------------------------------------------------------------- C4 (D5)
def test_c4_hotel_cancel_is_provider_backed(bookings):
    stay = bookings.book_hotel(USER_A, **_stay_kwargs())
    bookings.duffel.transport.calls.clear()
    cancelled = bookings.cancel_booking(USER_A, booking_id=stay["id"],
                                        idempotency_key="idem-c4-hotel",
                                        _approval_id="appr_1")
    assert cancelled["status"] == "cancelled"
    urls = [c["url"] for c in bookings.duffel.transport.calls]
    assert any("/stays/bookings/staybk_1/actions/cancel" in u for u in urls)


def test_c4_purchase_cancel_is_provider_backed(bookings):
    order = bookings.purchase_product(USER_A, checkout_id="chk_1",
                                      wallet_provider="shop-pay",
                                      idempotency_key="idem-c4-ucp-1",
                                      _approval_id="appr_1")
    bookings.shopify_ucp.transport.calls.clear()
    cancelled = bookings.cancel_booking(USER_A, booking_id=order["id"],
                                        idempotency_key="idem-c4-ucp-2",
                                        _approval_id="appr_1")
    assert cancelled["status"] == "cancelled"
    urls = [c["url"] for c in bookings.shopify_ucp.transport.calls]
    assert any("/checkout/cancel" in u for u in urls)


def test_c4_car_cancel_refused_and_row_stays_confirmed(bookings):
    car = bookings.book_car(USER_A, car_offer_id="car_1", driver={},
                            idempotency_key="idem-c4-car-1", _approval_id="appr_1")
    before = len(bookings.duffel.transport.calls)
    with pytest.raises(CommerceError) as exc:
        bookings.cancel_booking(USER_A, booking_id=car["id"],
                                idempotency_key="idem-c4-car-2",
                                _approval_id="appr_1")
    assert exc.value.code == "cancel_not_supported"
    assert bookings.get_booking(USER_A, booking_id=car["id"])["status"] == "confirmed"
    assert len(bookings.duffel.transport.calls) == before


def test_c4_cancel_uses_its_idempotency_key_once(bookings):
    booked = bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key="idem-c4-fl-1", _approval_id="appr_1")
    bookings.duffel.transport.calls.clear()
    bookings.cancel_booking(USER_A, booking_id=booked["id"],
                            idempotency_key="idem-c4-cancel", _approval_id="appr_1")
    bookings.cancel_booking(USER_A, booking_id=booked["id"],
                            idempotency_key="idem-c4-cancel", _approval_id="appr_1")
    # The two-step Duffel cancel ran exactly once per step: one
    # cancellation-quote create, one confirm — never the old single
    # POST /air/orders/{id}/actions/cancel (fix round 2, R1).
    creates = _posts(bookings.duffel.transport, "/air/order_cancellations",
                     "actions/confirm")
    confirms = _posts(bookings.duffel.transport,
                       "/air/order_cancellations/ore_1/actions/confirm")
    assert len(creates) == 1
    assert len(confirms) == 1
    assert not any("/air/orders/ord_1/actions/cancel" in c["url"]
                   for c in bookings.duffel.transport.calls)


def test_c4_cancel_5xx_marks_booking_unknown_not_cancelled(bookings):
    booked = bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key="idem-c4-fl-2", _approval_id="appr_1")
    # A 5xx on the CONFIRM step (the second step of the two-step
    # Duffel cancel) leaves the booking unknown, never "cancelled"
    # (fix round 2, R1 — the old single cancel action no longer exists).
    _fail_route(bookings.duffel.transport, "POST",
                "/air/order_cancellations/ore_1/actions/confirm", 500)
    res = bookings.cancel_booking(USER_A, booking_id=booked["id"],
                                  idempotency_key="idem-c4-cancel-5xx",
                                  _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert "do NOT assume cancelled" in res["note"]


# ---------------------------------------------------------------- C5 (D6)
def test_c5_gate_sets_match_registry_exactly(bookings, payments, marketplace, tickets):
    reg = build_registry(bookings=bookings, payments=payments,
                         marketplace=marketplace, tickets=tickets)
    assert len(reg) == 39
    safe = {n for n, s in reg.items() if s.risk == "safe"}
    sensitive = {n for n, s in reg.items() if s.risk == "sensitive"}
    assert len(safe) == 22 and len(sensitive) == 17
    assert READ_TOOLS == safe
    assert MONEY_TOOLS == sensitive
    assert "hold_offer" not in READ_TOOLS | MONEY_TOOLS
    assert "confirm_payment" not in READ_TOOLS | MONEY_TOOLS
    assert "hold_flight_offer" in READ_TOOLS  # d15: hold is SAFE


def test_c5_gate_never_denies_a_registry_tool_as_unknown():
    gate = DenyByDefaultGate()
    for tool in READ_TOOLS:
        assert gate.guard(user_id=USER_A, tool=tool, action=tool, args={}).allowed is True
    for tool in MONEY_TOOLS:
        dec = gate.guard(user_id=USER_A, tool=tool, action=tool, args={})
        assert dec.allowed is False
        assert "Unknown tool" not in dec.reason


def test_c5_sensitive_tools_require_approval(payments, marketplace, store, gate):
    # withdraw_listing, add/remove wallet method: denied without approval.
    listing = marketplace.create_listing(
        USER_A, title="Thing", price=Money(1000, "EGP"), condition="new",
        _approval_id="appr_1")
    unapproved = MarketplaceTools(store=store, gate=gate,
                                  payment_service=payments)
    with pytest.raises(ApprovalRequired):
        unapproved.withdraw_listing(USER_A, listing_id=listing["id"])
    denied_payments = PaymentService(store=store, gate=gate,
                                     stripe=payments.stripe,
                                     webhook_secret="whsec_test")
    with pytest.raises(ApprovalRequired):
        denied_payments.add_wallet_method(USER_A, stripe_payment_method_id="pm_x",
                                          brand="Visa", last4="4242",
                                          exp_month=1, exp_year=2030)
    method = payments.add_wallet_method(USER_A, stripe_payment_method_id="pm_x",
                                        brand="Visa", last4="4242",
                                        exp_month=1, exp_year=2030,
                                        _approval_id="appr_1")
    with pytest.raises(ApprovalRequired):
        denied_payments.remove_wallet_method(USER_A, method_id=method["id"])
    removed = payments.remove_wallet_method(USER_A, method_id=method["id"],
                                            _approval_id="appr_1")
    assert removed["removed"] is True


def test_c5_refresh_payment_order_is_gated_when_gate_configured(payments, store, gate):
    order = payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(100, "USD"),
        idempotency_key="idem-c5-ref", _approval_id="appr_1")
    # Refresh is a SAFE read: the gate is consulted, and a valid user
    # is allowed without an approval id.
    denied = PaymentService(store=store, gate=gate,
                            stripe=payments.stripe,
                            webhook_secret="whsec_test")
    assert denied.refresh_payment_order(USER_A, order_id=order["id"])["id"] == order["id"]
    # But the gate is genuinely consulted: an unresolvable identity is
    # denied fail-closed instead of reading.
    with pytest.raises(ApprovalRequired):
        denied.refresh_payment_order("unknown", order_id=order["id"])


# ---------------------------------------------------------------- C6 (D7)
def test_c6_duffel_stays_uses_documented_four_step_flow(bookings):
    hotels = bookings.search_hotels(USER_A, latitude=30.05, longitude=31.23,
                                    radius_km=5, check_in="2026-12-01",
                                    check_out="2026-12-03")
    assert hotels["search_results"][0]["search_result_id"] == "srr_1"
    bookings.fetch_stay_rates(USER_A, search_result_id="srr_1")
    bookings.create_stay_quote(USER_A, rate_id="rat_1")
    bookings.book_hotel(USER_A, **_stay_kwargs())
    urls = [c["url"] for c in bookings.duffel.transport.calls]
    steps = ["/stays/search",
             "/stays/search_results/srr_1/actions/fetch_all_rates",
             "/stays/quotes", "/stays/bookings"]
    idx = [next(i for i, u in enumerate(urls) if s in u) for s in steps]
    assert idx == sorted(idx)  # steps happen in documented order
    search_body = next(c["json_body"] for c in bookings.duffel.transport.calls
                       if "/stays/search" in c["url"])
    assert search_body["data"]["location"]["geographic_coordinates"] == {
        "latitude": 30.05, "longitude": 31.23}
    assert search_body["data"]["check_in_date"] == "2026-12-01"
    book_body = next(c["json_body"] for c in bookings.duffel.transport.calls
                     if c["url"].endswith("/stays/bookings"))
    assert book_body["data"]["quote_id"] == "quo_1"
    assert "stay_offer_id" not in book_body["data"]
    with pytest.raises(ValidationError):
        bookings.search_hotels(USER_A, check_in="2026-12-01",
                               check_out="2026-12-03")


def test_c6_opentable_uses_documented_v2_paths_and_request_id(bookings):
    bookings.search_restaurants(USER_A, query="Test Bistro", city="Cairo")
    bookings.search_restaurant_availability(
        USER_A, rid="12345", start_datetime="2026-11-12T19:30", party_size=2)
    bookings.book_restaurant(
        USER_A, rid="12345", party_size=2, datetime_local="2026-11-12T19:30",
        first_name="Test", last_name="User", email="user@example.com",
        phone="+201000000000", idempotency_key="idem-c6-ot",
        _approval_id="appr_1")
    calls = bookings.opentable.transport.calls
    urls = [c["url"] for c in calls]
    assert any("/directory/v1/restaurants" in u for u in urls)
    assert any("/v2/booking/12345/availability" in u for u in urls)
    assert any("/v2/booking/12345/slot-locks" in u for u in urls)
    book_call = next(c for c in calls
                     if c["method"] == "POST"
                     and "/v2/booking/12345/reservations" in c["url"])
    assert book_call["headers"].get("X-Request-Id") == "idem-c6-ot"
    assert book_call["json_body"]["reservationToken"] == "tok_1"
    assert not any("/restaurants/lookup" in u for u in urls)
    assert not any("/restaurants/12345/availability" in u for u in urls)


# ---------------------------------------------------------------- C7 (D8+D9+D10)
def test_c7_stripe_goes_through_transport_with_form_body(payments):
    payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(45000, "EGP"),
        idempotency_key="idem-c7-1", _approval_id="appr_1")
    call = next(c for c in payments.stripe.transport.calls
                if "/payment_intents" in c["url"])
    assert call["form_body"]["amount"] == 45000
    assert call["form_body"]["currency"] == "egp"
    assert call["json_body"] is None  # no more {"_form": ...} shim
    assert call["headers"].get("Idempotency-Key") == "idem-c7-1"


def test_c7_stripe_4xx_is_not_unknown_5xx_is(payments):
    _fail_route(payments.stripe.transport, "POST", "/payment_intents", 400)
    with pytest.raises(ProviderError) as exc:
        payments.create_payment_order(
            USER_A, purpose="plan:PRO", amount=Money(100, "USD"),
            idempotency_key="idem-c7-4xx", _approval_id="appr_1")
    assert exc.value.unknown_outcome is False
    assert payments.list_payment_orders(USER_A) == []
    _fail_route(payments.stripe.transport, "POST", "/payment_intents", 500)
    with pytest.raises(ProviderError) as exc:
        payments.stripe.create_payment_intent(
            amount_minor=100, currency="USD", idempotency_key="idem-c7-5xx")
    assert exc.value.unknown_outcome is True


def test_c7_plan_checkout_is_idempotent(payments):
    kwargs = dict(plan="PRO", success_url="https://selena.test/ok",
                  cancel_url="https://selena.test/cancel",
                  idempotency_key="idem-c7-chk", _approval_id="appr_1")
    first = payments.create_plan_checkout(USER_A, **kwargs)
    second = payments.create_plan_checkout(USER_A, **kwargs)
    assert first["id"] == second["id"]
    assert len(_posts(payments.stripe.transport, "/checkout/sessions")) == 1


def test_c7_unresolved_surrogate_payment_method_refused(payments):
    before = len(payments.stripe.transport.calls)
    with pytest.raises(ValidationError, match="unresolved vault surrogate"):
        payments.create_payment_order(
            USER_A, purpose="plan:PRO", amount=Money(100, "USD"),
            payment_method_id="{{vault:stripe:abcd}}",
            idempotency_key="idem-c7-vault", _approval_id="appr_1")
    assert payments.list_payment_orders(USER_A) == []
    assert len(payments.stripe.transport.calls) == before


def test_c7_vault_reuse_claim_removed():
    from hermes.tools.commerce import vault_adapter
    assert not hasattr(vault_adapter, "SENTINEL_VAULT_AVAILABLE")
    import pathlib
    src = pathlib.Path(vault_adapter.__file__).read_text()
    # No probe flag is DEFINED any more (the docstring may still name
    # the removed flag when explaining the correction).
    assert "SENTINEL_VAULT_AVAILABLE =" not in src
    assert "find_spec" not in src


# ---------------------------------------------------------------- minors
def test_d2_hard_block_and_grace_are_asserted():
    from hermes.tools.commerce import PLANS
    assert PLANS["FREE"]["hard_block_tokens"] == 350_000
    assert PLANS["FREE"]["grace_ceiling_tokens"] == 349_999


def test_d5_money_from_dict_rejects_floats_and_major_renders_jpy():
    with pytest.raises(ValidationError):
        Money.from_dict({"amount_minor": 12.5, "currency": "USD"})
    with pytest.raises(ValidationError):
        Money.from_dict({"amount_minor": "1200", "currency": "USD"})
    assert Money.from_dict({"amount_minor": 1200, "currency": "USD"}).amount_minor == 1200
    assert Money(450, "JPY").major == "450 JPY"
    assert Money(45000, "EGP").major == "450.00 EGP"


def test_d7_webhook_recognised_event_is_recorded(payments):
    import hashlib
    import hmac
    import json
    import time
    payload = json.dumps({"id": "evt_9", "type": "payment_intent.succeeded"}).encode()
    ts = int(time.time())
    sig = hmac.new(b"whsec_test", f"{ts}.{payload.decode()}".encode(),
                   hashlib.sha256).hexdigest()
    out = payments.handle_webhook(payload=payload,
                                  signature_header=f"t={ts},v1={sig}")
    assert out["applied"].startswith("recorded")
    assert len(payments.webhook_events) == 1
    assert payments.webhook_events[0]["event_id"] == "evt_9"


def test_d8_search_flights_handles_list_data_and_get_5xx_not_unknown():
    t = StubTransport()
    t.add("POST", "/air/offer_requests", 200, {"data": [
        {"id": "off_L", "total_amount": "99.00", "total_currency": "USD"}]})
    client = DuffelClient(api_key="k", transport=t)
    tools = BookingTools(store=CommerceStore(), gate=DenyByDefaultGate(),
                         duffel=client)
    res = tools.search_flights(USER_A, origin="CAI", destination="DXB",
                               departure_date="2026-12-01")
    assert res["offers"][0]["offer_id"] == "off_L"
    with pytest.raises(ProviderError) as exc:
        require_ok(HttpResponse(500, {}), "x", "a read")
    assert exc.value.unknown_outcome is False
    with pytest.raises(ProviderError) as exc:
        require_ok(HttpResponse(500, {}), "x", "a write", is_write=True)
    assert exc.value.unknown_outcome is True


def test_d9_ticketmaster_encodes_params_and_amadeus_token_is_form():
    t = StubTransport()
    client = TicketmasterClient(api_key="tm_key", transport=t)
    url = client._url("/discovery/v2/events",
                      {"keyword": "rock concert", "city": None})
    assert " " not in url
    assert "rock+concert" in url or "rock%20concert" in url
    t2 = StubTransport()
    t2.add("POST", "/v1/security/oauth2/token", 200,
           {"access_token": "tok_amadeus"})
    am = AmadeusClient(api_key="am_id", client_secret="am_secret", transport=t2)
    assert am.get_access_token() == "tok_amadeus"
    call = t2.calls[0]
    assert call["form_body"]["grant_type"] == "client_credentials"
    assert call["form_body"]["client_id"] == "am_id"
    assert call["json_body"] is None


def test_d11_decide_offer_validates_buyer_id(marketplace):
    listing, offer = _listing_with_open_offer(marketplace)
    with pytest.raises(ValidationError, match="does not match"):
        marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=False,
                                 buyer_id="user_someone_else")
    # buyer_id is optional: omitting it still works (decline is gated
    # since fix round 2, n1, so the approval id is passed).
    decided = marketplace.decide_offer(USER_A, offer_id=offer["id"], accept=False,
                                       _approval_id="appr_1")
    assert decided["status"] == "declined"


def test_d14_owner_marked_paid_model(payments):
    assert payments.owner_marked_paid(USER_A, plan="PRO") is False
    assert payments.paid_plan_eligible(USER_A, plan="PRO") is False
    # Owner identity is enforced in code (fix round 2, n4): the proven
    # owner caller succeeds, and the mark records that caller id.
    marked = payments.mark_user_paid(USER_A, plan="PRO",
                                     caller_user_id=OWNER_ID)
    assert marked["marked_by"] == OWNER_ID
    assert payments.owner_marked_paid(USER_A, plan="PRO") is True
    # Marked but no succeeded order yet: still not eligible.
    assert payments.paid_plan_eligible(USER_A, plan="PRO") is False
    payments.create_payment_order(
        USER_A, purpose="plan:PRO", amount=Money(45000, "EGP"),
        idempotency_key="idem-d14-1", _approval_id="appr_1")
    assert payments.paid_plan_eligible(USER_A, plan="PRO") is True
    # Another plan is not covered by the PRO mark/order.
    assert payments.paid_plan_eligible(USER_A, plan="MAX") is False
    with pytest.raises(ValidationError):
        payments.mark_user_paid(USER_A, plan="FREE",
                                caller_user_id=OWNER_ID)


def test_sentinel_adapter_default_proposal_path_denies_fail_closed():
    if not os.path.isdir(SENTINEL_ROOT):
        pytest.skip("W23 Sentinel candidate tree not present on this machine")
    import sys
    sys.path.insert(0, SENTINEL_ROOT)
    from sentinel.gate import Sentinel  # noqa: E402
    from hermes.tools.commerce.gate_adapter import SentinelGateAdapter  # noqa: E402
    adapter = SentinelGateAdapter(Sentinel())  # no proposal_factory
    read = adapter.guard(user_id=USER_A, tool="search_flights",
                         action="search_flights", args={})
    money = adapter.guard(user_id=USER_A, tool="book_flight",
                          action="book_flight", args={})
    assert read.allowed is False
    assert money.allowed is False
    assert read.reason and money.reason
