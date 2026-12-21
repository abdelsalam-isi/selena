# Selena UI contract — G3b commerce (candidate, spec only)

Selena is frontend/interface ONLY; this file is the **contract** the
Selena chat UI implements against the Hermes tools. No Selena code was
changed in this candidate (deploy ban; frontend is a separate track).

## What the user sees, per flow

### Booking (flights / hotels / restaurants / cars / trains)
* Search results render as **cards**: route/dates, provider, total
  price (integer minor units, formatted), refund/change terms where
  the provider gives them, and the offer expiry ("held until …").
  Test-mode results are labelled "test offer — not a real ticket".
* Choosing an offer shows a **summary card** + an approval card
  (ask-as-choices, function 7): "Book this for 123.45 USD?" with
  Confirm / Change / Cancel. Tapping Confirm continues the turn.
* Confirmed: a booking card with confirmation code + "Manage"
  (view / cancel). Cancelled: struck-through card + refund note
  where the provider gives one.
* Unknown outcome (provider 5xx on a write): the UI says "We don't
  know yet — checking, do not book again" and shows a Check status
  button. It NEVER offers a retry-book button.

### Payments / wallet / plans
* Wallet shows **masked labels only** (`Visa ....4242`), never a
  full number. Adding a card happens on the provider's hosted page
  (Stripe Checkout / Shop Pay) — no card fields in Selena chat.
* Plan upgrade: the plan card shows the plan name and daily tokens
  (FREE 300K / PRO 3M / MAX 9M / ULTRA 27M — the live quota values,
  unchanged). Tapping a paid plan opens the hosted checkout; Selena
  shows "Payment received — your plan is being activated" and the
  quota counter itself is the source of truth (it only changes when
  the quota system honours the payment).
* Failed/declined payment: plain-language reason, no retry loop.
  The user starts a new payment explicitly if they want one.

### Marketplace
* A listing card shows title, price, condition, seller display name.
  It NEVER shows a user id, email or phone. Contact goes through
  Selena messaging (G5b), not the listing.
* Offers: the buyer sees "Offer sent — waiting for the seller";
  the seller sees the offer as an approval card (Accept / Decline).
  Accepting creates the PaymentOrder hold and shows "Payment pending".
  The buyer completes the purchase against that accepted offer; when
  the hold has succeeded the listing shows "Sold". No second charge
  is ever created — the purchase reuses the hold. A purchase with no
  accepted offer is refused, and a listing that is sold or withdrawn
  cannot be bought.

### Tickets
* Event cards show name, date/time, venue, city, price range **only
  when the provider listed one**; otherwise "Price on Ticketmaster".
  The button is "View on Ticketmaster" (official per-offer link).
  There is no in-app "Buy ticket" button until the Partner API gap
  closes.

## Hard UI rules (from the owner)
* No technical details on any user-facing surface (no provider names
  in error text, no ids, no "test mode" jargon beyond the test-offer
  label above).
* Amounts always show currency + formatted major units; the integer
  minor-unit value never reaches the UI.
* Every money step is an explicit user tap on an approval card —
  the agent never charges from a plain-text reply.
