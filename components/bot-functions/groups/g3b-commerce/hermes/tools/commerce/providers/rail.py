"""Rail client — trains (candidate interface, NO live provider yet).

Research finding (2026-11-11, see PROVIDERS.md): there is no
self-serve rail booking API comparable to Duffel for flights.
Trainline, Deutsche Bahn and national operators expose booking only
through commercial / partner agreements; public APIs that exist are
timetable-only (no ticket issuance). So this module ships:

* ``RailProvider`` — the interface the booking tools call (search /
  book / status / cancel), with the exact request/response shapes the
  future provider must implement.
* ``RailUnavailable`` — raised by every method of the default client:
  the tool layer turns it into an honest "trains are not bookable in
  Selena yet" answer with the named gap, never a fake timetable.
* ``StubRailProvider`` — deterministic test double used by the test
  suite to prove the booking state machine end-to-end.
* ``FailingRailProvider`` — stub subclass whose booking fails with a
  rail 5xx, so the unknown-outcome path for trains is test-pinned
  (fix round 2, C3-train).

NAMED GAP (function 14, trains): unblocked by an owner decision to
pursue a Trainline / operator partner agreement + credentials.
Do NOT wire a timetable-only API and present it as booking.
"""

from __future__ import annotations

from ..errors import CommerceError, ProviderError


class RailUnavailable(CommerceError):
    def __init__(self):
        super().__init__(
            "rail_unavailable",
            "Train booking is not available in Selena yet: no self-serve "
            "rail booking provider exists — it needs a partner agreement "
            "(e.g. Trainline). Timetables are not tickets.")


class RailProvider:
    name = "rail"

    def search(self, *, origin: str, destination: str, date: str,
               passengers: int = 1) -> dict:  # pragma: no cover - interface
        raise NotImplementedError

    def book(self, *, offer_id: str, passengers: list[dict],
             idempotency_key: str) -> dict:  # pragma: no cover - interface
        raise NotImplementedError

    def get_booking(self, booking_id: str) -> dict:  # pragma: no cover
        raise NotImplementedError

    def cancel(self, booking_id: str) -> dict:  # pragma: no cover
        raise NotImplementedError


class UnavailableRailProvider(RailProvider):
    """Default wiring: every call honestly refuses."""

    def search(self, **kw):
        raise RailUnavailable()

    def book(self, **kw):
        raise RailUnavailable()

    def get_booking(self, booking_id):
        raise RailUnavailable()

    def cancel(self, booking_id):
        raise RailUnavailable()


class StubRailProvider(RailProvider):
    """Deterministic test double: one fixed journey, stable ids."""

    name = "rail-stub"

    def search(self, *, origin, destination, date, passengers=1):
        return {"data": [{"offer_id": "rail-offer-1", "origin": origin,
                          "destination": destination, "date": date,
                          "price_minor": 4599, "currency": "EGP",
                          "departure": "08:00", "arrival": "10:30",
                          "provider": "stub"}]}

    def book(self, *, offer_id, passengers, idempotency_key):
        return {"data": {"id": "rail-booking-1", "offer_id": offer_id,
                         "status": "confirmed",
                         "confirmation_code": "RAIL-AAAAAA"}}

    def get_booking(self, booking_id):
        return {"data": {"id": booking_id, "status": "confirmed"}}

    def cancel(self, booking_id):
        return {"data": {"id": booking_id, "status": "cancelled"}}


class FailingRailProvider(StubRailProvider):
    """Test double (fix round 2, C3-train): searches and cancels like
    the stub, but booking fails with a rail 5xx — so the booking
    tools' unknown-outcome path for trains can finally be pinned by
    a test. The plain stub cannot produce a 5xx, which is why the
    train-5xx row was code-wrapped but test-unproven until now."""

    name = "rail-stub-failing"

    def __init__(self, *, fail_status: int = 500):
        self.fail_status = fail_status

    def book(self, *, offer_id, passengers, idempotency_key):
        raise ProviderError(
            "rail", f"rail booking failed (HTTP {self.fail_status})",
            unknown_outcome=self.fail_status >= 500)
