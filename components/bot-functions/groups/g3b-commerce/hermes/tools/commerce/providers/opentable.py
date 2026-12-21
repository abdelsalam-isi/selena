"""OpenTable client — restaurant reservations (candidate).

Why OpenTable (researched by meaning, re-verified 2026-11-11 — see
PROVIDERS.md): it is the reservation platform with a real availability
+ book + modify + cancel API and a per-restaurant id (RID).

Documented shape — Online Booking API (Consumer API v2), for diner
bookings (the In-House Booking API, ``POST /inhouse/v1/booking/{rid}/
reservations``, is the restaurant's own voice/phone channel, not the
diner flow, so this client does NOT use it):
  availability search -> slot lock (5 minutes, hard-coded, DELETE to
  release) -> POST /v2/booking/{rid}/reservations (make reservation)
  -> GET /v2/booking/{rid}/reservations/{confirmationId} (find)
  -> DELETE /v2/booking/{rid}/reservations/{confirmationId} (cancel).
  POST/PUT/PATCH carry a unique ``X-Request-Id`` header for safe
  retries. Auth is OAuth 2.0 client credentials; the ``api_key`` this
  client takes is the resolved OAuth access token (the token exchange
  itself is a live-wiring step, G-PROV-3).
  Restaurant discovery uses the documented Directory API.

Verification class per path (fix round 2026-11-11, D7/d10 — the old
``/restaurants/lookup`` + ``/restaurants/{rid}/availability`` +
``/restaurants/{rid}/reservations`` paths were invented from the
Muse-side CLI contract, not the vendor docs, and are gone):
  * VERIFIED (multiple agreeing sources, incl. OpenTable's own docs
    as quoted 2026-09-05): the v2 create-reservation path, the slot
    lock step + 5-minute lifetime, X-Request-Id, OAuth 2.0.
  * INFERRED (same v2 namespace / documented family, exact string to
    confirm against the public Postman collection at live-wiring
    time): availability path, slot-lock path, Directory lookup path,
    cancel method (DELETE on the reservation resource), request-field
    casing. Live proof is a named gap either way.

Access gate — corrected (G-PROV-3): OpenTable has NO self-serve API
key. Every API family needs a partner application, use-case review,
approved-partner sandbox, and a SIGNED AGREEMENT before production
(3–4 weeks per the sources); per-user consent (G3a) is secondary —
it cannot substitute for the partner gate. Card-guaranteed bookings
use tokenised cards (Spreedly in v2); this client keeps refusing
card/deposit/prepayment slots with a clear ``card_required`` code
instead of taking card data.

Limits carried over from the reference contract:
* Party 1–20; larger groups go to the restaurant directly, never split.
* Availability is restaurant-local time; the caller passes ISO local
  datetimes and the client never converts timezones silently.
"""

from __future__ import annotations

import urllib.parse

from ..errors import CommerceError, ValidationError
from .base import ProviderClient


class OpenTableClient(ProviderClient):
    name = "opentable"
    # Documented platform host (probed at platform.opentable.com).
    base_url_test = "https://platform.opentable.com"
    base_url_live = "https://platform.opentable.com"

    # -- discovery (Directory API, documented family; path Inferred) ---
    def lookup_restaurant(self, *, query: str, city: str | None = None) -> dict:
        if not query:
            raise ValidationError("restaurant query is required.")
        params = {"query": query}
        if city:
            params["city"] = city
        return self._get("/directory/v1/restaurants?" + urllib.parse.urlencode(params),
                         "opentable", "restaurant lookup")

    # -- availability (Consumer API v2; path Inferred) -------------------
    def search_availability(self, *, rid: str, start_datetime: str,
                            party_size: int, forward_minutes: int = 150) -> dict:
        if not (1 <= party_size <= 20):
            raise ValidationError("party size must be 1–20; larger parties book directly.")
        params = {"dateTime": start_datetime, "partySize": party_size,
                  "forwardMinutes": forward_minutes}
        return self._get(f"/v2/booking/{urllib.parse.quote(rid, safe='')}/availability?"
                         + urllib.parse.urlencode(params),
                         "opentable", "availability search")

    # -- slot lock (Consumer API v2; path Inferred, 5-min lifetime Verified)
    def lock_slot(self, *, rid: str, datetime_local: str, party_size: int,
                  idempotency_key: str) -> dict:
        """Lock a table slot before booking. The lock (and its
        ``reservation_token``) expires after 5 hard-coded minutes."""
        if not (1 <= party_size <= 20):
            raise ValidationError("party size must be 1–20; larger parties book directly.")
        body = {"dateTime": datetime_local, "partySize": party_size}
        headers = self._headers({"X-Request-Id": idempotency_key})
        resp = self.transport.request(
            "POST", self.base_url + f"/v2/booking/{urllib.parse.quote(rid, safe='')}/slot-locks",
            headers=headers, json_body=body)
        from ..transport import require_ok
        return require_ok(resp, "opentable", "slot lock", is_write=True)

    def release_slot_lock(self, *, rid: str, reservation_token: str) -> dict:
        """Release a slot lock (DELETE to release, per the docs)."""
        resp = self.transport.request(
            "DELETE", self.base_url +
            f"/v2/booking/{urllib.parse.quote(rid, safe='')}/slot-locks/"
            f"{urllib.parse.quote(reservation_token, safe='')}",
            headers=self._headers())
        from ..transport import require_ok
        return require_ok(resp, "opentable", "slot lock release", is_write=True)

    # -- reservations (Consumer API v2; create path Verified) ------------
    def book(self, *, rid: str, party_size: int, datetime_local: str,
             first_name: str, last_name: str, email: str, phone: str,
             special_request: str | None = None,
             reservation_token: str | None = None,
             idempotency_key: str) -> dict:
        body = {"partySize": party_size, "dateTime": datetime_local,
                "firstName": first_name, "lastName": last_name,
                "email": email, "phoneNumber": phone}
        if special_request:
            body["specialRequest"] = special_request
        if reservation_token:
            body["reservationToken"] = reservation_token
        headers = self._headers({"X-Request-Id": idempotency_key})
        resp = self.transport.request(
            "POST", self.base_url + f"/v2/booking/{urllib.parse.quote(rid, safe='')}/reservations",
            headers=headers, json_body=body)
        from ..transport import require_ok
        result = require_ok(resp, "opentable", "reservation booking", is_write=True)
        # Card-required slots must fail loudly, not as a generic error.
        policy = (result.get("data") or result).get("cancellationPolicy") or {}
        if policy.get("requiresCard") or policy.get("requiresPrepayment"):
            raise CommerceError(
                "card_required",
                "This table needs a card, deposit or prepayment, which the "
                "reservation API cannot take — book it on the restaurant's "
                "own page instead.")
        return result

    def get_reservation(self, *, rid: str, confirmation_id: str) -> dict:
        return self._get(
            f"/v2/booking/{urllib.parse.quote(rid, safe='')}/reservations/"
            f"{urllib.parse.quote(confirmation_id, safe='')}",
            "opentable", "reservation lookup")

    def cancel_reservation(self, *, rid: str, confirmation_id: str) -> dict:
        resp = self.transport.request(
            "DELETE", self.base_url +
            f"/v2/booking/{urllib.parse.quote(rid, safe='')}/reservations/"
            f"{urllib.parse.quote(confirmation_id, safe='')}",
            headers=self._headers())
        from ..transport import require_ok
        return require_ok(resp, "opentable", "reservation cancellation",
                          is_write=True)
