"""Amadeus client — hotels (and flights) via GDS (candidate).

Status (researched 2026-11-11, see PROVIDERS.md): Amadeus Self-Service
was decommissioned 2026-07-17. The endpoints below (test.api.amadeus.com
/ api.amadeus.com, OAuth2 client-credentials) are the documented
Self-Service/Enterprise REST surface, but a NEW Selena integration
cannot obtain Self-Service keys today — Enterprise access needs a
commercial agreement. This client is therefore built and unit-tested
against the stub, and its live use is a NAMED GAP (owner decision +
commercial agreement). It exists so that, if the owner chooses
Amadeus Enterprise for hotel depth later, the Hermes tool layer does
not need to change: only the client credentials and base URL change.
Hotels are the primary use here; flights stay on Duffel (function 14).

Flow:  POST /v1/security/oauth2/token (client_id + client_secret ->
       Bearer, ~30 min) — token is held in memory only, never logged.
       GET  /v3/shopping/hotel-offers?hotelIds=..&adults=..&checkInDate=..
       POST /v1/booking/hotel-bookings (offer + guest + payment)
"""

from __future__ import annotations

from ..errors import ValidationError
from .base import ProviderClient


class AmadeusClient(ProviderClient):
    name = "amadeus"
    base_url_test = "https://test.api.amadeus.com"
    base_url_live = "https://api.amadeus.com"
    ENTERPRISE_ONLY = True  # Self-Service decommissioned 2026-07-17

    def __init__(self, *, api_key: str | None = None,
                 client_secret: str | None = None, **kwargs):
        super().__init__(api_key=api_key, **kwargs)
        if client_secret and "{{vault:" in client_secret:
            raise ValidationError("amadeus: unresolved vault surrogate for client_secret.")
        self.client_secret = client_secret
        self._access_token: str | None = None

    def get_access_token(self) -> str:
        if self._access_token:
            return self._access_token
        # Amadeus's token endpoint expects FORM-encoded fields, not JSON.
        body = {"grant_type": "client_credentials",
                "client_id": self.api_key, "client_secret": self.client_secret}
        resp = self.transport.request(
            "POST", self.base_url + "/v1/security/oauth2/token",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            form_body=body)
        if resp.status >= 400:
            from ..errors import ProviderError
            raise ProviderError("amadeus", f"token request failed (HTTP {resp.status})")
        self._access_token = resp.body.get("access_token")
        return self._access_token

    def _auth_headers(self) -> dict:
        return {"Authorization": f"Bearer {self.get_access_token()}"}

    def list_hotels(self, *, city_code: str) -> dict:
        resp = self.transport.request(
            "GET", self.base_url + f"/v1/reference-data/locations/hotels/by-city?cityCode={city_code}",
            headers=self._auth_headers())
        from ..transport import require_ok
        return require_ok(resp, "amadeus", "hotel list")

    def search_hotel_offers(self, *, hotel_ids: list[str], check_in: str,
                            check_out: str, adults: int = 2) -> dict:
        ids = ",".join(hotel_ids)
        resp = self.transport.request(
            "GET", self.base_url + "/v3/shopping/hotel-offers?hotelIds=" + ids +
            f"&adults={adults}&checkInDate={check_in}&checkOutDate={check_out}",
            headers=self._auth_headers())
        from ..transport import require_ok
        return require_ok(resp, "amadeus", "hotel offer search")

    def book_hotel(self, *, offer_id: str, guests: list[dict],
                   payments: list[dict], idempotency_key: str) -> dict:
        body = {"data": {"offerId": offer_id, "guests": guests, "payments": payments}}
        headers = self._auth_headers()
        headers["Idempotency-Key"] = idempotency_key
        resp = self.transport.request(
            "POST", self.base_url + "/v1/booking/hotel-bookings",
            headers=headers, json_body=body)
        from ..transport import require_ok
        return require_ok(resp, "amadeus", "hotel booking", is_write=True)
