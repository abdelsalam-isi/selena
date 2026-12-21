"""Shared test fixtures for G3b commerce (candidate, stub-only).

No network, no credentials, no live services. Every provider is a
StubTransport with deterministic routes.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from hermes.tools.commerce import (BookingTools, CommerceStore,  # noqa: E402
                                   DenyByDefaultGate, MarketplaceTools,
                                   Money, PaymentService, TicketTools)
from hermes.tools.commerce.providers import (DuffelClient,  # noqa: E402
                                             EbayBrowseClient, OpenTableClient,
                                             ShopifyUcpClient, StripeClient,
                                             StubRailProvider,
                                             TicketmasterClient)
from hermes.tools.commerce.transport import StubTransport  # noqa: E402

USER_A = "user_alice"
USER_B = "user_bob"
# The Selena owner's user id, as wired into PaymentService by the
# test deployment (fix round 2, n4): mark_user_paid only accepts
# this caller. It is a deployment-wired constant here; at live wiring
# it must come from the authenticated owner session (G-PROV-9).
OWNER_ID = "user_owner"


def duffel_stub():
    t = StubTransport()
    t.add("POST", "/air/offer_requests", 200, {
        "data": {"offers": [
            {"id": "off_1", "total_amount": "123.45", "total_currency": "USD",
             "expires_at": "2026-11-12T00:00:00Z",
             "slices": [{"origin": {"iata_code": "CAI"},
                         "destination": {"iata_code": "DXB"}}]}]}})
    # Flight cancel is Duffel's two-step flow (fix round 2, R1):
    # create the cancellation quote, then confirm it. More-specific
    # routes first: the confirm URL also contains
    # "/air/order_cancellations", so the confirm route must win over
    # the create route on substring match.
    t.add("POST", "/air/order_cancellations/ore_1/actions/confirm", 200,
          {"data": {"id": "ore_1", "order_id": "ord_1",
                    "refund_amount": "90.80", "refund_currency": "USD",
                    "refund_to": "original_form_of_payment",
                    "confirmed_at": "2026-11-11T05:00:00Z"}})
    t.add("POST", "/air/order_cancellations", 200,
          {"data": {"id": "ore_1", "order_id": "ord_1",
                    "refund_amount": "90.80", "refund_currency": "USD",
                    "refund_to": "original_form_of_payment",
                    "expires_at": "2026-11-12T00:00:00Z"}})
    t.add("POST", "/air/orders", 200, {
        "data": {"id": "ord_1", "booking_reference": "ABCDEF",
                 "total_amount": "123.45", "total_currency": "USD"}})
    # Duffel Stays — documented 4-step flow (search -> rates -> quote -> book).
    # NOTE: the stub matches on path substring, so more-specific routes
    # go FIRST: "/stays/search" would otherwise also match the
    # fetch_all_rates URL, and "/stays/bookings" the cancel URL.
    t.add("POST", "/stays/search_results/srr_1/actions/fetch_all_rates", 200,
          {"data": [{"id": "rat_1", "total_amount": "120.00",
                     "total_currency": "USD"}]})
    t.add("POST", "/stays/bookings/staybk_1/actions/cancel", 200,
          {"data": {"id": "staybk_1", "status": "cancelled"}})
    t.add("POST", "/stays/search", 200, {"data": [
        {"search_result_id": "srr_1",
         "accommodation": {"id": "acc_1", "name": "Nile Hotel"},
         "cheapest_rate_total_amount": "120.00",
         "cheapest_rate_currency": "USD"}]})
    t.add("POST", "/stays/quotes", 200,
          {"data": {"id": "quo_1", "rate_id": "rat_1",
                    "total_amount": "120.00", "total_currency": "USD"}})
    t.add("POST", "/stays/bookings", 200,
          {"data": {"id": "staybk_1", "booking_reference": "STAY-ABC"}})
    t.add("POST", "/cars/search", 200, {"data": [{"id": "car_1"}]})
    t.add("POST", "/cars/bookings", 200, {"data": {"id": "carbk_1"}})
    return t


def stripe_stub():
    t = StubTransport()
    t.add("POST", "/payment_intents", 200, {
        "data": {"id": "pi_test_1", "status": "succeeded"}})
    t.add("GET", "/payment_intents/pi_test_1", 200, {
        "data": {"id": "pi_test_1", "status": "succeeded"}})
    t.add("POST", "/refunds", 200, {"data": {"id": "re_test_1"}})
    t.add("POST", "/checkout/sessions", 200, {
        "data": {"id": "cs_test_1", "url": "https://checkout.stripe.test/pay/cs_test_1"}})
    return t


@pytest.fixture
def store():
    return CommerceStore(base_dir=None)


@pytest.fixture
def gate():
    return DenyByDefaultGate()


@pytest.fixture
def approved_gate(gate):
    gate.approve("appr_1")
    return gate


@pytest.fixture
def bookings(store, approved_gate):
    return BookingTools(store=store, gate=approved_gate,
                        duffel=DuffelClient(api_key="duffel_test_key",
                                            transport=duffel_stub()),
                        opentable=OpenTableClient(
                            api_key="ot_test_key",
                            transport=_opentable_stub()),
                        rail=StubRailProvider(),
                        shopify_ucp=ShopifyUcpClient(
                            api_key="ucp_test_key",
                            transport=_ucp_stub()))


def _opentable_stub():
    t = StubTransport()
    t.add("GET", "/directory/v1/restaurants", 200,
          {"data": [{"rid": "12345", "name": "Test Bistro"}]})
    t.add("GET", "/v2/booking/12345/availability", 200,
          {"data": [{"datetime": "2026-11-12T19:30", "available": True}]})
    t.add("POST", "/v2/booking/12345/slot-locks", 200,
          {"data": {"reservation_token": "tok_1"}})
    t.add("POST", "/v2/booking/12345/reservations", 200,
          {"data": {"confirmationId": "OT-CONF-1"}})
    t.add("DELETE", "/v2/booking/12345/reservations/OT-CONF-1", 200,
          {"data": {"id": "OT-CONF-1", "status": "cancelled"}})
    return t


def _ucp_stub():
    t = StubTransport()
    t.add("POST", "/checkout/complete", 200,
          {"data": {"order_id": "ucp_ord_1", "id": "ucp_ord_1"}})
    t.add("POST", "/checkout/cancel", 200,
          {"data": {"id": "ucp_ord_1", "status": "cancelled"}})
    return t


@pytest.fixture
def payments(store, approved_gate):
    return PaymentService(store=store, gate=approved_gate,
                          stripe=StripeClient(api_key="sk_test_key",
                                              transport=stripe_stub()),
                          price_ids={"PRO": "price_test_pro"},
                          webhook_secret="whsec_test",
                          owner_user_id=OWNER_ID)


@pytest.fixture
def marketplace(store, approved_gate, payments):
    t = StubTransport()
    t.add("GET", "/buy/browse/v1/item_summary/search", 200, {
        "data": {"itemSummaries": [
            {"itemId": "v1|1|0", "title": "Used camera",
             "price": {"value": "120.00", "currency": "USD"},
             "condition": "USED_GOOD",
             "itemWebUrl": "https://www.ebay.test/itm/1"}]}})
    return MarketplaceTools(store=store, gate=approved_gate,
                            ebay=EbayBrowseClient(api_key="ebay_test_key",
                                                  transport=t),
                            payment_service=payments)


@pytest.fixture
def tickets():
    t = StubTransport()
    t.add("GET", "/discovery/v2/events", 200, {
        "_embedded": {"events": [
            {"id": "ev_1", "name": "Test Concert",
             "url": "https://www.ticketmaster.test/event/ev_1",
             "dates": {"start": {"localDate": "2026-12-01",
                                 "localTime": "20:00"},
                       "timezone": "Africa/Cairo",
                       "status": {"code": "onsale"}},
             "_embedded": {"venues": [{"name": "Cairo Hall",
                                       "city": {"name": "Cairo"}}]},
             "priceRanges": [{"min": 50, "max": 150, "currency": "EGP"}]}]}})
    t.add("GET", "/discovery/v2/events/ev_1", 200, {
        "id": "ev_1", "name": "Test Concert",
        "url": "https://www.ticketmaster.test/event/ev_1",
        "dates": {"start": {"localDate": "2026-12-01"}, "status": {"code": "onsale"}},
        "_embedded": {"venues": [{"name": "Cairo Hall", "city": {"name": "Cairo"}}]},
        "priceRanges": []})
    return TicketTools(ticketmaster=TicketmasterClient(api_key="tm_test_key",
                                                      transport=t))
