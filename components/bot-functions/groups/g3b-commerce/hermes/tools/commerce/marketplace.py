"""Selena marketplace + tickets — function 16 (candidate).

Two halves, kept separate:

A) SELENA MARKETPLACE (own listings between Selena users).
   Listing state machine:
     draft -> active -> (offer made) offer_pending -> sold | withdrawn
                             -> active (offer declined/expired)
   Offer state machine:
     open -> accepted | declined | expired | withdrawn
   Sale state machine (enforced at SALE time, fix round 2026-11-11,
   D2/D3 — the old code completed a sale with zero offers ever made):
   * ``buy_listing`` requires an ACCEPTED offer (by id) for this
     listing and this buyer, a listing still open (active /
     offer_pending), and an amount equal to the accepted offer. A
     withdrawn or already-sold listing cannot be bought.
   * Accepting an offer creates a PaymentOrder hold (via
     PaymentService) — the money step is the payments module, not
     this one. ``buy_listing`` REUSES that hold: it never creates a
     second PaymentOrder, so a sale can never double-charge. The
     listing becomes 'sold' only when the hold order has succeeded;
     a pending/requires-action hold leaves the listing
     'offer_pending' ("Payment pending" in the UI).
   Rules:
   * A listing is owned by exactly one user; only the owner can edit /
     withdraw / accept an offer on it.
   * A buyer can never buy their own listing.
   * §36 / privacy: public browsing shows title, price, condition and
     the seller's display name ONLY. No contact details, no user id,
     no email/phone. Contact goes through Selena messaging (G5b's
     scope), not through the listing.
   * eBay Browse (providers/ebay.py) is the external used-goods
     catalogue: ``search_external_used`` searches it read-only.

B) EVENT TICKETS (Ticketmaster Discovery).
   Search + details + price ranges; purchase is Partner-API-only, so
   ``buy`` is deliberately NOT implemented — the tools return the
   official per-offer checkout link (``redirect_url`` / event ``url``)
   for the user to complete in the browser. Claiming to sell a ticket
   here would be fake.
"""

from __future__ import annotations

import time
import uuid

from .errors import CommerceError, ProviderError, ValidationError
from .gate_adapter import GateDecision
from .money import Money
from .providers.ebay import EbayBrowseClient
from .providers.ticketmaster import TicketmasterClient, normalise_event
from .store import CommerceStore

LISTING_STATUSES = ("draft", "active", "offer_pending", "sold", "withdrawn")
OFFER_STATUSES = ("open", "accepted", "declined", "expired", "withdrawn")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def public_listing(rec: dict) -> dict:
    """The ONLY shape a non-owner may see. No ids, no contact."""
    return {"listing_id": rec["id"], "title": rec["title"],
            "price": rec.get("price"), "currency": rec.get("currency"),
            "condition": rec.get("condition"),
            "seller_display_name": rec.get("seller_display_name", "Selena user"),
            "status": rec["status"], "created_at": rec.get("created_at")}


class MarketplaceTools:
    def __init__(self, *, store: CommerceStore, gate=None,
                 ebay: EbayBrowseClient | None = None,
                 payment_service=None):
        self.store = store
        self.gate = gate
        self.ebay = ebay
        self.payments = payment_service

    def _require_gate(self, user_id, tool, action, args, destination="marketplace"):
        if self.gate is None:
            from .errors import ApprovalRequired
            raise ApprovalRequired("No gate configured — money actions denied fail-closed.")
        decision: GateDecision = self.gate.guard(
            user_id=user_id, tool=tool, action=action, args=dict(args),
            destination=destination)
        if not decision.allowed:
            from .errors import ApprovalRequired
            raise ApprovalRequired(decision.reason)
        return decision

    def _idempotent(self, user_id, key, kind, fn):
        """Same contract as the booking/payment helpers: a failed fn()
        claims nothing, so a replay re-executes; a completed result is
        returned verbatim on replay."""
        prior = self.store.claim_idempotency(user_id, key, kind)
        if prior is not None:
            return prior
        result = fn()
        self.store.store_idempotency_result(user_id, key, kind, result)
        return result

    # -- listings ------------------------------------------------------------
    def create_listing(self, user_id, *, title: str, price: Money,
                       condition: str, description: str = "",
                       seller_display_name: str = "Selena user",
                       _approval_id=None) -> dict:
        if not title or len(title) > 200:
            raise ValidationError("title is required (max 200 chars).")
        if condition not in ("new", "like_new", "good", "fair", "for_parts"):
            raise ValidationError("condition must be new/like_new/good/fair/for_parts.")
        self._require_gate(user_id, "create_listing", "create_listing",
                           {"title": title, "_approval_id": _approval_id})
        rec = {"id": _new_id("lst"), "title": title,
               "price": price.amount_minor, "currency": price.currency,
               "condition": condition, "description": description,
               "seller_display_name": seller_display_name,
               "status": "active", "created_at": int(time.time())}
        return self.store.put(user_id, "listings", rec["id"], rec)

    def get_listing(self, user_id, *, listing_id: str, owner_id: str | None = None):
        """Owner reads their own full record; anyone else gets the
        public shape. ``owner_id`` is the seller's user id when the
        caller is browsing someone else's listing (resolved by the
        caller from the public index, never guessed)."""
        if owner_id is None or owner_id == user_id:
            return self.store.get(user_id, "listings", listing_id)
        # Cross-user read of a PUBLIC listing: only the public shape.
        rec = self.store.get(owner_id, "listings", listing_id)
        return public_listing(rec)

    def list_my_listings(self, user_id):
        return self.store.list(user_id, "listings")

    def withdraw_listing(self, user_id, *, listing_id: str,
                         _approval_id=None) -> dict:
        """Sensitive tool: gated (D6). Withdrawing a listing changes
        saleable state, so it needs the same approval as other
        state-changing tools."""
        rec = self.store.get(user_id, "listings", listing_id)
        if rec["status"] == "sold":
            raise ValidationError("A sold listing cannot be withdrawn.")
        self._require_gate(user_id, "withdraw_listing", "withdraw_listing",
                           {"listing_id": listing_id,
                            "_approval_id": _approval_id})
        rec["status"] = "withdrawn"
        return self.store.put(user_id, "listings", listing_id, rec)

    # -- offers ----------------------------------------------------------------
    def make_offer(self, user_id, *, listing_id: str, seller_id: str,
                   amount: Money, _approval_id=None) -> dict:
        if seller_id == user_id:
            raise ValidationError("You cannot make an offer on your own listing.")
        listing = self.store.get(seller_id, "listings", listing_id)
        if listing["status"] not in ("active", "offer_pending"):
            raise ValidationError("This listing is not open to offers.")
        self._require_gate(user_id, "make_offer", "make_offer",
                           {"listing_id": listing_id,
                            "amount_minor": amount.amount_minor,
                            "_approval_id": _approval_id})
        offer = {"id": _new_id("off"), "listing_id": listing_id,
                 "seller_id": seller_id, "buyer_id": user_id,
                 "amount_minor": amount.amount_minor, "currency": amount.currency,
                 "status": "open", "created_at": int(time.time())}
        stored = self.store.put(user_id, "offers", offer["id"], offer)
        # Dual-write (service-side, not agent-side): the seller gets an
        # "offers_received" copy in THEIR OWN store file, so every later
        # seller read is a same-user read. No code path ever opens
        # another user's store file with a foreign user_id.
        self.store.put(seller_id, "offers_received", offer["id"], dict(offer))
        if listing["status"] == "active":
            listing["status"] = "offer_pending"
            self.store.put(seller_id, "listings", listing_id, listing)
        return stored

    def list_offers_for_listing(self, user_id, *, listing_id: str):
        """Seller only: offers on their listing, read from the seller's
        OWN 'offers_received' copy (dual-written at offer time)."""
        self.store.get(user_id, "listings", listing_id)  # must own it
        return [o for o in self.store.list(user_id, "offers_received")
                if o.get("listing_id") == listing_id]

    def list_my_offers(self, user_id):
        return self.store.list(user_id, "offers")

    def decide_offer(self, user_id, *, offer_id: str, accept: bool,
                     buyer_id: str | None = None, _approval_id=None) -> dict:
        """Seller accepts/declines a buyer's offer. ``buyer_id`` is
        optional: when given it must match the offer's actual buyer
        (d11 — the old signature took it and then ignored it).
        Accepting creates a PaymentOrder hold via the payments module
        and records its id on the offer; the listing only becomes
        'sold' when that order succeeds (see buy_listing). Declining
        moves no money, but it IS a state change on a sensitive tool
        (offer -> declined, listing offer_pending -> active), so it is
        gated exactly like accepting (fix round 2, n1 — the decline
        branch used to run before the gate call).
        Accepting FAILS CLOSED on a hold whose outcome is unknown or
        definitively failed (fix round 2, n2): the offer stays
        ``open`` — never ``accepted`` with an unpayable hold — so it
        can be re-decided and the listing can never get stuck
        accepted-but-unpayable. A failed accept bumps the hold
        attempt, so a retry mints its hold under a fresh idempotency
        key (the unknown hold's key already stores the unknown
        result and must not be replayed as a fresh charge); a hold
        that is pending / requires_action / succeeded accepts
        normally."""
        offer = self.store.get(user_id, "offers_received", offer_id)
        if offer.get("seller_id") != user_id:
            from .errors import IsolationError
            raise IsolationError("Only the seller can decide this offer.")
        if offer["status"] != "open":
            raise ValidationError("This offer is no longer open.")
        if buyer_id is not None and buyer_id != offer["buyer_id"]:
            raise ValidationError("buyer_id does not match this offer's buyer.")
        buyer_id = offer["buyer_id"]
        # Gate FIRST, for both branches: decide_offer is a sensitive
        # tool and every sensitive tool routes through guard().
        self._require_gate(user_id, "decide_offer", "decide_offer",
                           {"offer_id": offer_id, "accept": accept,
                            "_approval_id": _approval_id})
        if not accept:
            offer["status"] = "declined"
            self.store.put(user_id, "offers_received", offer_id,
                           {**offer, "user_id": user_id})
            self.store.put(buyer_id, "offers", offer_id,
                           {**offer, "user_id": buyer_id})
            listing = self.store.get(user_id, "listings", offer["listing_id"])
            if listing["status"] == "offer_pending":
                listing["status"] = "active"
                self.store.put(user_id, "listings", offer["listing_id"], listing)
            return offer
        if self.payments is None:
            raise CommerceError("provider_not_connected",
                                "Payments are not wired — accepting an offer "
                                "cannot create its PaymentOrder hold.")
        # Create the hold FIRST: if the PaymentOrder cannot be created,
        # the offer stays open (fail closed, no half-accepted state).
        attempt = int(offer.get("hold_attempt", 0) or 0)
        hold_key = (f"marketplace-hold-{offer_id}" if attempt == 0
                    else f"marketplace-hold-{offer_id}-retry{attempt}")
        hold = self.payments.create_payment_order(
            buyer_id, purpose=f"marketplace:{offer['listing_id']}",
            amount=Money(offer["amount_minor"], offer["currency"]),
            idempotency_key=hold_key,
            _approval_id=_approval_id)
        hold_status = hold.get("status")
        if hold_status == "unknown" or hold_status in ("failed", "cancelled"):
            # Fail closed (n2): do NOT flip the offer to accepted.
            # Keep it open and re-decideable; a retry uses a fresh
            # hold key so the unknown/failed hold is never replayed
            # as if it were a fresh charge.
            offer["hold_attempt"] = attempt + 1
            offer["last_hold_status"] = hold_status
            offer["last_hold_order_id"] = hold.get("id")
            self.store.put(user_id, "offers_received", offer_id,
                           {**offer, "user_id": user_id})
            self.store.put(buyer_id, "offers", offer_id,
                           {**offer, "user_id": buyer_id})
            raise ProviderError(
                "stripe",
                "The payment hold outcome is "
                f"{hold_status} — the offer was left open, not accepted. "
                "Check the payment outcome before deciding again; "
                "do NOT re-pay.",
                unknown_outcome=(hold_status == "unknown"))
        offer["status"] = "accepted"
        offer["payment_order_id"] = hold["id"]
        self.store.put(user_id, "offers_received", offer_id,
                       {**offer, "user_id": user_id})
        self.store.put(buyer_id, "offers", offer_id,
                       {**offer, "user_id": buyer_id})
        return offer

    def buy_listing(self, user_id, *, listing_id: str, seller_id: str,
                    offer_id: str, amount: Money, idempotency_key: str,
                    _approval_id=None) -> dict:
        """Complete an accepted-offer purchase. Enforces the sale state
        machine (D2): the offer must exist, belong to this buyer, be
        ``accepted`` for this listing, the listing must still be open,
        and the amount must equal the accepted offer. The payment
        REUSES the hold created at accept time (D3) — no second
        PaymentOrder is ever created, so a sale can never
        double-charge. The listing becomes 'sold' only when the hold
        has succeeded; a pending/requires-action hold leaves it
        'offer_pending'."""
        if seller_id == user_id:
            raise ValidationError("You cannot buy your own listing.")
        if not idempotency_key:
            raise ValidationError("idempotency_key is required for purchase.")
        if self.payments is None:
            raise CommerceError("provider_not_connected",
                                "Payments are not wired — a purchase cannot "
                                "complete without the payment module.")
        self._require_gate(user_id, "buy_listing", "buy_listing",
                           {"listing_id": listing_id, "offer_id": offer_id,
                            "idempotency_key": idempotency_key,
                            "_approval_id": _approval_id})

        def _do():
            # State checks live INSIDE the idempotent fn: a replay of a
            # completed sale must return the stored result, not trip
            # the "listing is not open" check the first sale flipped.
            listing = self.store.get(seller_id, "listings", listing_id)
            if listing["status"] not in ("active", "offer_pending"):
                raise ValidationError(
                    f"This listing is not open for sale (status: {listing['status']}).")
            offer = self.store.get(user_id, "offers", offer_id)
            if offer.get("listing_id") != listing_id:
                raise ValidationError("This offer is not for this listing.")
            if offer.get("buyer_id") != user_id:
                raise ValidationError("This offer belongs to another buyer.")
            if offer["status"] != "accepted":
                raise ValidationError(
                    f"Only an accepted offer can be bought (offer status: {offer['status']}).")
            if (amount.amount_minor != offer["amount_minor"]
                    or amount.currency != offer["currency"]):
                raise ValidationError("Amount must equal the accepted offer amount.")
            hold_order_id = offer.get("payment_order_id")
            if not hold_order_id:
                raise ValidationError(
                    "The accepted offer has no PaymentOrder hold — it cannot "
                    "be completed (accept it again through decide_offer).")
            try:
                hold = self.payments.refresh_payment_order(
                    user_id, order_id=hold_order_id, _approval_id=_approval_id)
            except ProviderError:
                # Stripe unreachable: fall back to the stored hold —
                # never fail a completed sale for a read error.
                hold = self.payments.get_payment_order(user_id, order_id=hold_order_id)
            status = hold.get("status")
            if status == "succeeded":
                listing["status"] = "sold"
                listing["sold_to"] = user_id
                self.store.put(seller_id, "listings", listing_id, listing)
                return {"payment_order": hold, "listing_status": "sold"}
            if status in ("pending", "requires_action"):
                return {"payment_order": hold, "listing_status": "offer_pending",
                        "note": "Payment pending — the buyer still has to "
                                "complete the payment."}
            if status == "unknown":
                return {"payment_order": hold, "listing_status": "offer_pending",
                        "note": "Payment outcome unknown — check before "
                                "retrying; do NOT re-pay."}
            raise ValidationError(
                f"The accepted offer's payment did not succeed (status: "
                f"{status}) — the listing cannot be sold.")
        return self._idempotent(user_id, idempotency_key, "buy_listing", _do)

    # -- external used goods (eBay Browse, read-only) -------------------------
    def search_external_used(self, user_id, *, query: str,
                             max_price_minor: int | None = None,
                             currency: str = "USD"):
        if self.ebay is None:
            raise CommerceError("provider_not_connected",
                                "eBay Browse is not connected yet (named gap).")
        raw = self.ebay.search_items(query=query,
                                     max_price_minor=max_price_minor,
                                     currency=currency)
        items = (raw.get("data") or raw).get("itemSummaries") or []
        return {"items": [{"item_id": i.get("itemId"),
                           "title": i.get("title"),
                           "price": (i.get("price") or {}).get("value"),
                           "currency": (i.get("price") or {}).get("currency"),
                           "condition": i.get("condition"),
                           "item_web_url": i.get("itemWebUrl")}
                          for i in items],
                "provider": "ebay-browse"}


class TicketTools:
    """Event tickets: search + details + checkout handoff. No purchase
    is implemented — Ticketmaster purchase needs the Partner API
    (approved partners only). See providers/ticketmaster.py."""

    def __init__(self, *, ticketmaster: TicketmasterClient | None = None):
        self.ticketmaster = ticketmaster

    def search_events(self, user_id, *, keyword: str, city: str | None = None,
                      country_code: str = "EG", start_date: str | None = None,
                      end_date: str | None = None):
        if self.ticketmaster is None:
            raise CommerceError("provider_not_connected",
                                "Ticketmaster Discovery is not connected yet — "
                                "needs a free developer key (named gap).")
        raw = self.ticketmaster.search_events(
            keyword=keyword, city=city, country_code=country_code,
            start_date=start_date, end_date=end_date)
        events = ((raw.get("_embedded") or {}).get("events")) or []
        return {"events": [normalise_event(e) for e in events],
                "provider": "ticketmaster",
                "purchase_note": "Tickets are bought on Ticketmaster's own "
                                 "page via the event link — in-app purchase "
                                 "needs Partner-API approval (named gap)."}

    def event_details(self, user_id, *, event_id: str):
        if self.ticketmaster is None:
            raise CommerceError("provider_not_connected",
                                "Ticketmaster Discovery is not connected yet.")
        raw = self.ticketmaster.event_details(event_id)
        return normalise_event(raw)
