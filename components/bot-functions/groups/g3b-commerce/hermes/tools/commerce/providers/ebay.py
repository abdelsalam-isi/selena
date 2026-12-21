"""eBay Browse client — used-marketplace search, read-only (candidate).

Why eBay Browse (researched by meaning, 2026-11-11): the Buy Browse
API is the supported way to search eBay's billion-plus listings by
keyword/category/price/condition; the Sell Inventory + Offer APIs
create and publish listings. A full sandbox exists with test accounts
and mock transactions.

Scope split, deliberately:
* READ (this client): Browse search + item lookup. Needs only an
  application key (client-credentials OAuth). Safe to call.
* WRITE (sell / buy / bid): Inventory + Offer + Order APIs need
  per-seller OAuth with sell scopes and, for buying, the Order API is
  limited-release (application required). Those are implemented as
  explicit stubs raising ``CommerceError("ebay_write_unavailable")``
  until the owner approves the eBay developer application — not faked.

Selena's OWN marketplace (listings between Selena users) lives in
``marketplace.py`` and does not depend on eBay at all; eBay is the
external used-goods catalogue for function 16's "buy used" half.
"""

from __future__ import annotations

from ..errors import CommerceError, ValidationError
from .base import ProviderClient

WRITE_UNAVAILABLE = (
    "eBay selling / ordering needs a per-seller OAuth grant and, for "
    "buying, Order-API approval (limited release). Not connected yet — "
    "named gap, see PROVIDERS.md.")


class EbayBrowseClient(ProviderClient):
    name = "ebay-browse"
    base_url_test = "https://api.sandbox.ebay.com"
    base_url_live = "https://api.ebay.com"

    def search_items(self, *, query: str, category: str | None = None,
                     max_price_minor: int | None = None,
                     currency: str = "USD", limit: int = 20,
                     condition: str | None = None) -> dict:
        if not query:
            raise ValidationError("query is required.")
        params = f"q={query}&limit={limit}"
        if category:
            params += f"&category_ids={category}"
        if max_price_minor is not None:
            params += f"&filter=price:[..{max_price_minor / 100:.2f}],priceCurrency:{currency}"
        if condition:
            params += f"&filter=conditions:{{{condition}}}"
        return self._get(f"/buy/browse/v1/item_summary/search?{params}",
                         "ebay-browse", "item search")

    def get_item(self, item_id: str) -> dict:
        return self._get(f"/buy/browse/v1/item/{item_id}", "ebay-browse", "item lookup")

    # -- write operations: explicitly unavailable until approved --------
    def create_listing(self, *a, **kw):  # noqa: D102
        raise CommerceError("ebay_write_unavailable", WRITE_UNAVAILABLE)

    def place_order(self, *a, **kw):  # noqa: D102
        raise CommerceError("ebay_write_unavailable", WRITE_UNAVAILABLE)

    def place_bid(self, *a, **kw):  # noqa: D102
        raise CommerceError("ebay_write_unavailable", WRITE_UNAVAILABLE)
