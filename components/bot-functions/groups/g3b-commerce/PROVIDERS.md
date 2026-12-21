# G3b — Provider research & rationale (by meaning, 2026-11-11)

All provider facts below were web-searched on 2026-11-11 (see REPORT.md
for the queries). Claim classes: **Verified** = provider docs / multiple
agreeing secondary sources in the search results; **Partially Verified** =
single secondary source; **Inferred** = our judgement from those facts.
No live account was used; no live-provider proof exists for any provider
below — every live proof is a NAMED GAP.

The Muse app's connectors (Duffel, OpenTable, Shopify UCP, Stripe, Stripe
Link, Shop Pay, Ticketmaster, eBay) were used as reference points for
**what a provider looks like** (flow shape, safety rules). Selena builds
its **own** integration against each provider's public API; nothing is
copied from the Muse deployment.

## Flights — Duffel (chosen) — Verified

* One REST API for flights (+ stays + cars); self-serve signup; test
  token from the dashboard; $3/order + 1% pricing quoted in secondary
  sources; no IATA accreditation needed (Duffel's own accreditation).
* Test mode is a real sandbox: searches return Duffel Airways (ZZ);
  no money moves, no real ticket. Test data is NOT realistic
  schedules/prices — documented limit.
* Flow: offer request → offer → order (create + pay in one step);
  offers go stale fast, so re-validate immediately before ordering.
* Rejected: **Amadeus** — Self-Service decommissioned 2026-07-17
  (three agreeing sources); Enterprise needs a commercial agreement.
  Amadeus client is still built (hotels depth) but live use is gated.

## Hotels — Duffel Stays (primary), Amadeus (alternate, gated) — Verified

* Duffel Stays covers search + booking in the same API/key as flights,
  BUT it needs a SEPARATE access request ("Request access to Duffel
  Stays") beyond the flights key — see G-PROV-1b.
* Documented Stays flow (Duffel Stays guide, re-verified 2026-11-11;
  client reworked to it in the fix round): search by lat/lng + radius
  or accommodation id (`POST /stays/search`, returns `search_result_id`)
  → fetch all rates (`POST /stays/search_results/{id}/actions/fetch_all_rates`,
  returns `rate.id`) → quote (`POST /stays/quotes` with `rate_id`,
  returns `quote.id`, valid minutes) → booking (`POST /stays/bookings`
  with `quote_id` + guests + email + phone). Get/cancel:
  `GET /stays/bookings/{id}`, `POST /stays/bookings/{id}/actions/cancel`.
* Amadeus Hotel Search v3 (`/v3/shopping/hotel-offers`) + Hotel
  Booking (`/v1/booking/hotel-bookings`) is the deepest hotel inventory,
  but requires the Enterprise agreement today — NAMED GAP.

## Restaurants — OpenTable (chosen) — Verified (paths) / Partner-gated (access)

* Online Booking API (Consumer API v2) for diner bookings:
  availability search → slot lock (5 minutes, hard-coded, DELETE to
  release) → `POST /v2/booking/{rid}/reservations` → find/cancel on
  `/v2/booking/{rid}/reservations/{confirmationId}`. POST/PUT/PATCH
  carry a unique `X-Request-Id` for safe retries; auth is OAuth 2.0
  client credentials. Restaurant discovery uses the Directory API.
  The In-House Booking API (`POST /inhouse/v1/booking/{rid}/reservations`)
  is the restaurant's own voice/phone channel, NOT the diner flow.
  Exact availability / slot-lock / Directory paths are Inferred (same
  v2 namespace / documented family — confirm against the public
  Postman collection at live-wiring time); the create-reservation
  path, the lock step and X-Request-Id are Verified.
* Party 1–20; larger parties go direct, never split.
* Card/deposit/prepayment slots cannot be booked via the API — the
  client refuses those with a clear `card_required` code.
* Access — CORRECTED (G-PROV-3): OpenTable has NO self-serve API key.
  Every API family needs a partner application, use-case review,
  approved-partner sandbox, and a SIGNED AGREEMENT before production
  (3–4 weeks). Per-user consent (G3a connect flow) is secondary — it
  cannot substitute for the partner gate.

## Rental cars — Duffel (chosen) — Partially Verified

* Duffel's rental-car surface (pay-at-pickup, Beta) matches the
  Muse-side CLI contract in shape only: the client shapes
  (`/cars/search`, `/cars/bookings`) are UNVERIFIED guesses pinned
  only by the stub. Duffel's own docs say only accommodation flows
  book in the sandbox — a sandbox car booking is expected to fail.
  Live car inventory proof is a NAMED GAP (needs a Duffel test key),
  and car CANCELLATION is refused from Selena until a verified
  provider cancel path exists (no cancel endpoint is documented in
  the sources checked).

## Trains — NO provider (named gap) — Verified (negative)

* No self-serve rail booking API exists comparable to Duffel.
  Trainline / Deutsche Bahn / national operators book only via
  commercial/partner agreements; public APIs are timetable-only.
* Shipped: interface + deterministic stub + honest `rail_unavailable`
  refusal. Do NOT wire a timetable API and call it booking.

## Purchases — Shopify UCP (chosen) — Verified

* Cart → checkout (quote) → checkout complete (pays + places order),
  paid with the user's wallet (Shop Pay / Link by Stripe). No merchant
  sign-in needed.
* Safety: creating a checkout moves no money; complete runs at most
  once per checkout, never auto-retried; a denied approval ends it.

## Payments — Stripe (chosen) — Verified

* Real sandbox (test keys `sk_test_…`, test cards, test clocks for
  subscriptions); same endpoints test/live, only the key changes.
* Covered: PaymentIntent, Customer, Checkout Session (hosted card
  entry — no PAN touches Selena), Refund, HMAC webhook verification.
* Wallet: Shop Pay / Link by Stripe are the user-facing wallets in the
  Muse app; in Selena they arrive via the wallet route of the checkout
  (provider + masked card label only). No card data is stored.
* Owner billing model fit: everyone FREE except users he explicitly
  marks paid. Default = FREE, no payment object. A paid plan needs
  (a) owner marks paid AND (b) a succeeded PaymentOrder. This module
  never auto-upgrades anyone and never changes prices/quotas.
* Stripe Price ids are config-only (`price_ids`); none invented.
  A succeeded PaymentOrder does NOT flip quota — the live quota
  system honours it in a separate, owner-approved step (NAMED GAP).

## Marketplace (external used goods) — eBay Browse (chosen) — Verified

* Buy Browse API: keyword/category/price/condition search over
  eBay's listings; Sell Inventory + Offer APIs create/publish
  listings. Full sandbox with test accounts and mock transactions.
* Write side (sell/order/bid) needs per-seller OAuth + Order-API
  approval (limited release) — implemented as explicit refusals,
  not faked. Selena's own user-to-user marketplace does not depend
  on eBay at all.

## Event tickets — Ticketmaster Discovery (chosen) — Verified

* Free developer key, 5,000 calls/day, 5 req/s; events/venues/
  attractions across Ticketmaster / Universe / FrontGate / Resale.
* BUYING is Partner-API-only (approved distribution partners).
  This client does search + details + price ranges, and hands the
  user the official per-offer checkout link. No in-app purchase
  is claimed.
* Discovery `priceRanges` is often missing/incomplete — the tools
  say so and never invent a price.

## Named gaps (what unblocks live proof)

| Gap | Unblocks it |
|---|---|
| G-PROV-1a Duffel test key (flights) | Owner creates a Duffel account, test key into the vault — unblocks flight live proof only. Flight CANCEL is Duffel's documented two-step flow (fix round 2, R1): create an unconfirmed cancellation quote (`POST /air/order_cancellations`) then confirm it (`POST /air/order_cancellations/{id}/actions/confirm`) — the old single `POST /air/orders/{id}/actions/cancel` is gone from the candidate (no such endpoint in Duffel's API reference); live proof must confirm the quote/confirm round-trip and the refund preview |
| G-PROV-1b Duffel Stays separate access | "Request access to Duffel Stays" (separate from the flights key) — unblocks hotel live proof; the client now follows the documented 4-step flow |
| G-PROV-1c Duffel Cars sandbox | Sandbox car booking is unavailable per Duffel's own docs (only accommodation flows book in the sandbox); live car proof needs a live/promoted Cars arrangement. Car cancel is refused from Selena until a verified provider cancel path exists |
| G-PROV-2 Amadeus Enterprise | Owner decision + commercial agreement |
| G-PROV-3 OpenTable partner agreement (FIRST) + per-user consent (second) | Partner application + use-case review + signed agreement (3–4 weeks) before ANY API call; only then the G3a per-user consent grant. Consent alone unblocks nothing |
| G-PROV-4 Stripe account + test key + Price ids | Owner Stripe account; Price ids configured, never invented |
| G-PROV-5 Ticketmaster developer key | Free signup, key into the vault |
| G-PROV-6 eBay developer app + Order-API approval | Developer signup + application approval |
| G-PROV-7 Trainline / operator partner agreement | Owner decision + commercial agreement |
| G-PROV-8 Shopify UCP merchant + wallet | Merchant + wallet connection |
| G-PROV-9 Entitlement honouring (payment -> quota) + owner-marked-paid | Owner-approved quota-system step. The owner-marked-paid FLAG is now modelled in-candidate (`mark_user_paid` / `owner_marked_paid` / `paid_plan_eligible`: a paid plan needs the mark AND a succeeded PaymentOrder) AND enforced in code (fix round 2, R5: `mark_user_paid` requires a `caller_user_id` equal to the `owner_user_id` wired into `PaymentService` at construction, and refuses fail-closed when none is wired). Honouring it (flipping quota) is still the separate quota-system step. REMAINING GAP: the live source of `owner_user_id` — it must be resolved from the authenticated owner session (e.g. a Sentinel-resolved owner id) at integration, never from agent input or a config string the agent can supply; until that wiring exists, owner-marking refuses |
| G-PROV-10 Shared listings index | Production store: per-user files here are the candidate stand-in; a shared index with row-level scoping is the deploy-time replacement (dual-write in this candidate keeps all reads same-user) |
| G-PROV-11 Real vault surrogate resolution | No code in this candidate resolves `{{vault:…}}` surrogates (the Sentinel-vault reuse claim was false — see fix round). Wiring real resolution (Sentinel adapter path) or a vault client is a live-wiring step; until then the standalone gate refuses unresolved surrogates fail-closed |

## Fixed in the fix round (2026-11-11, post-review) — no longer gaps

The reviewer's code defects D1–D10 are FIXED in this candidate (see
REPORT.md fix-round section), not left as gaps: idempotency poisoning
(D1), marketplace sale state machine + PaymentOrder hold on accept
(D2/D3), unknown-outcome handling on every money write (D4),
provider-backed cancel / car-cancel refusal (D5), gate/registry
reconciliation + gating of every sensitive tool (D6), Duffel Stays
4-step rework + OpenTable v2 paths + corrected G-PROV-1/G-PROV-3
(D7), Stripe transport routing + plan-checkout idempotency +
surrogate refusal + corrected vault claim (D8/D9/D10). Minors d1–d15
are fixed with them. What remains open is live proof (the gaps above)
and the Sentinel expectation wording correction (d3, fixed in the
report) — no known code defect from the review remains unfixed.

## Fixed in fix round 2 (2026-11-11, post-delta-review) — no longer gaps

The delta reviewer's remaining conditions R1–R5 are FIXED in this
candidate (see REPORT.md fix-round-2 section), not left as gaps:
flight cancel reworked to Duffel's documented two-step flow
(create order cancellation → confirm, refund preview recorded;
R1/N-D1), the `decide_offer` decline branch gated like every
sensitive tool (R2/n1), accept fails closed on an unknown/failed
hold — offer stays open and re-decideable (R3/n2), cancelling an
`unknown`-outcome booking refused with zero provider calls (R4/n3),
owner identity enforced in code for `mark_user_paid` (R5/n4), and the
train-5xx unknown row test-pinned via `FailingRailProvider`
(C3-train). G-PROV-1a and G-PROV-9 above are updated for R1 and R5.
