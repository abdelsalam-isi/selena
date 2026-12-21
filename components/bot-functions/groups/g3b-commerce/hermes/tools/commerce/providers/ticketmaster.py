"""Ticketmaster Discovery client — event search (candidate).

Why Ticketmaster Discovery (researched by meaning, 2026-11-11):
* Free developer key, 5,000 calls/day, 5 req/s; searches events,
  venues, attractions across Ticketmaster / Universe / FrontGate /
  Resale. ``GET /discovery/v2/events.json?apikey=…&keyword=…``.
* BUYING is NOT in Discovery: reserve/purchase/orders live behind the
  Partner API, open only to approved distribution partners. The
  Muse-side connector has the same shape (search + top-picks, purchase
  continues in the browser via the checkout link).
* So this client implements search + details + price ranges, and the
  ticket tools hand the user a per-offer checkout link
  (``redirect_url``/event ``url``) instead of pretending to buy.

Limits honoured: never quote a price from memory — priceRanges in
Discovery is often missing/incomplete; the tools say so and point at
the live event page. Never reuse one offer's checkout link for another.
"""

from __future__ import annotations

import urllib.parse

from ..errors import ValidationError
from .base import ProviderClient


class TicketmasterClient(ProviderClient):
    name = "ticketmaster"
    base_url_test = "https://app.ticketmaster.com"
    base_url_live = "https://app.ticketmaster.com"

    def _headers(self, extra=None):
        # Discovery auth is a query-string api key, not a Bearer header.
        return {"Accept": "application/json"}

    def _url(self, path: str, params: dict) -> str:
        if not self.api_key:
            raise ValidationError("ticketmaster: an API key is required (free developer key).")
        qs = urllib.parse.urlencode(
            {k: v for k, v in params.items() if v is not None})
        return f"{self.base_url}{path}.json?apikey={urllib.parse.quote(self.api_key, safe='')}&{qs}"

    def search_events(self, *, keyword: str, city: str | None = None,
                      country_code: str = "EG", start_date: str | None = None,
                      end_date: str | None = None, size: int = 10) -> dict:
        if not keyword:
            raise ValidationError("keyword is required.")
        url = self._url("/discovery/v2/events", {
            "keyword": keyword, "city": city, "countryCode": country_code,
            "startDateTime": f"{start_date}T00:00:00Z" if start_date else None,
            "endDateTime": f"{end_date}T23:59:59Z" if end_date else None,
            "size": size, "sort": "date,asc"})
        resp = self.transport.request("GET", url, headers=self._headers())
        from ..transport import require_ok
        return require_ok(resp, "ticketmaster", "event search")

    def event_details(self, event_id: str) -> dict:
        url = self._url(f"/discovery/v2/events/{event_id}", {})
        resp = self.transport.request("GET", url, headers=self._headers())
        from ..transport import require_ok
        return require_ok(resp, "ticketmaster", "event details")


def normalise_event(event: dict) -> dict:
    """Stable, PII-free event card. Price ranges are often absent —
    callers must not invent a price when ``price_ranges`` is empty."""
    dates = event.get("dates", {}).get("start", {})
    venues = (event.get("_embedded") or {}).get("venues") or [{}]
    return {
        "event_id": event.get("id"),
        "name": event.get("name"),
        "url": event.get("url"),  # official page / checkout handoff
        "date": dates.get("localDate"),
        "time": dates.get("localTime"),
        "timezone": event.get("dates", {}).get("timezone"),
        "status": event.get("dates", {}).get("status", {}).get("code"),
        "venue": venues[0].get("name"),
        "city": (venues[0].get("city") or {}).get("name"),
        "price_ranges": event.get("priceRanges") or [],
        "has_listed_price": bool(event.get("priceRanges")),
    }
