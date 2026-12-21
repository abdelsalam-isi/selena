# G3b — Commerce: functions 14, 15 (missing part), 16 — IMPLEMENTER REPORT

**Status: CANDIDATE ONLY. Nothing live, nothing deployed, no live
writes, no restarts.** Built 2026-11-11 ~02:40–03:10 EET in
`~/workspace/selena-bot-functions-20261111/groups/g3b-commerce/`.
All files here are freshly written (no candidate tree was copied, so
no de-linking was needed; no foundation tree was touched).

## What was built

### Shared interface (Hermes side, `hermes/tools/commerce/`)
| File | What it is |
|---|---|
| `errors.py` | `CommerceError` + codes (`isolation_denied`, `approval_required`, `provider_error` with `unknown_outcome`, `card_required`, `rail_unavailable`, …) |
| `money.py` | `Money`: integer minor units + ISO-4217 only; floats rejected at the boundary |
| `vault_adapter.py` | Surrogate detection + `redact()` (surrogates, card-like numbers, Bearer, keys); clients refuse an unresolved `{{vault:…}}` fail-closed; re-uses the Sentinel candidate vault when importable, else a same-shape fallback |
| `transport.py` | `Transport` interface; `UrllibTransport` (real HTTPS, live wiring only); deterministic `StubTransport` (records every call, redacts headers) |
| `store.py` | Per-user scoped store (one 0600 JSON file per user, or in-memory for tests); every record carries `user_id`; cross-owner writes raise `IsolationError`; cross-user reads fail as `NotFoundError` (existence never confirmed); idempotency claim/store; redacted audit log |
| `gate_adapter.py` | `DenyByDefaultGate` (reads allowed, money actions need a confirmed approval id); `SentinelGateAdapter` (wraps a real `Sentinel` via duck-typed `guard()`; vault-resolved args only on ALLOW) |
| `registry.py` | 36-tool registry: name → risk (SAFE search/get/list, SENSITIVE money) + handler |
| `booking_tools.py` | Function 14: flights/hotels/restaurants/cars/trains/purchases — search → hold/validate → book → confirm; cancel; idempotent bookings; unknown-outcome state (never auto-retry a charge) |
| `payments.py` | Function 15 missing part: `PaymentOrder` state machine, Stripe PaymentIntent/refund/Checkout Session, webhook HMAC verification, wallet (masked labels only), plan checkout mapping (config-only Price ids) |
| `marketplace.py` | Function 16: Selena marketplace (listing + offer state machines, dual-write so seller reads are same-user, public shape hides identity) + TicketTools (search/details + checkout handoff, no purchase) |
| `providers/` | One client module per provider, documented API surface, `test` mode default: `duffel.py` (flights/stays/cars), `amadeus.py` (hotels, Enterprise-gated), `opentable.py`, `rail.py` (interface + stub + honest refusal), `shopify_ucp.py`, `stripe_payments.py`, `ticketmaster.py`, `ebay.py` (Browse read-only; writes explicitly refused) |

### Docs
* `PROVIDERS.md` — research-by-meaning rationale per provider + 10 named gaps (G-PROV-1…10).
* `selena/UI-CONTRACT.md` — what the Selena chat UI shows per flow (spec only; no Selena code changed).

## Provider choices (researched by meaning, web-searched 2026-11-11)
* **Flights: Duffel** — self-serve, test token, test-mode sandbox (ZZ airline). Amadeus Self-Service was decommissioned 2026-07-17 (three agreeing sources) → Amadeus is alternate/gated, not primary.
* **Hotels: Duffel Stays** primary, Amadeus Enterprise alternate.
* **Restaurants: OpenTable** (RID → availability → book; 1–20 diners; card-required slots refused with a clear code).
* **Cars: Duffel** rental-car surface.
* **Trains: NO provider** — no self-serve rail booking API exists; interface + stub + honest refusal shipped instead.
* **Purchases: Shopify UCP** (cart → checkout → complete-once; wallet-paid).
* **Payments: Stripe** (test-mode sandbox, PaymentIntent, hosted Checkout, HMAC webhooks).
* **Marketplace (external): eBay Browse** read-only; Sell/Order writes need per-seller OAuth + limited-release approval → explicit refusals.
* **Tickets: Ticketmaster Discovery** (free key, 5,000/day); purchase is Partner-API-only → checkout-link handoff, no fake purchase.

## Billing-model fit (function 15)
* The live subscriptions/quota system was **not touched**: plans FREE 300K / PRO 3M / MAX 9M / ULTRA 27M per day, bank up to 3×, hard block 350K, grace to 349,999 — unchanged (test asserts the values).
* Owner model: everyone FREE except users he explicitly marks paid. Default = FREE with no payment object; a paid plan needs owner-marked-paid AND a succeeded PaymentOrder. This module never auto-upgrades anyone.
* No Stripe Price id is invented: `create_plan_checkout` refuses with `plan_price_not_configured` until the owner configures one.
* **Entitlement boundary (deliberate): a succeeded PaymentOrder does NOT flip quota.** It is the verified input the quota system consumes; honouring it is a separate owner-approved step (gap G-PROV-9).

## Tests run (all stub-only; no network, no credentials)
```
python3 -m pytest tests/ -q        -> 38 passed in 0.13s
python3 -m py_compile (all .py)    -> COMPILE-OK
```
* `test_booking.py` (12): search/hold/book flight, idempotent replay = 1 provider POST, approval-required deny, no-idempotency-key refusal, §36 isolation, cancel idempotence, hotel/car/train stub paths, restaurant lookup→availability→book, party >20 refused, rail-unavailable honest refusal, 5xx → `unknown` state with "do NOT re-book".
* `test_payments.py` (9): plans unchanged, payment create + idempotent replay (1 Stripe POST), approval deny, isolation, Money rejects floats/negatives, refund flow + double-refund refusal, plan checkout (PRO configured / ULTRA refused / FREE refused), wallet masked labels only + full-PAN rejection, webhook HMAC verify + bad-signature drop.
* `test_marketplace_tickets.py` (8): full offer flow → sold, decline → active, no self-offers, public shape hides identity, bad condition refused, eBay search, ticket search (checkout link, Partner-API note), event without price says so.
* `test_interface.py` (9): surrogate-to-client refused, redact strips surrogates/cards/Bearers, store rejects unresolvable identity + cross-owner writes, gate allows reads / denies money + unknown tools, registry covers all 36 tools with correct risk levels, **real Sentinel adapter test** (imports the W23 candidate `Sentinel`: with no quota backend wired it denies everything fail-closed with the Arabic quota sentence — conformance verified, not assumed).

Two test-driven fixes during the build: (1) marketplace dual-write copies carried the buyer's owner id and tripped the store's own §36 check — fixed by re-keying each copy to its owner; (2) my first Sentinel expectation (reads auto-allow) was wrong — the real Sentinel denies fail-closed without a quota backend, and the test now asserts exactly that.

## Named gaps (nothing faked; live proof needs these)
* G-PROV-1 Duffel test key (owner account + vault) — unblocks flight/hotel/car live proof.
* G-PROV-2 Amadeus Enterprise agreement — unblocks Amadeus hotel depth.
* G-PROV-3 OpenTable per-user consent (G3a connect flow).
* G-PROV-4 Stripe account + test key + Price ids (owner-configured).
* G-PROV-5 Ticketmaster free developer key.
* G-PROV-6 eBay developer app + Order-API approval.
* G-PROV-7 Trainline/operator partner agreement (trains).
* G-PROV-8 Shopify UCP merchant + wallet connection.
* G-PROV-9 Entitlement honouring: payment → quota (owner-approved quota-system step).
* G-PROV-10 Shared listings index: candidate uses per-user files + service-side dual-write; production needs a shared index with row-level scoping (all reads here are already same-user by construction).

## Claim classification
* **Verified:** all code behaviour above (38/38 tests, stub transport); provider facts cited in PROVIDERS.md from the 2026-11-11 web searches; live plan/quota values (from MEMORY.md records, asserted in tests).
* **Partially Verified:** Duffel car/Stays endpoint shapes and eBay sandbox details (single-source secondary); the real-Sentinel adapter behaviour (verified against the W23 candidate, not the live Sentinel).
* **Inferred:** that Duffel/Amadeus/Stripe endpoint shapes in the clients match the providers' current docs (pinned in stub tests; live proof pending G-PROV-1/4).
* **Unknown / NOT claimed:** any live-provider behaviour. No live booking, payment, listing or ticket purchase has been made or proven. No live proof is claimed anywhere in this candidate.

---

## Fix round (2026-11-11, post-review) — conditions C1–C7 closed

Independent review verdict was CONDITIONAL PASS (REVIEW.md). All 10
material defects D1–D10 and minors d1–d15 are fixed in this candidate;
nothing below rewrites the history above — it corrects and extends it.
No live writes, no deploys, no restarts, no files touched outside this
group dir. The delta reviewer re-checks; no PASS is claimed here.

### C1 (D1) — failed writes no longer poison their idempotency key
* `store.claim_idempotency` is now a pure lookup: it never claims
  before execution. `store_idempotency_result` claims ONLY after the
  write succeeds. A failed (4xx/validation) write leaves its key free
  — a replay re-executes (and can succeed once the provider recovers),
  never silently returning `{}`. A stale pre-fix entry with
  `result=None` is treated as unused. Keys are namespaced by kind
  (`kind:key`), so one key cannot overwrite or replay another kind's
  result (d6; docstring corrected — it never returned True/False).
* Ordering fix found while re-checking: refund and marketplace-buy
  state checks now live INSIDE the idempotent fn, so a same-key replay
  of a completed refund/sale returns the stored result instead of
  tripping the state check the first call already flipped.
* Proven: flight 400 → raise, replay raises again (2 provider POSTs),
  same key succeeds after the provider recovers; payment 400 → raise,
  no order row, same key succeeds after recovery; refund same-key
  replay = 1 Stripe POST.

### C2 (D2 + D3) — marketplace sale state machine enforced
* `buy_listing` now requires an ACCEPTED offer by id (this listing,
  this buyer), a listing still open (active/offer_pending), and an
  amount equal to the accepted offer. Zero-offer buys, declined-offer
  buys, wrong-buyer and wrong-amount buys are refused; a sold listing
  cannot be bought again (same-key replay still returns the stored
  result). New required parameter `offer_id`.
* `decide_offer(accept=True)` creates the PaymentOrder hold via the
  payments module (deterministic key `marketplace-hold-{offer_id}`),
  stores `payment_order_id` on both offer copies, and only then flips
  the offer to `accepted`. If the payments module is not wired it
  fails closed and the offer stays open. `buy_listing` REUSES that
  hold (refreshing it from Stripe; falls back to the stored hold if
  Stripe is unreachable) — no second PaymentOrder is ever created.
  The listing becomes `sold` only when the hold has succeeded.
* `decide_offer`'s `buyer_id` is now optional and validated against
  the offer when given (d11). UI-CONTRACT.md marketplace paragraph
  updated to the fixed flow.

### C3 (D4) — unknown-outcome handling on EVERY money write
* New shared helper `_book_with_unknown` (booking_tools) +
  `_unknown_order` (payments): book_hotel, book_car, book_restaurant,
  book_train, purchase_product, create_payment_order, refund_payment
  and create_plan_checkout all record an `unknown` row with
  "check before retrying; do NOT re-book / re-pay / re-refund" on a
  5xx/network failure, exactly like the flight path already did.
  `PaymentOrder` gains status `unknown` (not final). A refund whose
  outcome is unknown is flagged `refund_unknown` and refresh will not
  silently flip it back to `succeeded`; an order with no intent id
  cannot be refreshed and stays `unknown`. Deterministic failures
  still raise with no row and no key claim (so they stay retryable).

### C4 (D5) — cancel is provider-backed or refused
* Hotel cancel calls Duffel `POST /stays/bookings/{id}/actions/cancel`;
  purchase cancel calls Shopify `POST /checkout/cancel`. Flight /
  restaurant / train cancels were already provider-backed and stay so.
* Car cancel is REFUSED with `cancel_not_supported` and zero provider
  calls — no verified Duffel Cars cancel path exists, so Selena must
  not show "cancelled" while the provider booking stays live.
* `cancel_booking` now honours its `idempotency_key` (d13): the
  cancel is wrapped in `_idempotent`, so the provider cancel is
  called once per key. A provider 5xx on the cancel leaves the row
  `unknown` ("do NOT assume cancelled"), never "cancelled".

### C5 (D6) — gate reconciled with the registry (single source of truth)
* `registry.TOOL_RISK` is now the one table for tool names + risk;
  `build_registry` builds specs from it (and asserts handlers match),
  and `gate_adapter` DERIVES `READ_TOOLS`/`MONEY_TOOLS` from it.
  The invented names (`hold_offer`, `confirm_payment`) are gone; the
  real tools (`hold_flight_offer`, `refresh_payment_order`,
  `list_my_listings`, `withdraw_listing`, …) are in the gate's sets.
  Holds are SAFE (d15 — `hold_flight_offer` moves no money).
* Every sensitive tool routes through `guard()`: added gate calls to
  `withdraw_listing`, `add_wallet_method`, `remove_wallet_method`
  and (as a read, consulted first) `refresh_payment_order`; fixed the
  gate-call names `decide_offer` (was `accept_offer`) and
  `create_plan_checkout` (was `create_payment`).
* Registry grew 36 → **39 tools (22 safe / 17 sensitive)**: added
  `remove_wallet_method` (sensitive; it existed as a method but had
  no registry entry) and the two Duffel Stays steps
  `fetch_stay_rates` + `create_stay_quote` (both safe — no money
  moves). The original 36 names are all still present.

### C6 (D7 + minors) — Duffel Stays + OpenTable reworked to documented shapes
* Duffel Stays (re-verified against Duffel's own Stays guide,
  duffel.com/docs/guides/getting-started-with-stays, + the API
  reference): search (`POST /stays/search`, lat/lng + radius or
  accommodation id) → rates (`POST /stays/search_results/{id}/actions/fetch_all_rates`)
  → quote (`POST /stays/quotes` with `rate_id`) → booking
  (`POST /stays/bookings` with `quote_id` + guests + email + phone);
  plus `GET /stays/bookings/{id}` and
  `POST /stays/bookings/{id}/actions/cancel`. Tool flow:
  `search_hotels` → `fetch_stay_rates` → `create_stay_quote` →
  `book_hotel(quote_id, …)`. The old `{location, …}` search and
  `{stay_offer_id}` booking shapes are gone.
* OpenTable (Consumer API v2, diner flow): availability search →
  slot lock (5 min, hard-coded) → `POST /v2/booking/{rid}/reservations`
  → find/cancel on `/v2/booking/{rid}/reservations/{confirmationId}`;
  `X-Request-Id` on writes; base host `platform.opentable.com`;
  discovery via the Directory API. The In-House API
  (`/inhouse/v1/…`) is the restaurant's own voice channel, not the
  diner flow, and is not used. Verification class is stated per path
  in the client docstring: create-reservation path, lock step and
  X-Request-Id are Verified; availability / slot-lock / Directory
  paths are Inferred (confirm against the public Postman collection
  at live-wiring time). `book_restaurant` locks the slot, books with
  the token, and releases the lock if booking fails.
* G-PROV-1 corrected and split (PROVIDERS.md): 1a flights test key,
  1b Stays separate access, 1c Cars sandbox-unavailable + car-cancel
  refusal. G-PROV-3 rewritten to lead with the partner application +
  signed agreement (3–4 weeks) before any API call; per-user consent
  is secondary. Duffel car shapes stay explicitly unverified guesses
  pinned only by the stub.

### C7 (D8 + D9 + D10) — Stripe live path, surrogates, vault claim
* Stripe `_form_post` now routes EVERY call through the injected
  transport (`form_body`), no raw urllib fallback, no stub detection
  by class name (d12). `unknown_outcome` comes only from
  `require_ok` on a 5xx/network write: a 4xx validation failure is
  definitively "not charged" (`unknown_outcome=False`).
* `create_plan_checkout` is idempotent (`idempotency_key` required,
  kind `create_plan_checkout`): a retry returns the stored session,
  never a duplicate Checkout Session / PaymentOrder row.
* D9: an unresolved `{{vault:…}}` `payment_method_id` is REFUSED
  (`ValidationError`); it is never silently dropped to `None` with
  the payment proceeding. A resolved `pm_…` id passes through
  unchanged.
* D10 corrected, plainly: "re-uses the Sentinel vault" was FALSE.
  `SENTINEL_VAULT_AVAILABLE` (dead probe, read nowhere) is REMOVED;
  no code in this candidate imports, reads or calls `sentinel.vault`.
  What ships is a same-shape local stand-in (surrogate detection +
  redaction + fail-closed refusal). Surrogate resolution is owned by
  the real Sentinel's allow path (surfaced by `SentinelGateAdapter`);
  wiring real resolution is new gap G-PROV-11.

### Minors d1–d15
* d1 — per-file counts corrected: test_payments 10, test_interface 8
  (total was right); new totals below.
* d2 — the 350K hard block + 349,999 grace ceiling are now fields on
  the FREE plan (`hard_block_tokens`, `grace_ceiling_tokens`), asserted
  in tests. They are DISPLAY-ONLY copies of the live quota values:
  this module does not enforce quota.
* d3 — Sentinel deny reason corrected: the fail-closed "cannot verify
  balance" sentence, NOT the "Arabic hard-block sentence". Fixed in
  the test comment and here.
* d4 — the Sentinel test now skips (does not fail) when the W23
  candidate tree is absent; the suite is self-contained. It also
  covers the adapter's default proposal path (no `proposal_factory`),
  which denies fail-closed.
* d5 — `Money.from_dict` rejects floats/strings (never coerces
  `12.5 → 12`); `Money(450, "JPY").major == "450 JPY"`.
* d7 — `handle_webhook` genuinely records recognised events, in the
  service's in-memory `webhook_events` log (webhooks carry no user
  id, so they cannot be filed in a per-user store); "recorded" is now
  true.
* d8 — `search_flights` handles `data` as a list; `require_ok` takes
  `is_write` and no longer marks GET 5xx as `unknown_outcome`.
* d9 — Ticketmaster `_url` URL-encodes params; Amadeus `get_access_token`
  sends form-encoded fields via the transport.
* d13 — cancel honours its idempotency key (see C4).
* d14 — owner-marked-paid is now modelled: `mark_user_paid` /
  `owner_marked_paid` / `paid_plan_eligible` (mark AND a succeeded
  PaymentOrder for that plan). G-PROV-9 extended accordingly.
* d15 — hold risk settled: SAFE in the registry, derived into the gate.

### Tests re-run (fresh copy, stub-only, no network/credentials)
```
rm -rf /tmp/g3b-fix-copy && cp -r <group> /tmp/g3b-fix-copy
cd /tmp/g3b-fix-copy && python3 -m pytest tests/ -q
-> 80 passed in 0.28s
python3 -m py_compile (all .py) -> COMPILE-OK
```
Per-file: `test_booking.py` 12, `test_fix_round.py` 42 (new),
`test_interface.py` 8, `test_marketplace_tickets.py` 8,
`test_payments.py` 10 = 80. The two real-Sentinel tests RAN on this VM
(the W23 candidate tree exists here) — 0 skipped. `test_fix_round.py`
pins every condition above: C1 failure-path replay (flight 400,
payment 400, stale claim, kind namespacing, refund replay), C2 sale
state machine (no-offer / declined / wrong-amount / own-listing buys,
accept-without-payments fails closed, buy replay), C3 unknown rows
(hotel/car/restaurant/purchase/payment/refund/plan-checkout 5xx),
C4 provider-backed hotel + purchase cancels, car-cancel refusal,
cancel once-per-key, cancel 5xx → unknown, C5 gate/registry equality
(39 tools, 22/17), sensitive tools gated, C6 documented Stays +
OpenTable call shapes, C7 Stripe transport + 4xx/5xx semantics +
checkout idempotency + surrogate refusal + vault-claim removal, and
minors d2/d5/d7/d8/d9/d11/d14.

### Gaps — updated (see PROVIDERS.md)
* D1–D10 are FIXED items now, not omissions: they appear here and in
  PROVIDERS.md's "Fixed in the fix round" list, not in the gap table.
* G-PROV-1 → 1a/1b/1c (flights key / Stays access / Cars sandbox).
* G-PROV-3 → partner agreement first, consent second.
* G-PROV-9 extended to owner-marked-paid (flag modelled; honouring
  still the owner-approved quota-system step).
* G-PROV-11 (new) — real vault surrogate resolution is not wired.
* Flight cancel — CORRECTED in fix round 2 (R1, see appended section
  below): the candidate now uses Duffel's OWN guide's two-step flow
  ("Cancelling an Order", duffel.com/docs/guides/cancelling-an-order —
  create an unconfirmed cancellation quote via
  `POST /air/order_cancellations`, then confirm via
  `POST /air/order_cancellations/{id}/actions/confirm`). The earlier
  wording here — which attributed the two-step flow to "a Duffel
  skill summary" and said the single cancel action was "kept as the
  reviewer verified it" — was wrong and is replaced by this correction.
  The single `POST /air/orders/{id}/actions/cancel` is gone from the
  candidate: no such endpoint was found in Duffel's API reference.

### What stayed intact (reviewer-verified, untouched by the fix round)
§36 store, flight flow (search→hold→gated book→confirm, replay = 1
provider POST, cancel idempotent), Money integer-minor-units, wallet
masked-labels-only, `plan_price_not_configured` refusal, webhook HMAC
verification, eBay read-only, Ticketmaster checkout-link handoff,
no-Stripe-Price invented, succeeded payment does NOT flip quota, live
quota system untouched. Provider spot-checks (Amadeus decommissioned
2026-07-17; no self-serve rail API; Duffel flights) were not
re-litigated.

---

## Fix round 2 (2026-11-11, post-delta-review) — conditions R1–R5 closed

Independent delta review verdict was CONDITIONAL PASS (REVIEW-DELTA.md).
Its five remaining conditions are fixed in this candidate; nothing
below rewrites the history above — it corrects and extends it. No live
writes, no deploys, no restarts, no files touched outside this group
dir. The delta re-reviewer re-checks; no PASS is claimed here.

### R1 (N-D1) — flight cancel reworked to Duffel's documented two-step flow
* Duffel's OWN guide "Cancelling an Order"
  (duffel.com/docs/guides/cancelling-an-order, re-fetched 2026-11-11)
  says cancellation "happens in 2 steps": create an unconfirmed
  cancellation quote via `POST /air/order_cancellations` with
  `{"data": {"order_id": ...}}` (returns the quote: `refund_amount`,
  `refund_currency`, `refund_to`, `expires_at`), then confirm via
  `POST /air/order_cancellations/{id}/actions/confirm` (returns the
  quote with `confirmed_at`; the quoted refund then applies; only the
  most recent quote can be confirmed, else `order_cancellation_stale`).
  A targeted search of Duffel's API reference found no single
  `POST /air/orders/{id}/actions/cancel` endpoint.
* `providers/duffel.py`: new `create_order_cancellation` +
  `confirm_order_cancellation`; `cancel_order` now orchestrates the
  two steps (create, then confirm with the returned quote id) and
  raises if the quote carries no id. The old single action is gone.
  `booking_tools.cancel_booking` (flight) records the confirmed
  quote's refund preview on the row (`cancellation_id`,
  `cancellation_refund_amount/currency/to`). A 5xx on EITHER step is
  unknown-outcome, so the booking stays `unknown`, never "cancelled".
* REPORT.md's flag is CORRECTED, not just restated: the two-step flow
  is attributed to Duffel's own guide (not "a Duffel skill summary"),
  and the "kept as the reviewer verified it" stance is dropped — that
  verification no longer stood against the vendor's own guide.
  G-PROV-1a (PROVIDERS.md) now records the cancel flow.
* Proven: client-level test asserts create-then-confirm call order +
  bodies and the absence of the old action URL; booking-level test
  asserts the refund preview on the cancelled row and exactly one
  create + one confirm; a 5xx on the create step leaves the booking
  `unknown`. The old C4 cancel tests were updated to the new paths
  (once-per-key now counts one create + one confirm; the cancel-5xx
  test now fails the confirm step).

### R2 (n1) — the decline branch is gated like every sensitive tool
* `marketplace.decide_offer` called `_require_gate` only on the accept
  path — `decide_offer(accept=False)` executed with zero approvals
  even though it is a state change on a registry-`sensitive` tool
  (offer → declined, listing `offer_pending` → `active`). The gate
  call now sits BEFORE the accept/decline split, so both branches
  route through `guard()`; REPORT.md's "every sensitive tool routes
  through `guard()`" is true again. No re-scoping was needed.
* Proven: a decline through an unapproved gate raises
  `ApprovalRequired` with the offer still `open` and the listing
  still `offer_pending`; the same decline with an approval goes
  through. Existing decline call sites in the suite now pass the
  approval id (they previously relied on the bypass).

### R3 (n2) — accept fails closed on an unknown (or failed) hold
* `decide_offer(accept=True)` used to flip the offer to `accepted`
  even when `create_payment_order` returned an `unknown` hold (Stripe
  5xx, C3 design) — leaving an accepted-but-unpayable offer that
  `buy_listing` refuses, with no path back: a stuck listing. Now the
  hold status is checked before any flip: `unknown`, `failed` or
  `cancelled` holds raise `ProviderError` (unknown_outcome=True only
  for `unknown`) and the offer stays `open`, the listing stays
  `offer_pending`. A failed accept bumps `hold_attempt` on the offer,
  so a retry mints its hold under a fresh idempotency key
  (`marketplace-hold-{offer_id}-retry{n}`) — the unknown hold's key
  already stores the unknown result and must not be replayed as a
  fresh charge. Pending / requires-action / succeeded holds accept
  exactly as before.
* Proven: accept with a 5xx hold raises unknown-outcome, offer stays
  `open`, buy refuses cleanly with "accepted" (listing still
  `offer_pending`, never stuck), and after the provider recovers the
  SAME offer re-decides and the sale completes (`sold`); accept with
  a definitively failed hold keeps the offer `open` with
  `last_hold_status == "failed"`.

### R4 (n3) — cancelling an unknown-outcome booking is refused
* `cancel_booking` skipped the provider call for rows with no
  `provider_booking_id` — exactly the case for an `unknown` row — and
  flipped it to `cancelled` with zero provider calls, while the
  booking may exist at the provider and stay live/chargeable. Now an
  `unknown`-status row is REFUSED up front
  (`cancel_unknown_outcome`: "check and reconcile it before
  cancelling") before any gate call, provider call or idempotency
  claim; the row stays `unknown`. This matches C4's own rule (a
  provider 5xx on the cancel leaves the row `unknown`, never
  "cancelled").
* Proven: a hotel booking left `unknown` by a 5xx, then cancelled,
  raises `cancel_unknown_outcome`, the row stays `unknown`, and the
  provider transport records zero calls.

### R5 (n4) — owner identity is enforced in code for mark_user_paid
* `mark_user_paid` took `marked_by` as free text and checked nothing
  ("OWNER-ONLY by deployment wiring" was a docstring, not a check).
  Now `PaymentService` takes an `owner_user_id` at construction (the
  owner's user id, resolved by deployment wiring), `mark_user_paid`
  requires `caller_user_id` equal to it, the free-text `marked_by`
  parameter is removed (the recorded `marked_by` is the proven caller
  id), and a service with no owner identity configured refuses
  fail-closed (`owner_identity_not_configured`). A non-owner or
  missing caller raises `owner_only` and records nothing.
* Gap recorded explicitly (PROVIDERS.md G-PROV-9): the SOURCE of the
  wired `owner_user_id` at live wiring still needs a real
  owner-identity provider — it must come from the authenticated owner
  session (e.g. a Sentinel-resolved owner id), never from agent
  input or a config string the agent can supply. Until that wiring
  exists, marking refuses; nothing in this candidate invents an
  owner-identity source.
* Proven: owner caller succeeds (mark records the owner id),
  non-owner and missing callers fail with `owner_only`, a free-text
  `marked_by` call fails (parameter gone), an unconfigured service
  fails with `owner_identity_not_configured`. The test payments
  fixture wires `owner_user_id="user_owner"` (conftest `OWNER_ID`).

### C3-train — train 5xx is now test-pinned
* The plain rail stub could not produce a 5xx, so "train 5xx →
  unknown row" was code-wrapped but test-unproven. New
  `FailingRailProvider` (stub subclass, exported from
  `providers/__init__.py`): searches/cancels like the stub, but
  `book` raises a rail 5xx `ProviderError` with
  `unknown_outcome=True`. Test pins it: `book_train` against the
  failing rail returns an `unknown` row with "do NOT re-book".
  Nothing about the train gap itself changed — there is still no
  live rail provider (G-PROV-7).

### Tests re-run (fresh copy, stub-only, no network/credentials)
```
rm -rf ~/workspace/.tmp-g3b-fix2 && cp -r <group> ~/workspace/.tmp-g3b-fix2
cd ~/workspace/.tmp-g3b-fix2 && python3 -m pytest tests/ -q
-> 90 passed in 0.47s
python3 -m py_compile (all .py) -> COMPILE-OK
```
Per-file: `test_booking.py` 12, `test_fix_round.py` 42,
`test_fix_round2.py` 10 (new), `test_interface.py` 8,
`test_marketplace_tickets.py` 8, `test_payments.py` 10 = 90.
Self-containment re-verified: with `HOME` pointed at an empty dir
(W23 Sentinel tree absent) the suite is 88 passed, 2 skipped (the two
real-Sentinel tests skip; pytest itself needed `PYTHONPATH` pointed
at the user site-packages, as in the delta review). Group dir contains
no `__pycache__`, `.pytest_cache` or `*.pyc` (all runs were on the
scratch copy).

### What was deliberately NOT changed
C1, C2 (except the n2 hold check), C3 (except the train pin), C4
(except n3 and the R1 flight-cancel rework), C5 (except the decline
gate), C6-Stays, C6-OpenTable classification, C7, minors d1–d15,
and gaps G-PROV-1a/1b/1c–11 — all Verified by the delta reviewer and
left as they were. The OpenTable Inferred/Verified classification and
the Stays search radius unit are honestly recorded and untouched.
