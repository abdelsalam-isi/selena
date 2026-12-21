"""Shopify UCP client — product purchases (candidate).

Why Shopify UCP (researched by meaning): it is the checkout protocol
for buying a catalog product without a merchant sign-in: cart ->
checkout (quote) -> checkout complete (pays + places the order),
paid with the user's wallet (Shop Pay / Link by Stripe). It is the
same shape as the Muse-side ``shopify-ucp-cli`` contract.

Safety rules carried over from that contract:
* Creating a checkout moves NO money. Only ``complete_checkout``
  requests payment, it runs at most once per checkout, and it is never
  auto-retried (a timeout leaves the outcome unknown — check first).
* A denied wallet approval ends the attempt; no retry, no second card.
* Never copy merchant/item/total/buyer data from one response into a
  later request input — the provider keeps authoritative values.
* Buyer contact / shipping come from the wallet profile, never guessed.

The client speaks the UCP JSON-over-HTTPS shape; the stub tests pin
request/response shapes. Live proof needs a Shopify UCP-enabled
merchant + wallet connection — NAMED GAP.
"""

from __future__ import annotations

from ..errors import ValidationError
from .base import ProviderClient


class ShopifyUcpClient(ProviderClient):
    name = "shopify-ucp"
    base_url_test = "https://ucp.shopify.com"
    base_url_live = "https://ucp.shopify.com"

    def create_cart(self, *, items: list[dict]) -> dict:
        if not items:
            raise ValidationError("cart needs at least one item.")
        return self._post("/cart/create", {"items": items},
                          "shopify-ucp", "cart creation")

    def create_checkout(self, *, cart_id: str | None = None,
                        items: list[dict] | None = None) -> dict:
        body: dict = {}
        if cart_id:
            body["cart_id"] = cart_id
        if items:
            body["items"] = items
        return self._post("/checkout/create", body, "shopify-ucp", "checkout creation")

    def update_checkout(self, *, checkout_id: str, buyer: dict | None = None,
                        shipping_address: dict | None = None,
                        delivery_option: str | None = None,
                        discount_codes: list[str] | None = None) -> dict:
        body: dict = {"checkout_id": checkout_id}
        if buyer:
            body["buyer"] = buyer
        if shipping_address:
            body["shipping_address"] = shipping_address
        if delivery_option:
            body["delivery_option"] = delivery_option
        if discount_codes:
            body["discount_codes"] = discount_codes
        return self._post("/checkout/update", body, "shopify-ucp", "checkout update")

    def complete_checkout(self, *, checkout_id: str, wallet_provider: str,
                          payment_method_id: str | None = None,
                          idempotency_key: str) -> dict:
        """Pays and places the order. Run at most once per checkout.
        The wallet approval is the user's decision; a denial ends it."""
        body: dict = {"checkout_id": checkout_id,
                      "wallet_provider": wallet_provider}
        if payment_method_id:
            body["payment_method_id"] = payment_method_id
        return self._post("/checkout/complete", body, "shopify-ucp",
                          "checkout completion", idempotency_key=idempotency_key)

    def get_order(self, *, checkout_id: str) -> dict:
        return self._get(f"/order/{checkout_id}", "shopify-ucp", "order lookup")

    def cancel_order(self, *, checkout_id: str) -> dict:
        return self._post("/checkout/cancel", {"checkout_id": checkout_id},
                          "shopify-ucp", "order cancellation")
