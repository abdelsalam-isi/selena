"""Hermes booking tools — function 14 (candidate).

Flow every booking follows (search -> hold/validate -> book -> confirm):
  1. SEARCH (read, no approval): provider search, results normalised
     to a stable shape; prices are the provider's, quoted as-is, with
     an expiry where the provider gives one.
  2. HOLD / VALIDATE: flights have no separate hold in Duffel — the
     offer is re-validated immediately before ordering (offers go
     stale). The tool records a ``hold`` row (status ``held``) with the
     offer snapshot + expiry so the UI can show "held until …".
     Hotels (Duffel Stays) DO have a documented multi-step flow:
     search -> fetch rates -> quote (locks price, no money) -> book
     from the quote. Restaurants (OpenTable v2) lock the slot (5 min)
     and then book with the lock token.
  3. BOOK (money, needs approval): gate guard first; idempotency key
     required — a replay returns the stored booking, never a second
     charge. On success the row becomes ``confirmed`` with the
     provider confirmation id. On provider failure with unknown
     outcome the row becomes ``unknown`` — the tool says "check
     before retrying", it NEVER auto-retries a charge. A deterministic
     failure (4xx/validation) claims NO idempotency key, so the same
     key can be retried. (Fix round 2026-11-11, D1/D4.)
  4. CANCEL (money-affecting, needs approval): provider cancel, row
     becomes ``cancelled``; refunds, where the provider gives them,
     are recorded as a linked PaymentOrder (payments.py). Hotel and
     purchase cancels call the provider; car cancel is REFUSED (no
     verified Duffel Cars cancel path — the provider booking stays
     live, so Selena must not show "cancelled"). Cancel is idempotent
     on its own idempotency key (D5/d13).

§36: every method takes ``user_id`` first; the store enforces it; a
booking row is readable only by its owner. Traveller PII (names,
emails, phones) is accepted only from the user / wallet profile and
is stored in the user's own store file, never in a shared table.
"""

from __future__ import annotations

import time
import uuid

from .errors import (ApprovalRequired, CommerceError, ProviderError,
                     ValidationError)
from .gate_adapter import GateDecision
from .providers.amadeus import AmadeusClient
from .providers.duffel import (DuffelClient, normalise_offer,
                               normalise_stay_rates,
                               normalise_stay_search_result)
from .providers.opentable import OpenTableClient
from .providers.rail import RailProvider, UnavailableRailProvider
from .providers.shopify_ucp import ShopifyUcpClient
from .store import CommerceStore

BOOKING_KINDS = ("flight", "hotel", "restaurant", "car", "train", "purchase")

# confirmed | cancelled | unknown | held (offer held, not yet booked)
TERMINAL = ("confirmed", "cancelled")

UNKNOWN_NOTE = ("Provider outcome unknown — check before retrying; "
                "do NOT re-book.")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _require_gate(gate, *, user_id, tool, action, args, destination=None):
    if gate is None:
        raise ApprovalRequired("No gate configured — money actions are denied fail-closed.")
    decision: GateDecision = gate.guard(user_id=user_id, tool=tool, action=action,
                                        args=dict(args), destination=destination)
    if not decision.allowed:
        raise ApprovalRequired(decision.reason)
    return decision


class BookingTools:
    """One instance per deployment wiring; providers injected."""

    def __init__(self, *, store: CommerceStore, gate=None,
                 duffel: DuffelClient | None = None,
                 amadeus: AmadeusClient | None = None,
                 opentable: OpenTableClient | None = None,
                 rail: RailProvider | None = None,
                 shopify_ucp: ShopifyUcpClient | None = None):
        self.store = store
        self.gate = gate
        self.duffel = duffel
        self.amadeus = amadeus
        self.opentable = opentable
        self.rail = rail or UnavailableRailProvider()
        self.shopify_ucp = shopify_ucp

    # -- helpers --------------------------------------------------------
    def _provider_or_missing(self, client, name: str):
        if client is None:
            raise CommerceError("provider_not_connected",
                                f"{name} is not connected yet — see PROVIDERS.md "
                                "for what unblocks it.")
        return client

    def _record(self, user_id, kind, status, **fields):
        rec = {"kind": kind, "status": status, "created_at": int(time.time()),
               **fields}
        return self.store.put(user_id, "bookings", rec.get("id") or _new_id("bk"), rec)

    def _idempotent(self, user_id, key, kind, fn):
        """Run fn() once per key; replay returns the stored result.
        A failed fn() claims nothing — the replay re-executes (the
        provider-side Idempotency-Key header still makes the provider
        call itself once). An unknown-outcome fn() returns its
        ``unknown`` record instead of raising, so that result IS
        stored and a replay returns the same unknown row."""
        prior = self.store.claim_idempotency(user_id, key, kind)
        if prior is not None:
            return prior
        result = fn()
        self.store.store_idempotency_result(user_id, key, kind, result)
        return result

    def _book_with_unknown(self, user_id, kind, fn, **fields):
        """Run a provider write for one booking. On a 5xx/network
        failure whose outcome is unknown, record an ``unknown`` row
        (with "do NOT re-book") and return it instead of raising with
        no record at all (D4 — applied to EVERY money write, not just
        flights). Deterministic failures propagate: no row, no claim."""
        try:
            return fn()
        except ProviderError as exc:
            if exc.unknown_outcome:
                rec = self._record(user_id, kind, "unknown",
                                   note=UNKNOWN_NOTE, **fields)
                return {"status": "unknown", "booking": rec}
            raise

    # -- flights ---------------------------------------------------------
    def search_flights(self, user_id, *, origin, destination, departure_date,
                       return_date=None, adults=1, cabin="economy"):
        client = self._provider_or_missing(self.duffel, "Duffel (flights)")
        raw = client.search_flights(origin=origin, destination=destination,
                                    departure_date=departure_date,
                                    return_date=return_date, adults=adults,
                                    cabin=cabin)
        # The provider may return offers as a dict, a single offer, or
        # a bare list under "data" — never crash on the shape (d8).
        data = raw.get("data", raw)
        if isinstance(data, dict):
            offers = data.get("offers") or []
            if isinstance(offers, dict):
                offers = [offers]
        elif isinstance(data, list):
            offers = data
        else:
            offers = []
        return {"offers": [normalise_offer(o) for o in offers],
                "provider": "duffel", "mode": client.mode,
                "note": "Test-mode offers are Duffel Airways (ZZ) and are "
                        "not realistic schedules or prices." if client.mode == "test" else ""}

    def hold_flight_offer(self, user_id, *, offer: dict):
        """Record the chosen offer as held (validate-before-book step).
        No money moves; the offer may still expire at the provider."""
        if not offer.get("offer_id"):
            raise ValidationError("offer_id is required to hold an offer.")
        return self._record(user_id, "flight", "held", offer_id=offer["offer_id"],
                            total_amount=offer.get("total_amount"),
                            total_currency=offer.get("total_currency"),
                            expires_at=offer.get("expires_at"))

    def book_flight(self, user_id, *, offer_id, passengers, payments,
                    idempotency_key, _approval_id=None):
        client = self._provider_or_missing(self.duffel, "Duffel (flights)")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for booking.")
        if not passengers or not payments:
            raise ValidationError("passengers and payments are required.")
        _require_gate(self.gate, user_id=user_id, tool="book_flight",
                      action="book_flight",
                      args={"offer_id": offer_id, "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination="duffel")

        def _do():
            def _write():
                raw = client.create_order(offer_id=offer_id, passengers=passengers,
                                          payments=payments,
                                          idempotency_key=idempotency_key)
                data = raw.get("data", raw)
                return self._record(user_id, "flight", "confirmed",
                                    provider_booking_id=data.get("id"),
                                    offer_id=offer_id,
                                    confirmation_code=data.get("booking_reference"),
                                    total_amount=data.get("total_amount"),
                                    total_currency=data.get("total_currency"))
            return self._book_with_unknown(user_id, "flight", _write,
                                           offer_id=offer_id)
        return self._idempotent(user_id, idempotency_key, "book_flight", _do)

    def cancel_booking(self, user_id, *, booking_id, idempotency_key,
                       _approval_id=None):
        """Cancel a booking. Provider-backed wherever a provider cancel
        exists (flight / hotel / restaurant / train / purchase); car
        cancel is REFUSED — no verified Duffel Cars cancel path, so
        flipping the row to "cancelled" would lie while the provider
        booking stays live (D5). The caller's idempotency key makes
        the cancel itself once-only (d13); an already-cancelled row is
        a no-op. A provider 5xx on the cancel leaves the row
        ``unknown`` (cancel outcome unknown), never "cancelled".
        Cancelling an ``unknown``-outcome booking is REFUSED outright
        (fix round 2, n3): its existence at the provider is unknown —
        it may well exist and stay live/chargeable — so Selena must
        never show it as "cancelled" with zero provider calls. The
        row stays ``unknown`` until the outcome is reconciled first.
        Flight cancel is Duffel's two-step flow (create the
        cancellation quote, then confirm it); the quoted refund is
        recorded on the row when the confirm succeeds."""
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for cancellation.")
        rec = self.store.get(user_id, "bookings", booking_id)
        if rec["status"] == "cancelled":
            return rec  # already cancelled — idempotent no-op
        if rec["status"] == "unknown":
            # Fix round 2 (n3): a booking whose outcome is unknown may
            # exist at the provider. Refuse — never flip it to
            # "cancelled" with zero provider calls. Reconcile the
            # outcome first, then cancel the confirmed booking.
            raise CommerceError(
                "cancel_unknown_outcome",
                "This booking's outcome is unknown — it may exist at "
                "the provider. Check and reconcile it before "
                "cancelling; it cannot be marked cancelled as-is.")
        _require_gate(self.gate, user_id=user_id, tool="cancel_booking",
                      action="cancel_booking",
                      args={"booking_id": booking_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination=rec.get("kind"))
        kind = rec.get("kind")
        provider_id = rec.get("provider_booking_id")

        def _do():
            if provider_id:
                if kind == "flight":
                    client = self._provider_or_missing(self.duffel, "Duffel (flights)")
                    # Two-step Duffel cancel (fix round 2, R1): create
                    # the quote, then confirm it. The confirmed quote
                    # carries the refund preview — record it on the row.
                    confirmed = client.cancel_order(provider_id)
                    data = (confirmed.get("data") or confirmed) if isinstance(confirmed, dict) else {}
                    rec["cancellation_id"] = data.get("id")
                    rec["cancellation_refund_amount"] = data.get("refund_amount")
                    rec["cancellation_refund_currency"] = data.get("refund_currency")
                    rec["cancellation_refund_to"] = data.get("refund_to")
                elif kind == "hotel":
                    client = self._provider_or_missing(self.duffel, "Duffel Stays")
                    client.cancel_stay_booking(provider_id)
                elif kind == "restaurant":
                    client = self._provider_or_missing(self.opentable, "OpenTable")
                    client.cancel_reservation(rid=rec.get("rid", ""),
                                              confirmation_id=provider_id)
                elif kind == "train":
                    self.rail.cancel(provider_id)
                elif kind == "purchase":
                    client = self._provider_or_missing(self.shopify_ucp, "Shopify UCP")
                    client.cancel_order(checkout_id=rec.get("checkout_id") or provider_id)
                elif kind == "car":
                    raise CommerceError(
                        "cancel_not_supported",
                        "Car bookings cannot be cancelled from Selena: "
                        "Duffel Cars has no verified provider cancel path "
                        "(and sandbox car booking is unavailable). Contact "
                        "the rental provider directly to cancel.")
                else:
                    raise CommerceError("cancel_not_supported",
                                        f"Bookings of kind '{kind}' cannot be "
                                        "cancelled from Selena yet.")
            rec["status"] = "cancelled"
            rec["cancelled_at"] = int(time.time())
            return self.store.put(user_id, "bookings", booking_id, rec)

        def _guarded():
            try:
                return _do()
            except ProviderError as exc:
                if exc.unknown_outcome:
                    rec["status"] = "unknown"
                    rec["note"] = ("Cancellation outcome unknown — check "
                                   "before retrying; do NOT assume cancelled.")
                    return self.store.put(user_id, "bookings", booking_id, rec)
                raise
        return self._idempotent(user_id, idempotency_key, "cancel_booking", _guarded)

    # -- hotels (Duffel Stays: search -> rates -> quote -> book) ---------
    def search_hotels(self, user_id, *, location=None, latitude=None,
                      longitude=None, radius_km=5, accommodation_id=None,
                      check_in, check_out, guests=2, rooms=1,
                      provider="duffel"):
        """Duffel Stays search: by area (latitude/longitude + radius_km)
        or by one accommodation id. Returns search results keyed by
        ``search_result_id`` — the next step is fetch_stay_rates.
        Amadeus (alternate, Enterprise-gated) searches by city code
        in ``location``."""
        if provider == "amadeus":
            if not location:
                raise ValidationError("location (city code) is required for Amadeus.")
            client = self._provider_or_missing(self.amadeus, "Amadeus (hotels)")
            hotels = client.list_hotels(city_code=location)
            ids = [h.get("hotelId") for h in (hotels.get("data") or [])[:5]
                   if h.get("hotelId")]
            if not ids:
                return {"offers": [], "provider": "amadeus",
                        "note": "No hotels returned for this city in test data."}
            raw = client.search_hotel_offers(hotel_ids=ids, check_in=check_in,
                                             check_out=check_out, adults=guests)
            return {"offers": raw.get("data") or [], "provider": "amadeus"}
        client = self._provider_or_missing(self.duffel, "Duffel Stays (hotels)")
        raw = client.search_stays(latitude=latitude, longitude=longitude,
                                  radius_km=radius_km,
                                  accommodation_id=accommodation_id,
                                  check_in=check_in, check_out=check_out,
                                  guests=[{"type": "adult"} for _ in range(max(1, guests))],
                                  rooms=rooms)
        data = raw.get("data", raw)
        results = data if isinstance(data, list) else []
        return {"search_results": [normalise_stay_search_result(r) for r in results],
                "provider": "duffel",
                "note": "Duffel Stays needs separate access (G-PROV-1b); "
                        "rates are fetched per search result, then quoted."}

    def fetch_stay_rates(self, user_id, *, search_result_id: str):
        """Duffel Stays step 2: all rooms/rates for one search result.
        Read-only; returns rates with ``rate_id`` for quoting."""
        client = self._provider_or_missing(self.duffel, "Duffel Stays (hotels)")
        raw = client.fetch_stay_rates(search_result_id=search_result_id)
        return {"rates": normalise_stay_rates(raw), "provider": "duffel"}

    def create_stay_quote(self, user_id, *, rate_id: str):
        """Duffel Stays step 3: lock the price/availability of one rate.
        No money moves; the quote (``quote_id``) expires within
        minutes — book promptly after quoting."""
        if not rate_id:
            raise ValidationError("rate_id is required to quote a stay.")
        client = self._provider_or_missing(self.duffel, "Duffel Stays (hotels)")
        raw = client.create_stay_quote(rate_id=rate_id)
        data = raw.get("data", raw)
        return {"quote_id": data.get("id"), "rate_id": rate_id,
                "expires_at": data.get("expires_at"),
                "total_amount": data.get("total_amount"),
                "total_currency": data.get("total_currency"),
                "provider": "duffel",
                "note": "Quote expires within minutes — book promptly."}

    def book_hotel(self, user_id, *, quote_id, guests, email=None,
                   phone_number=None, special_requests=None,
                   idempotency_key, provider="duffel", _approval_id=None):
        """Duffel Stays step 4: book from a quote (``quote_id``). For
        Amadeus the same parameter carries the Amadeus offer id."""
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for booking.")
        if not quote_id:
            raise ValidationError("quote_id is required for booking.")
        _require_gate(self.gate, user_id=user_id, tool="book_hotel",
                      action="book_hotel",
                      args={"quote_id": quote_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination=provider)
        client = self._provider_or_missing(
            self.duffel if provider == "duffel" else self.amadeus,
            "hotel provider")

        def _do():
            def _write():
                if provider == "amadeus":
                    raw = client.book_hotel(offer_id=quote_id, guests=guests,
                                            payments=[], idempotency_key=idempotency_key)
                else:
                    if not email or not phone_number:
                        raise ValidationError(
                            "email and phone_number are required for a stay booking.")
                    raw = client.book_stay(quote_id=quote_id, guests=guests,
                                           email=email, phone_number=phone_number,
                                           special_requests=special_requests,
                                           idempotency_key=idempotency_key)
                data = raw.get("data", raw)
                return self._record(user_id, "hotel", "confirmed",
                                    provider_booking_id=data.get("id"),
                                    offer_id=quote_id,
                                    confirmation_code=data.get("booking_reference"))
            return self._book_with_unknown(user_id, "hotel", _write,
                                           offer_id=quote_id)
        return self._idempotent(user_id, idempotency_key, "book_hotel", _do)

    # -- restaurants -------------------------------------------------------
    def search_restaurants(self, user_id, *, query, city=None):
        client = self._provider_or_missing(self.opentable, "OpenTable")
        return {"restaurants": client.lookup_restaurant(query=query, city=city),
                "provider": "opentable"}

    def search_restaurant_availability(self, user_id, *, rid, start_datetime,
                                       party_size):
        client = self._provider_or_missing(self.opentable, "OpenTable")
        return client.search_availability(rid=rid, start_datetime=start_datetime,
                                          party_size=party_size)

    def book_restaurant(self, user_id, *, rid, party_size, datetime_local,
                        first_name, last_name, email, phone,
                        special_request=None, idempotency_key, _approval_id=None):
        """OpenTable Consumer API v2: lock the slot (5 min), then make
        the reservation with the lock token. The lock is released if
        the booking itself fails."""
        client = self._provider_or_missing(self.opentable, "OpenTable")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for booking.")
        _require_gate(self.gate, user_id=user_id, tool="book_restaurant",
                      action="book_restaurant",
                      args={"rid": rid, "datetime": datetime_local,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination="opentable")

        def _do():
            def _write():
                lock = client.lock_slot(rid=rid, datetime_local=datetime_local,
                                        party_size=party_size,
                                        idempotency_key=idempotency_key)
                lock_data = lock.get("data", lock)
                token = lock_data.get("reservation_token") or lock_data.get("id")
                if not token:
                    raise ProviderError("opentable",
                                        "slot lock returned no reservation token.")
                try:
                    raw = client.book(rid=rid, party_size=party_size,
                                      datetime_local=datetime_local,
                                      first_name=first_name, last_name=last_name,
                                      email=email, phone=phone,
                                      special_request=special_request,
                                      reservation_token=token,
                                      idempotency_key=idempotency_key)
                except Exception:
                    try:
                        client.release_slot_lock(rid=rid, reservation_token=token)
                    except Exception:  # noqa: BLE001 - lock expires in 5 min anyway
                        pass
                    raise
                data = raw.get("data", raw)
                return self._record(user_id, "restaurant", "confirmed",
                                    rid=rid, provider_booking_id=data.get("confirmationId")
                                    or data.get("id"),
                                    party_size=party_size,
                                    datetime_local=datetime_local)
            return self._book_with_unknown(user_id, "restaurant", _write, rid=rid)
        return self._idempotent(user_id, idempotency_key, "book_restaurant", _do)

    # -- cars --------------------------------------------------------------
    def search_cars(self, user_id, *, pickup_location, pickup_date,
                    dropoff_date, dropoff_location=None):
        client = self._provider_or_missing(self.duffel, "Duffel (cars)")
        raw = client.search_cars(pickup_location=pickup_location,
                                 pickup_date=pickup_date,
                                 dropoff_date=dropoff_date,
                                 dropoff_location=dropoff_location)
        return {"offers": raw.get("data") or [], "provider": "duffel"}

    def book_car(self, user_id, *, car_offer_id, driver, idempotency_key,
                 _approval_id=None):
        client = self._provider_or_missing(self.duffel, "Duffel (cars)")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for booking.")
        _require_gate(self.gate, user_id=user_id, tool="book_car",
                      action="book_car",
                      args={"car_offer_id": car_offer_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination="duffel")

        def _do():
            def _write():
                raw = client.book_car(car_offer_id=car_offer_id, driver=driver,
                                      idempotency_key=idempotency_key)
                data = raw.get("data", raw)
                return self._record(user_id, "car", "confirmed",
                                    provider_booking_id=data.get("id"),
                                    offer_id=car_offer_id)
            return self._book_with_unknown(user_id, "car", _write,
                                           offer_id=car_offer_id)
        return self._idempotent(user_id, idempotency_key, "book_car", _do)

    # -- trains --------------------------------------------------------------
    def search_trains(self, user_id, *, origin, destination, date, passengers=1):
        raw = self.rail.search(origin=origin, destination=destination,
                               date=date, passengers=passengers)
        return {"offers": (raw.get("data") or []), "provider": self.rail.name}

    def book_train(self, user_id, *, offer_id, passengers, idempotency_key,
                   _approval_id=None):
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for booking.")
        _require_gate(self.gate, user_id=user_id, tool="book_train",
                      action="book_train",
                      args={"offer_id": offer_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination="rail")

        def _do():
            def _write():
                raw = self.rail.book(offer_id=offer_id, passengers=passengers,
                                     idempotency_key=idempotency_key)
                data = raw.get("data", raw)
                return self._record(user_id, "train", "confirmed",
                                    provider_booking_id=data.get("id"),
                                    offer_id=offer_id,
                                    confirmation_code=data.get("confirmation_code"))
            return self._book_with_unknown(user_id, "train", _write,
                                           offer_id=offer_id)
        return self._idempotent(user_id, idempotency_key, "book_train", _do)

    # -- purchases -------------------------------------------------------------
    def search_products(self, user_id, *, query, max_price_minor=None,
                        currency="USD"):
        # Purchases search reuses the marketplace eBay Browse client when
        # wired; otherwise the caller uses Shopify catalog search.
        # Kept minimal: the purchase flow itself is book/purchase below.
        # NOTE: deliberately NOT a registry tool (it always raises) —
        # the gate's tool sets are derived from the registry, so this
        # name is intentionally absent there.
        raise CommerceError(
            "search_not_wired",
            "Product search is served by the marketplace module (eBay "
            "Browse) or the merchant catalog — call those tools directly.")

    def purchase_product(self, user_id, *, checkout_id, wallet_provider,
                         payment_method_id=None, idempotency_key,
                         _approval_id=None):
        client = self._provider_or_missing(self.shopify_ucp, "Shopify UCP")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for purchase.")
        _require_gate(self.gate, user_id=user_id, tool="purchase_product",
                      action="purchase_product",
                      args={"checkout_id": checkout_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id},
                      destination="shopify-ucp")

        def _do():
            def _write():
                raw = client.complete_checkout(checkout_id=checkout_id,
                                               wallet_provider=wallet_provider,
                                               payment_method_id=payment_method_id,
                                               idempotency_key=idempotency_key)
                data = raw.get("data", raw)
                return self._record(user_id, "purchase", "confirmed",
                                    provider_booking_id=data.get("order_id")
                                    or data.get("id"),
                                    checkout_id=checkout_id)
            return self._book_with_unknown(user_id, "purchase", _write,
                                           checkout_id=checkout_id)
        return self._idempotent(user_id, idempotency_key, "purchase_product", _do)

    # -- reads -------------------------------------------------------------------
    def get_booking(self, user_id, *, booking_id):
        return self.store.get(user_id, "bookings", booking_id)

    def list_bookings(self, user_id, *, kind: str | None = None):
        recs = self.store.list(user_id, "bookings")
        return [r for r in recs if kind is None or r.get("kind") == kind]
