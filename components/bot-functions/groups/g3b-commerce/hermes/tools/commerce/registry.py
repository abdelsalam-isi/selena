"""Tool registry — the Hermes tool surface for G3b commerce (candidate).

Each entry: name, risk (per Sentinel policy.py — purchase/payment are
SENSITIVE, searches are SAFE), the handler, and the arg schema the
agent sees. The front agent never calls a provider client directly;
it calls these tools, which gate, scope (§36) and record.

Risk mapping follows ``hermes/sentinel/policy.py`` TOOL_RISK:
SAFE = search / get / list (own data only) + holds (no money moves);
SENSITIVE = anything that moves money or changes a booking/listing
state (always asks unless a standing grant exists).

``TOOL_RISK`` is the SINGLE SOURCE OF TRUTH for tool names and risk
(fix round 2026-11-11, D6): ``gate_adapter`` derives its READ/MONEY
sets from it, so the gate can never drift from the registry again.
``build_registry`` builds its specs from the same table and asserts
the two agree. Every tool the code can call by name is in this table
— including ``remove_wallet_method`` and the two Duffel Stays steps
(``fetch_stay_rates``, ``create_stay_quote``).

Tool count: 39 (22 safe / 17 sensitive). The original 36 registry
names are all still present.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

# name -> risk. Order is the presentation order in build_registry.
TOOL_RISK: dict[str, str] = {
    # Function 14 — booking & buying
    "search_flights": "safe",
    "hold_flight_offer": "safe",  # hold moves no money (d15: SAFE, not sensitive)
    "book_flight": "sensitive",
    "search_hotels": "safe",
    "fetch_stay_rates": "safe",  # Duffel Stays step 2: read rates, no money
    "create_stay_quote": "safe",  # Duffel Stays step 3: locks a rate, no money
    "book_hotel": "sensitive",
    "search_restaurants": "safe",
    "search_restaurant_availability": "safe",
    "book_restaurant": "sensitive",
    "search_cars": "safe",
    "book_car": "sensitive",
    "search_trains": "safe",
    "book_train": "sensitive",
    "purchase_product": "sensitive",
    "cancel_booking": "sensitive",
    "get_booking": "safe",
    "list_bookings": "safe",
    # Function 15 — payments / wallet
    "create_payment": "sensitive",
    "get_payment_order": "safe",
    "list_payment_orders": "safe",
    "refresh_payment_order": "safe",  # re-read from Stripe, no money moves
    "refund_payment": "sensitive",
    "create_plan_checkout": "sensitive",
    "wallet_methods": "safe",
    "add_wallet_method": "sensitive",
    "remove_wallet_method": "sensitive",
    # Function 16 — marketplace + tickets
    "create_listing": "sensitive",
    "get_listing": "safe",
    "list_my_listings": "safe",
    "withdraw_listing": "sensitive",
    "make_offer": "sensitive",
    "list_my_offers": "safe",
    "list_offers_for_listing": "safe",
    "decide_offer": "sensitive",
    "buy_listing": "sensitive",
    "search_external_used": "safe",
    "search_events": "safe",
    "event_details": "safe",
}

_DESCRIPTIONS: dict[str, str] = {
    "search_flights": "Search flight offers (Duffel).",
    "hold_flight_offer": "Hold a chosen flight offer (no money).",
    "book_flight": "Book a flight from a held offer (needs approval).",
    "search_hotels": "Search hotel offers (Duffel Stays / Amadeus).",
    "fetch_stay_rates": "Fetch all room rates for a Duffel Stays search result.",
    "create_stay_quote": "Create a Duffel Stays quote for a rate (locks price, no money).",
    "book_hotel": "Book a hotel from a Stays quote (needs approval).",
    "search_restaurants": "Find a restaurant (OpenTable).",
    "search_restaurant_availability": "Check table availability.",
    "book_restaurant": "Book a table (needs approval).",
    "search_cars": "Search rental cars (Duffel).",
    "book_car": "Book a rental car (needs approval).",
    "search_trains": "Search trains (unavailable — named gap).",
    "book_train": "Book a train (unavailable — named gap).",
    "purchase_product": "Complete a Shopify UCP checkout (needs approval).",
    "cancel_booking": "Cancel a booking (needs approval).",
    "get_booking": "Get one of the caller's own bookings.",
    "list_bookings": "List the caller's own bookings.",
    "create_payment": "Create a PaymentOrder + Stripe PaymentIntent.",
    "get_payment_order": "Get one of the caller's own payment orders.",
    "list_payment_orders": "List the caller's own payment orders.",
    "refresh_payment_order": "Re-read a payment's status from Stripe.",
    "refund_payment": "Refund a succeeded payment (needs approval).",
    "create_plan_checkout": "Hosted Stripe Checkout for a paid plan.",
    "wallet_methods": "List the caller's saved cards (masked labels only).",
    "add_wallet_method": "Save a card reference (masked label only).",
    "remove_wallet_method": "Remove a saved card reference.",
    "create_listing": "List a used item for sale.",
    "get_listing": "Get a listing (public shape for non-owners).",
    "list_my_listings": "List the caller's own listings.",
    "withdraw_listing": "Withdraw the caller's listing.",
    "make_offer": "Offer on someone else's listing.",
    "list_my_offers": "List the caller's own offers.",
    "list_offers_for_listing": "Seller: offers on their listing.",
    "decide_offer": "Seller: accept/decline an offer.",
    "buy_listing": "Pay for an accepted offer (needs approval).",
    "search_external_used": "Search used goods on eBay Browse.",
    "search_events": "Search events (Ticketmaster Discovery).",
    "event_details": "Event details (Ticketmaster Discovery).",
}


@dataclass(frozen=True)
class ToolSpec:
    name: str
    risk: str  # "safe" | "moderate" | "sensitive"
    description: str
    handler: Callable


def build_registry(*, bookings, payments, marketplace, tickets) -> dict[str, ToolSpec]:
    """Wire the four tool groups into one name -> ToolSpec map.

    Handlers are bound here; names + risk come from TOOL_RISK, so the
    registry, the gate and this map can never disagree on a name."""
    b, p, m, t = bookings, payments, marketplace, tickets
    handlers: dict[str, Callable] = {
        "search_flights": b.search_flights,
        "hold_flight_offer": b.hold_flight_offer,
        "book_flight": b.book_flight,
        "search_hotels": b.search_hotels,
        "fetch_stay_rates": b.fetch_stay_rates,
        "create_stay_quote": b.create_stay_quote,
        "book_hotel": b.book_hotel,
        "search_restaurants": b.search_restaurants,
        "search_restaurant_availability": b.search_restaurant_availability,
        "book_restaurant": b.book_restaurant,
        "search_cars": b.search_cars,
        "book_car": b.book_car,
        "search_trains": b.search_trains,
        "book_train": b.book_train,
        "purchase_product": b.purchase_product,
        "cancel_booking": b.cancel_booking,
        "get_booking": b.get_booking,
        "list_bookings": b.list_bookings,
        "create_payment": p.create_payment_order,
        "get_payment_order": p.get_payment_order,
        "list_payment_orders": p.list_payment_orders,
        "refresh_payment_order": p.refresh_payment_order,
        "refund_payment": p.refund_payment,
        "create_plan_checkout": p.create_plan_checkout,
        "wallet_methods": p.list_wallet_methods,
        "add_wallet_method": p.add_wallet_method,
        "remove_wallet_method": p.remove_wallet_method,
        "create_listing": m.create_listing,
        "get_listing": m.get_listing,
        "list_my_listings": m.list_my_listings,
        "withdraw_listing": m.withdraw_listing,
        "make_offer": m.make_offer,
        "list_my_offers": m.list_my_offers,
        "list_offers_for_listing": m.list_offers_for_listing,
        "decide_offer": m.decide_offer,
        "buy_listing": m.buy_listing,
        "search_external_used": m.search_external_used,
        "search_events": t.search_events,
        "event_details": t.event_details,
    }
    if set(handlers) != set(TOOL_RISK):
        raise AssertionError(
            f"registry/gate source-of-truth drift: handlers {sorted(set(handlers) ^ set(TOOL_RISK))}")
    specs = [ToolSpec(name, TOOL_RISK[name], _DESCRIPTIONS[name], handlers[name])
             for name in TOOL_RISK]
    return {s.name: s for s in specs}
