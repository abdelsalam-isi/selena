"""Booking tools tests — function 14 (stub providers only)."""

import pytest

from conftest import USER_A, USER_B
from hermes.tools.commerce import Money
from hermes.tools.commerce.errors import (ApprovalRequired, CommerceError,
                                          NotFoundError, ProviderError,
                                          ValidationError)
from hermes.tools.commerce.providers.rail import RailUnavailable


def test_search_flights_returns_stub_offer(bookings):
    res = bookings.search_flights(USER_A, origin="CAI", destination="DXB",
                                  departure_date="2026-12-01")
    assert res["provider"] == "duffel"
    assert res["offers"][0]["offer_id"] == "off_1"
    assert res["offers"][0]["total_amount"] == "123.45"


def test_hold_then_book_flight_happy_path(bookings):
    held = bookings.hold_flight_offer(USER_A, offer={"offer_id": "off_1",
                                                     "total_amount": "123.45",
                                                     "total_currency": "USD"})
    assert held["status"] == "held"
    booked = bookings.book_flight(
        USER_A, offer_id="off_1",
        passengers=[{"type": "adult", "given_name": "Test", "family_name": "User"}],
        payments=[{"type": "balance", "amount": "123.45", "currency": "USD"}],
        idempotency_key="idem-flight-1", _approval_id="appr_1")
    assert booked["status"] == "confirmed"
    assert booked["confirmation_code"] == "ABCDEF"
    assert bookings.get_booking(USER_A, booking_id=booked["id"])["status"] == "confirmed"


def test_book_flight_replay_returns_same_booking_no_second_charge(bookings):
    kwargs = dict(offer_id="off_1",
                  passengers=[{"type": "adult"}],
                  payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
                  idempotency_key="idem-flight-replay", _approval_id="appr_1")
    first = bookings.book_flight(USER_A, **kwargs)
    second = bookings.book_flight(USER_A, **kwargs)
    assert first["id"] == second["id"]
    # Provider saw exactly one POST /air/orders.
    posts = [c for c in bookings.duffel.transport.calls
             if c["method"] == "POST" and "/air/orders" in c["url"]
             and "cancel" not in c["url"]]
    assert len(posts) == 1


def test_book_flight_without_approval_denied(bookings, store, gate):
    from hermes.tools.commerce import BookingTools
    from hermes.tools.commerce.providers import DuffelClient
    from conftest import duffel_stub
    denied = BookingTools(store=store, gate=gate,
                          duffel=DuffelClient(api_key="k", transport=duffel_stub()))
    with pytest.raises(ApprovalRequired):
        denied.book_flight(USER_A, offer_id="off_1", passengers=[{}],
                           payments=[{}], idempotency_key="x-noappr")


def test_book_flight_without_idempotency_key_refused(bookings):
    with pytest.raises(ValidationError):
        bookings.book_flight(USER_A, offer_id="off_1", passengers=[{}],
                             payments=[{}], idempotency_key="")


def test_booking_isolation_other_user_cannot_read(bookings):
    booked = bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key="idem-iso-1", _approval_id="appr_1")
    # Another user's namespace simply has no such record: the read
    # fails as not-found (existence is never confirmed across users).
    with pytest.raises(NotFoundError):
        bookings.get_booking(USER_B, booking_id=booked["id"])
    assert bookings.list_bookings(USER_B) == []
    assert len(bookings.list_bookings(USER_A)) == 1


def test_cancel_booking_then_cancel_again_is_noop(bookings):
    booked = bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key="idem-cancel-1", _approval_id="appr_1")
    cancelled = bookings.cancel_booking(USER_A, booking_id=booked["id"],
                                        idempotency_key="idem-cancel-2",
                                        _approval_id="appr_1")
    assert cancelled["status"] == "cancelled"
    again = bookings.cancel_booking(USER_A, booking_id=booked["id"],
                                    idempotency_key="idem-cancel-3",
                                    _approval_id="appr_1")
    assert again["status"] == "cancelled"


def test_hotel_car_and_train_stub_paths(bookings):
    # Duffel Stays documented 4-step flow: search -> rates -> quote -> book.
    hotels = bookings.search_hotels(USER_A, latitude=30.05, longitude=31.23,
                                    radius_km=5,
                                    check_in="2026-12-01", check_out="2026-12-03")
    assert hotels["search_results"][0]["search_result_id"] == "srr_1"
    assert hotels["search_results"][0]["accommodation_name"] == "Nile Hotel"
    rates = bookings.fetch_stay_rates(USER_A, search_result_id="srr_1")
    assert rates["rates"][0]["rate_id"] == "rat_1"
    quote = bookings.create_stay_quote(USER_A, rate_id="rat_1")
    assert quote["quote_id"] == "quo_1"
    stay = bookings.book_hotel(
        USER_A, quote_id="quo_1",
        guests=[{"given_name": "Test", "family_name": "User",
                 "born_on": "1990-01-15"}],
        email="user@example.com", phone_number="+201000000000",
        idempotency_key="idem-stay-1", _approval_id="appr_1")
    assert stay["status"] == "confirmed"
    assert stay["confirmation_code"] == "STAY-ABC"
    cars = bookings.search_cars(USER_A, pickup_location="CAI",
                                pickup_date="2026-12-01", dropoff_date="2026-12-05")
    assert cars["offers"][0]["id"] == "car_1"
    car = bookings.book_car(USER_A, car_offer_id="car_1", driver={},
                            idempotency_key="idem-car-1", _approval_id="appr_1")
    assert car["status"] == "confirmed"
    trains = bookings.search_trains(USER_A, origin="Cairo", destination="Alex",
                                    date="2026-12-02")
    assert trains["offers"][0]["offer_id"] == "rail-offer-1"
    train = bookings.book_train(USER_A, offer_id="rail-offer-1",
                                passengers=[{}], idempotency_key="idem-rail-1",
                                _approval_id="appr_1")
    assert train["status"] == "confirmed"


def test_restaurant_lookup_availability_book(bookings):
    found = bookings.search_restaurants(USER_A, query="Test Bistro", city="Cairo")
    assert found["restaurants"]["data"][0]["rid"] == "12345"
    avail = bookings.search_restaurant_availability(
        USER_A, rid="12345", start_datetime="2026-11-12T19:30", party_size=2)
    assert avail["data"][0]["available"] is True
    booked = bookings.book_restaurant(
        USER_A, rid="12345", party_size=2, datetime_local="2026-11-12T19:30",
        first_name="Test", last_name="User", email="user@example.com",
        phone="+201000000000", idempotency_key="idem-ot-1", _approval_id="appr_1")
    assert booked["status"] == "confirmed"
    assert booked["provider_booking_id"] == "OT-CONF-1"


def test_restaurant_party_over_20_refused(bookings):
    with pytest.raises(ValidationError):
        bookings.search_restaurant_availability(
            USER_A, rid="12345", start_datetime="2026-11-12T19:30", party_size=25)


def test_rail_unavailable_client_refuses_honestly():
    from hermes.tools.commerce import BookingTools, CommerceStore, DenyByDefaultGate
    from hermes.tools.commerce.providers import UnavailableRailProvider
    tools = BookingTools(store=CommerceStore(), gate=DenyByDefaultGate(),
                         rail=UnavailableRailProvider())
    with pytest.raises(RailUnavailable):
        tools.search_trains(USER_A, origin="Cairo", destination="Alex",
                            date="2026-12-02")


def test_provider_failure_unknown_outcome_marks_booking_unknown(bookings):
    from hermes.tools.commerce.transport import StubTransport
    bookings.duffel.transport.routes = [
        r for r in bookings.duffel.transport.routes
        if not (r.method == "POST" and r.path_contains == "/air/orders")]
    bookings.duffel.transport.add("POST", "/air/orders", 500, {"error": "boom"})
    res = bookings.book_flight(
        USER_A, offer_id="off_1", passengers=[{"type": "adult"}],
        payments=[{"type": "balance", "amount": "1", "currency": "USD"}],
        idempotency_key="idem-500-1", _approval_id="appr_1")
    assert res["status"] == "unknown"
    assert "do NOT re-book" in res["booking"]["note"]
