"""Marketplace + tickets tests — function 16 (stub providers only)."""

import pytest

from conftest import USER_A, USER_B
from hermes.tools.commerce import Money
from hermes.tools.commerce.errors import CommerceError, ValidationError


def test_marketplace_offer_flow_end_to_end(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Used camera", price=Money(12000, "EGP"),
        condition="good", seller_display_name="Alice", _approval_id="appr_1")
    assert listing["status"] == "active"
    offer = marketplace.make_offer(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        amount=Money(10000, "EGP"), _approval_id="appr_1")
    assert offer["status"] == "open"
    seller_offers = marketplace.list_offers_for_listing(
        USER_A, listing_id=listing["id"])
    assert len(seller_offers) == 1
    decided = marketplace.decide_offer(
        USER_A, offer_id=offer["id"], accept=True, buyer_id=USER_B,
        _approval_id="appr_1")
    assert decided["status"] == "accepted"
    # Accepting creates the PaymentOrder hold (D3).
    assert decided.get("payment_order_id")
    hold = marketplace.payments.get_payment_order(
        USER_B, order_id=decided["payment_order_id"])
    assert hold["status"] == "succeeded"
    assert hold["purpose"] == f"marketplace:{listing['id']}"
    result = marketplace.buy_listing(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        offer_id=offer["id"],
        amount=Money(10000, "EGP"), idempotency_key="idem-buy-1",
        _approval_id="appr_1")
    assert result["payment_order"]["status"] == "succeeded"
    # buy_listing reuses the hold: no second PaymentOrder is created.
    assert result["payment_order"]["id"] == hold["id"]
    assert result["listing_status"] == "sold"
    assert marketplace.get_listing(USER_A, listing_id=listing["id"])["status"] == "sold"


def test_offer_decline_returns_listing_to_active(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Old phone", price=Money(5000, "EGP"),
        condition="fair", _approval_id="appr_1")
    offer = marketplace.make_offer(
        USER_B, listing_id=listing["id"], seller_id=USER_A,
        amount=Money(4000, "EGP"), _approval_id="appr_1")
    decided = marketplace.decide_offer(
        USER_A, offer_id=offer["id"], accept=False, buyer_id=USER_B,
        _approval_id="appr_1")
    assert decided["status"] == "declined"
    assert marketplace.get_listing(USER_A, listing_id=listing["id"])["status"] == "active"


def test_cannot_offer_on_own_listing(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Thing", price=Money(1000, "EGP"),
        condition="new", _approval_id="appr_1")
    with pytest.raises(ValidationError):
        marketplace.make_offer(USER_A, listing_id=listing["id"],
                               seller_id=USER_A, amount=Money(900, "EGP"),
                               _approval_id="appr_1")


def test_public_listing_shape_hides_owner_identity(marketplace):
    listing = marketplace.create_listing(
        USER_A, title="Bike", price=Money(9000, "EGP"), condition="good",
        seller_display_name="Alice", _approval_id="appr_1")
    public = marketplace.get_listing(USER_B, listing_id=listing["id"],
                                     owner_id=USER_A)
    assert public["seller_display_name"] == "Alice"
    assert "user_id" not in public
    assert public["title"] == "Bike"


def test_invalid_condition_refused(marketplace):
    with pytest.raises(ValidationError):
        marketplace.create_listing(USER_A, title="X", price=Money(100, "EGP"),
                                   condition="mint", _approval_id="appr_1")


def test_external_used_search(marketplace):
    res = marketplace.search_external_used(USER_A, query="camera")
    assert res["provider"] == "ebay-browse"
    assert res["items"][0]["title"] == "Used camera"
    assert res["items"][0]["item_web_url"].startswith("https://")


def test_ticket_search_returns_events_with_checkout_link(tickets):
    res = tickets.search_events(USER_A, keyword="concert", city="Cairo")
    assert res["provider"] == "ticketmaster"
    event = res["events"][0]
    assert event["name"] == "Test Concert"
    assert event["url"].startswith("https://")
    assert event["has_listed_price"] is True
    assert "Partner-API" in res["purchase_note"]


def test_ticket_event_without_price_says_so(tickets):
    details = tickets.event_details(USER_A, event_id="ev_1")
    assert details["has_listed_price"] is False
    assert details["price_ranges"] == []
