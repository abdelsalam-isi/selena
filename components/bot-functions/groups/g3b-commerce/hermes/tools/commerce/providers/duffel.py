"""Duffel client — flights, stays (hotels) and rental cars (candidate).

Why Duffel (researched by meaning, 2026-11-11 — see PROVIDERS.md):
* One REST API for flights + hotels + cars; self-serve signup, test
  token from the dashboard, per-order pricing, no IATA accreditation
  needed (Duffel's own accreditation covers it).
* Test mode is a real sandbox: searches return Duffel Airways (IATA
  ZZ); no money moves, no real ticket is issued. Test data is NOT
  realistic schedules/prices — that is a documented limit, not a bug.
* Amadeus Self-Service — the old default — was decommissioned
  2026-07-17; only Enterprise (commercial agreement) remains, so it
  cannot be the first flight provider for Selena.

Documented Duffel flow (offer request -> offer -> order):
  1. POST /air/offer_requests  (search; returns offers, each with id)
  2. POST /air/orders with the chosen offer id + passengers + payment
     (create + pay in one step; Duffel holds no separate "hold" — the
     offer must be re-validated immediately before ordering because
     offers go stale quickly).
  3. GET /air/orders/{id}      (status); cancel is TWO steps
     (Duffel's own "Cancelling an Order" guide,
     duffel.com/docs/guides/cancelling-an-order, re-verified
     2026-11-11 in fix round 2 — the single
     POST /air/orders/{id}/actions/cancel this client used before
     is NOT in Duffel's API reference and is gone):
     POST /air/order_cancellations {"data": {"order_id": ...}}
     (returns an unconfirmed quote: refund_amount, refund_currency,
     refund_to, expires_at) ->
     POST /air/order_cancellations/{id}/actions/confirm
     (returns the quote with confirmed_at; the order is cancelled
     and the quoted refund applies). Only the most recent quote can
     be confirmed (else order_cancellation_stale). Cancellation also
     requires "cancel" in the order's available_actions — if it is
     absent, creating the quote fails and the booking stays as it
     was; the dashboard "Cancellation quote" flow is the fallback.
Stays — documented 4-step flow (Duffel Stays guide,
duffel.com/docs/guides/getting-started-with-stays; reworked in the
fix round 2026-11-11, D7 — the old /stays/search + {stay_offer_id}
shapes contradicted the guide and are gone):
  1. POST /stays/search — lat/lng + radius (``location``) or an
     ``accommodation.id``; returns search results, each with a
     ``search_result_id`` (``srr_…``) and the cheapest rate.
  2. POST /stays/search_results/{id}/actions/fetch_all_rates — all
     rooms/rates for the chosen result; each rate has ``rate.id``.
  3. POST /stays/quotes with ``{data: {rate_id}}`` — locks price and
     availability; returns ``quote.id`` (``quo_…``), valid minutes.
  4. POST /stays/bookings with ``{data: {quote_id, guests, email,
     phone_number, ...}}`` — creates the booking.
  GET /stays/bookings/{id}; POST /stays/bookings/{id}/actions/cancel.
  Stays needs a SEPARATE access request ("Request access to Duffel
  Stays") beyond the flights key (G-PROV-1b).
Cars: Duffel Cars launched 2026-04-28, Beta, pay-at-pickup. The client
shapes below (/cars/search, /cars/bookings) are UNVERIFIED guesses
pinned only by the stub — no live proof (G-PROV-1c) — and Duffel's
own docs say only accommodation flows book in the sandbox, so a
sandbox car booking is expected to fail. Do not present car booking
as proven.
Exact paths below follow Duffel's public REST docs as summarised in
PROVIDERS.md; the stub tests pin the request shapes, and live proof
against the real API is a NAMED GAP (needs a Duffel test key).

Auth: ``Duffel-Version: v2`` header + ``Authorization: Bearer <key>``.
The key is test (``duffel_test_...``) in test mode, live otherwise.
"""

from __future__ import annotations

from typing import Any

from ..errors import ProviderError, ValidationError
from ..transport import require_ok
from .base import ProviderClient


class DuffelClient(ProviderClient):
    name = "duffel"
    base_url_test = "https://api.duffel.com"
    base_url_live = "https://api.duffel.com"

    def _headers(self, extra=None):
        headers = super()._headers(extra)
        headers["Duffel-Version"] = "v2"
        return headers

    # -- flights --------------------------------------------------------
    def search_flights(self, *, origin: str, destination: str, departure_date: str,
                       return_date: str | None = None, adults: int = 1,
                       cabin: str = "economy") -> dict:
        if not origin or not destination or not departure_date:
            raise ValidationError("origin, destination and departure_date are required.")
        slices = [{"origin": origin, "destination": destination,
                   "departure_date": departure_date}]
        if return_date:
            slices.append({"origin": destination, "destination": origin,
                           "departure_date": return_date})
        body = {"data": {"slices": slices,
                         "passengers": [{"type": "adult"} for _ in range(max(1, adults))],
                         "cabin_class": cabin}}
        resp = self._post("/air/offer_requests", body, "duffel", "flight search")
        return resp

    def create_order(self, *, offer_id: str, passengers: list[dict],
                     payments: list[dict], idempotency_key: str) -> dict:
        body = {"data": {"type": "order", "selected_offers": [offer_id],
                         "passengers": passengers, "payments": payments}}
        return self._post("/air/orders", body, "duffel", "flight booking",
                          idempotency_key=idempotency_key)

    def get_order(self, order_id: str) -> dict:
        return self._get(f"/air/orders/{order_id}", "duffel", "order status")

    def create_order_cancellation(self, order_id: str) -> dict:
        """Step 1 of Duffel flight cancel: create an UNCONFIRMED
        cancellation quote for the order. Returns the Order
        Cancellation object (id ``ore_…``, refund_amount,
        refund_currency, refund_to, expires_at). Nothing is cancelled
        yet — the caller must review the quote, then confirm it."""
        body = {"data": {"order_id": order_id}}
        return self._post("/air/order_cancellations", body,
                          "duffel", "order cancellation quote")

    def confirm_order_cancellation(self, cancellation_id: str) -> dict:
        """Step 2 of Duffel flight cancel: confirm the most recent
        cancellation quote. Returns the quote with ``confirmed_at``
        set; the order is now cancelled and the quoted refund
        applies. Confirming a stale (non-latest) quote fails with
        ``order_cancellation_stale``."""
        return self._post(
            f"/air/order_cancellations/{cancellation_id}/actions/confirm",
            {"data": {}}, "duffel", "order cancellation confirmation")

    def cancel_order(self, order_id: str) -> dict:
        """Cancel a flight order, Duffel's documented two-step flow:
        create the cancellation quote, then confirm it. Returns the
        confirmed Order Cancellation object (with ``confirmed_at``
        and the refund preview). Either step failing raises
        ProviderError and the order is NOT shown as cancelled —
        a 5xx on either step is unknown_outcome, so the caller must
        leave the booking ``unknown``, never "cancelled"."""
        quote = self.create_order_cancellation(order_id)
        data = quote.get("data", quote)
        cancellation_id = data.get("id")
        if not cancellation_id:
            raise ProviderError(
                "duffel",
                "order cancellation quote returned no id — the order "
                "was not cancelled.")
        return self.confirm_order_cancellation(cancellation_id)

    # -- stays (hotels): documented 4-step flow -------------------------
    def search_stays(self, *, latitude: float | None = None,
                     longitude: float | None = None, radius_km: float = 5,
                     accommodation_id: str | None = None,
                     check_in: str, check_out: str,
                     guests: list[dict] | None = None, rooms: int = 1) -> dict:
        """Step 1: search by area (lat/lng + radius, km) or by one
        accommodation id. One of the two is required."""
        if accommodation_id:
            where: dict = {"accommodation": {"id": accommodation_id}}
        elif latitude is not None and longitude is not None:
            where = {"location": {
                "radius": radius_km,
                "geographic_coordinates": {"latitude": latitude,
                                           "longitude": longitude}}}
        else:
            raise ValidationError(
                "search_stays needs latitude+longitude or an accommodation_id.")
        body = {"data": {**where, "rooms": rooms,
                         "check_in_date": check_in, "check_out_date": check_out,
                         "guests": guests or [{"type": "adult"}]}}
        return self._post("/stays/search", body, "duffel", "stay search")

    def fetch_stay_rates(self, *, search_result_id: str) -> dict:
        """Step 2: all rooms/rates for one search result."""
        return self._post(
            f"/stays/search_results/{search_result_id}/actions/fetch_all_rates",
            {"data": {}}, "duffel", "stay rates fetch")

    def create_stay_quote(self, *, rate_id: str) -> dict:
        """Step 3: lock the price/availability of one rate."""
        body = {"data": {"rate_id": rate_id}}
        return self._post("/stays/quotes", body, "duffel", "stay quote creation")

    def book_stay(self, *, quote_id: str, guests: list[dict],
                  email: str, phone_number: str,
                  special_requests: str | None = None,
                  idempotency_key: str) -> dict:
        """Step 4: create the booking from a quote. Quotes expire
        within minutes — book promptly after quoting."""
        body: dict = {"data": {"quote_id": quote_id, "guests": guests,
                               "email": email, "phone_number": phone_number}}
        if special_requests:
            body["data"]["accommodation_special_requests"] = special_requests
        return self._post("/stays/bookings", body, "duffel", "stay booking",
                          idempotency_key=idempotency_key)

    def get_stay_booking(self, booking_id: str) -> dict:
        return self._get(f"/stays/bookings/{booking_id}", "duffel",
                         "stay booking lookup")

    def cancel_stay_booking(self, booking_id: str) -> dict:
        return self._post(f"/stays/bookings/{booking_id}/actions/cancel",
                          {"data": {}}, "duffel", "stay booking cancellation")

    # -- rental cars ------------------------------------------------------
    def search_cars(self, *, pickup_location: str, pickup_date: str,
                    dropoff_date: str, dropoff_location: str | None = None) -> dict:
        body = {"data": {"pickup_location": pickup_location,
                         "dropoff_location": dropoff_location or pickup_location,
                         "pickup_date": pickup_date, "dropoff_date": dropoff_date}}
        return self._post("/cars/search", body, "duffel", "car search")

    def book_car(self, *, car_offer_id: str, driver: dict,
                 idempotency_key: str) -> dict:
        body = {"data": {"car_offer_id": car_offer_id, "driver": driver}}
        return self._post("/cars/bookings", body, "duffel", "car booking",
                          idempotency_key=idempotency_key)


def normalise_offer(offer: dict) -> dict:
    """Reduce a Duffel offer to the stable fields the agent/UI need.
    Never passes traveller PII through."""
    data = offer.get("data", offer)
    return {
        "offer_id": data.get("id"),
        "total_amount": data.get("total_amount"),
        "total_currency": data.get("total_currency"),
        "slices": data.get("slices", []),
        "expires_at": data.get("expires_at"),
    }


def normalise_stay_search_result(result: dict) -> dict:
    """One Stays search result: the ``search_result_id`` the next steps
    need, the accommodation, and the cheapest rate the search returns."""
    data = result.get("data", result)
    acc = data.get("accommodation") or {}
    return {
        "search_result_id": data.get("search_result_id") or data.get("id"),
        "accommodation_id": acc.get("id") or data.get("accommodation_id"),
        "accommodation_name": acc.get("name") or data.get("name"),
        "cheapest_rate_total_amount": data.get("cheapest_rate_total_amount"),
        "cheapest_rate_currency": data.get("cheapest_rate_currency"),
    }


def normalise_stay_rates(raw: dict) -> list[dict]:
    """Rates from fetch_all_rates, tolerant of the response envelope:
    a list under ``data``/``rates``, or rate objects nested under a
    ``rate`` key. Each rate keeps its ``rate_id`` for quoting."""
    data = raw.get("data", raw)
    items = []
    if isinstance(data, dict):
        items = data.get("rates") or data.get("data") or []
    elif isinstance(data, list):
        items = data
    out = []
    for item in items:
        rate = item.get("rate", item) if isinstance(item, dict) else {}
        out.append({
            "rate_id": rate.get("id"),
            "total_amount": rate.get("total_amount"),
            "total_currency": rate.get("total_currency"),
            "room": (rate.get("room") or {}).get("name")
                    if isinstance(rate.get("room"), dict)
                    else rate.get("room"),
            "cancellation_policy": rate.get("cancellation_policy"),
        })
    return out
