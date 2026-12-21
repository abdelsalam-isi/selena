# G3b — Commerce — INDEPENDENT REVIEW

**Reviewer:** independent reviewer (did not build this). **Date:** 2026-11-11 ~03:xx EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g3b-commerce/` — REPORT.md,
PROVIDERS.md, `selena/UI-CONTRACT.md`, all of `hermes/tools/commerce/` (incl. `providers/`),
all of `tests/`. Read-only review: nothing was fixed, nothing was deployed, no live
writes. My own re-runs and probes ran on a throwaway copy in `/tmp/g3b-review-copy`
(the group dir itself was left untouched except for this REVIEW.md and the
`__pycache__`/`.pytest_cache` artifacts left by the re-run).

**Final verdict: CONDITIONAL PASS** — the candidate is real, substantial, and honest
about its limits at the top level; the core safety properties I could verify hold.
But several behaviours REPORT.md presents as verified are not what the code does
(D1–D9 below), and the gap list omits them. Conditions C1–C7 must be fixed or
explicitly re-scoped as named gaps before this candidate is used as the basis for
live wiring. None of the defects is live-dangerous today (nothing is deployed),
which is why this is conditional, not fail.

## 1. Test re-run (fresh copy)

```
rm -rf /tmp/g3b-review-copy && cp -r <group> /tmp/g3b-review-copy
cd /tmp/g3b-review-copy && python3 -m pytest tests/ -q
-> 38 passed in 0.27s   (REPORT.md claimed "38 passed in 0.13s" — count confirmed, timing differs trivially)
python3 -m py_compile (all .py) -> COMPILE-OK (re-ran: clean)
```

Per-file counts actually observed: `test_booking.py` 12, `test_interface.py` **8**,
`test_marketplace_tickets.py` 8, `test_payments.py` **10** = 38. REPORT.md says
test_payments (9) and test_interface (9) — wrong split, right total (minor, d1).

I read all four test files. They test what REPORT.md says they test, with two
content notes: (a) `test_booking.py::test_provider_failure_unknown_outcome…` only
covers `book_flight` — the "5xx → unknown" behaviour is **not** tested (and not
implemented) for any other write path (see D4); (b) `test_interface.py` asserts
registry names/risk for a subset of tools, not the full 36 — I verified the full
36 myself (below).

## 2. Per-claim verdicts

| # | Claim (REPORT.md / PROVIDERS.md) | Verdict | Evidence |
|---|---|---|---|
| 1 | 38 tests pass, stub-only, no network/credentials | **Verified** | Fresh-copy re-run: 38 passed. All providers injected with `StubTransport`; `UrllibTransport` is only the default in `ProviderClient.__init__` and is never exercised by the tests. |
| 2 | 36-tool registry, SAFE search/get/list, SENSITIVE money | **Verified** | Counted independently: 36 `ToolSpec`s, 20 safe / 16 sensitive. All 18 names REPORT.md lists as required are present. |
| 3 | Search → hold/validate → book → confirm for flights/hotels/restaurants/cars/trains/purchases; cancel | **Partially Verified** | Flight path is complete and tested. Hotel/car/train/purchase book paths exist and pass stub tests, but: the Duffel Stays request shapes do not match Duffel's documented flow (D7); `search_products` raises `search_not_wired` (by design, undisclosed in the flow claim); cancel is provider-backed only for flight/restaurant/train (D5). |
| 4 | Idempotent bookings: replay returns stored booking, never a second charge | **Partially Verified** | True on the happy path (flight replay = 1 provider POST, asserted in test). **False on the failure path** (D1): any failed write poisons its key and later replays return `{}`. |
| 5 | Provider 5xx on a write → `unknown` state, "do NOT re-book", never auto-retried | **Partially Verified** | True **only for `book_flight`** (code + test). Payments, hotel, car, restaurant, train and purchase writes raise `ProviderError` with no unknown record at all (D4; verified empirically for payments + hotel). |
| 6 | PaymentOrder state machine, Stripe PaymentIntent/refund/Checkout Session, HMAC webhook verification | **Verified** (state machine + refund + checkout + HMAC) with one overstatement: `handle_webhook` returns `"recorded"` but persists nothing — no store write, no audit call (d7). Refund double-refund refusal verified. |
| 7 | Wallet = masked labels only, never a PAN | **Verified** | `list_wallet_methods` returns label/brand/expiry only; `mask_card` rejects non-4-digit last4 (full PAN raises). No PAN field exists in any record. |
| 8 | Live quota system untouched; plans FREE 300K / PRO 3M / MAX 9M / ULTRA 27M, bank 3×, hard block 350K, grace to 349,999 | **Partially Verified** | No quota code exists anywhere in the candidate (verified by absence — nothing to touch). Tests assert daily_tokens + bank 3×. **The 350K hard block and grace are asserted nowhere** in this candidate (no such constant/field exists); REPORT.md's "test asserts the values" overstates for those two values (d2). |
| 9 | No Stripe Price id invented; `plan_price_not_configured` until owner configures | **Verified** | `create_plan_checkout` refuses ULTRA (unconfigured) with exactly that code; PRO works only because the test fixture configures `price_test_pro`. |
| 10 | Succeeded PaymentOrder deliberately does NOT flip quota | **Verified** | No quota/entitlement code path exists; docstring + code agree. Correctly left as G-PROV-9. |
| 11 | Owner billing model: everyone FREE except explicitly-marked-paid; no auto-upgrades | **Partially Verified** | Nothing auto-upgrades (verified by absence). But "owner-marked-paid" has **no representation anywhere** — no field, no tool, no function models it; only the PaymentOrder half of the stated precondition exists (d14, folds into G-PROV-9). |
| 12 | Marketplace listing/offer state machines; dual-write so seller reads are same-user; public shape hides identity/contact | **Partially Verified** | State-machine transitions tested (offer → sold; decline → active; no self-offers; bad condition refused; public shape has no `user_id`). **But** `buy_listing` completes a sale with no accepted offer at all (D2), and accepting an offer creates no PaymentOrder despite the docstring/UI-contract claim (D3). Dual-write re-keying itself is correct (see §3). |
| 13 | eBay Browse read-only; writes explicitly refused | **Verified** | `create_listing`/`place_order`/`place_bid` raise `ebay_write_unavailable`. Search path tested. |
| 14 | Ticketmaster Discovery search/details + official checkout-link handoff, no fake purchase | **Verified** | Search/details tested; `has_listed_price: False` + empty `price_ranges` when absent; no buy method exists. |
| 15 | §36 enforced in the store; cross-user reads fail as not-found | **Verified** | Store is per-user files (0600, atomic replace) or per-user in-memory dicts; `get`/`list` are namespaced by `user_id`; tests assert cross-user read → `NotFoundError` and empty list. One design note: `make_offer`/`buy_listing`/`get_listing(owner_id=…)` deliberately open another user's file service-side with that user's id — by design, and the records contain no contact/PII fields, so exposure is limited to the listing description (minor note, not a defect). |
| 16 | Clients refuse unresolved `{{vault:…}}` fail-closed | **Partially Verified** | True at client construction (`ProviderClient.__init__`, tested for Duffel + Stripe) and for Amadeus `client_secret`. **Not true on the payment path**: `create_payment_order` silently converts an unresolved surrogate `payment_method_id` to `None` and proceeds (D9). The vault-reuse story is also inaccurate (D10). |
| 17 | DenyByDefaultGate + SentinelGateAdapter | **Partially Verified** | DenyByDefaultGate: reads allowed, money denied without approval, unknown tools denied — verified. **But the gate's tool-name sets drift from the registry** (D6): several real tools are denied as "unknown" and several sensitive tools never call the gate at all. SentinelGateAdapter: verification against the real W23 candidate Sentinel is **real, not asserted** (see §4). |
| 18 | Integer-minor-unit Money; floats rejected | **Verified** (boundary) with a hole: `Money.from_dict` coerces floats via `int()` (`12.5 → 12`), bypassing the rejection (d5); `Money.major` misrenders zero-decimal currencies (`450.0 JPY`, d5). |
| 19 | Amadeus Self-Service decommissioned 2026-07-17 (three agreeing sources) | **Verified** | Spot-checked by web search 2026-11-11: 7 agreeing sources, incl. Amadeus's own portal notice quoted verbatim ("…has been decommissioned on July 17th…") and PhocusWire (9 Feb 2026). Stronger than claimed. |
| 20 | "No self-serve rail booking API exists" → honest `rail_unavailable` | **Verified** | Spot-checked: Trainline Partner API exists but is partner-approval + commercial-agreement only ("Partner approval and integration required"; no self-serve key); aggregators (Distribusion, Rail Europe) are likewise B2B-partner gated. The negative claim holds in the self-serve sense. |
| 21 | Duffel flights/stays/cars endpoint shapes | **Partially Verified** | Flights (`/air/offer_requests`, `/air/orders`, cancel action, `Duffel-Version: v2`) match Duffel docs. **Stays and cars do not** (D7): Duffel's own Stays guide shows a 4-step flow (search by lat/lng+radius or accommodation IDs → `search_result_id` → fetch rates → quote → booking with `quote_id`); the candidate posts `{location, check_in/out, guests, rooms}` to `/stays/search` and `{stay_offer_id}` to `/stays/bookings`. Cars: Duffel Cars launched 2026-04-28 (real), but is Beta/pay-at-pickup and "only accommodation flows book in the sandbox; cars… won't" — the candidate's `/cars/search` + `/cars/bookings` shapes are unverified guesses pinned only by its own stub. REPORT.md's own "Partially Verified (single-source)" label is honest for cars but too generous for Stays, whose shapes contradict the vendor's published guide. |
| 22 | OpenTable RID → availability → book; 1–20 diners; card-required refused | **Partially Verified** | Party-size rule and `card_required` refusal are implemented and tested. But OpenTable has **no self-serve API key** — every API family needs a partner application, use-case review and signed agreement (3–4 weeks; verified by web search 2026-11-11, 4 agreeing sources) — and the candidate's paths (`/restaurants/lookup`, `/restaurants/{rid}/availability`, `/restaurants/{rid}/reservations`) do not match the documented ones (`POST /v2/booking/{rid}/reservations`, `/inhouse/v1/booking/{rid}/reservations`). The client shapes are invented from the Muse-side CLI contract, not the vendor docs. G-PROV-3 (consent only) understates the gate — see §6. |
| 23 | Shopify UCP cart → checkout → complete-once; Stripe test-mode sandbox; Ticketmaster 5,000/day | **Partially Verified** | UCP flow shape and Stripe client shapes are plausible and stub-tested; live proof is pending by the candidate's own gaps. No independent contradiction found for Shopify/Stripe/Ticketmaster surface claims; endpoint-level verification was not possible without live keys, so these stay in the candidate's own "Inferred" class. |
| 24 | All files freshly written; no candidate tree copied; foundation untouched; Hermes-side only; Selena frontend-only respected | **Verified** (with caveats) | All candidate files' mtimes cluster in one window (2026-11-11 00:38–00:40 UTC = 02:38–02:40 EET, matching REPORT.md); no foreign paths, no copied-tree artifacts, no `/opt/`, `selena.ddnsking`, subprocess or network calls outside `UrllibTransport` in the code (grep). `selena/` contains only `UI-CONTRACT.md` (spec, no Selena code). Mtime scan of `~/workspace` (maxdepth 4) for the build window found only agent runtime log files outside the group dir. Caveat: the live foundation trees (`/opt/selena-web` etc.) do not exist on this VM, so "foundation untouched" is established by code inspection + workspace mtimes, not by diffing live trees. One exception to "self-contained": the Sentinel test imports the W23 candidate tree by absolute path (d4). |
| 25 | No plaintext credentials | **Verified** | `py_compile` clean; grep for `sk_live` / long keys / `password=` / Bearer tokens across `hermes/`, `tests/`, `selena/`, REPORT.md, PROVIDERS.md found only test placeholders (`sk_test_key`, `duffel_test_key`, `{{vault:…}}` in a redact test, `Bearer <key>` in docs). |
| 26 | No live writes/deploys/restarts | **Verified** (as far as observable) | No deploy/restart code exists; tests use stubs only; the Sentinel audit sink is in-memory (verified `sentinel/audit.py`); no file is written outside the candidate's own store `base_dir` (tests use in-memory stores). |

## 3. The two test-driven fixes — actually in the code?

1. **Marketplace dual-write owner-id re-keying — CONFIRMED.** `marketplace.py::make_offer`
   puts the seller's copy with `store.put(seller_id, "offers_received", …)`; `store.put`
   stamps `user_id=seller_id` because the offer dict carries no `user_id` key of its own.
   `decide_offer` re-keys both copies explicitly (`{**offer, "user_id": user_id}` /
   `{**offer, "user_id": buyer_id}`). The end-to-end test passes.
2. **Sentinel expectation correction — CONFIRMED, with one wording error.** The test now
   asserts both read and money deny against the real W23 `Sentinel()` with no quota
   backend, and that is exactly what the real code does (`gate.py::_decide` step 4 →
   `QuotaChecker._deny_reader` raises → deny). **But** REPORT.md's parenthetical says
   "Arabic hard-block sentence" — the actual deny reason is the fail-closed
   *cannot-verify-balance* sentence (`PLAN_UNKNOWN_MESSAGE`: "تعذّر التحقق من رصيدك…"),
   not the free hard-block sentence ("الباقة المجانية لحد اليوم خلص…"). The test only
   asserts a non-empty reason, so it passes; the report wording is wrong (d3).

## 4. SentinelGateAdapter — is the verification real?

Yes. `tests/test_interface.py::test_sentinel_gate_adapter_wraps_real_sentinel_shape`
inserts the real W23 candidate path
(`~/workspace/muse-replication-program-20261110/parallel/sentinel-surfaces/candidate/hermes`)
and imports the **real** `sentinel.gate.Sentinel` + `ActionProposal` (not a fake).
I read that `Sentinel.guard()` myself: decision order is identity → workspace → deny-list
→ injection → **quota (fail-closed, step 4)** → risk → policy → grants → taint → ask/allow.
With a default-constructed `Sentinel()`, `QuotaChecker` has no usage reader, so every
proposal denies at step 4 before any allow path is reachable; `GateResult.decision` is
the real `Decision.DENY` enum, and the adapter's `getattr(result.decision, "value", …)`
unwraps it faithfully. This ran and passed in my fresh-copy re-run — genuine
conformance evidence, against the **candidate** Sentinel, not the live one (as REPORT.md
itself states). Two caveats: (a) the adapter's **default** proposal path (no
`proposal_factory` — a hand-built `SimpleNamespace` with `screened=None`) is never
tested; (b) the test depends on an absolute path to another candidate tree, so the
suite is not self-contained and breaks if that tree moves (d4).

## 5. Defects

### Material

- **D1 — Failed writes poison their idempotency key; replays silently return `{}`.**
  `store.claim_idempotency()` claims the key *before* `fn()` runs; on any exception the
  entry stays with `result=None`, and a later replay returns `dict(None or {})` = `{}` —
  no error, no retry, no booking, no order. Reproduced on the fresh copy: flight order
  POST 400 → first call raises `ProviderError`; replay with the same key returns `{}` and
  the provider sees no second POST. Same for payments: Stripe 5xx → no `PaymentOrder`
  stored at all, replay returns `{}`. Affects **every** `_idempotent` caller
  (book flight/hotel/car/restaurant/train, purchase, create payment, refund). The
  "never charge/book twice" guarantee holds only on the happy path; on the failure path
  the user can never retry with the same key and gets a silent empty success. Fix:
  only claim the key after success, or store the exception and re-raise it on replay.
- **D2 — `buy_listing` completes a sale with no accepted offer (and no status check).**
  Reproduced: create listing, call `buy_listing` as another user with **zero offers ever
  made** → payment succeeds, `listing_status == "sold"`. `buy_listing` never checks that
  an offer exists, was accepted, or that the listing is `active`/`offer_pending`
  (a withdrawn or already-sold listing can be "bought"). The offer state machine is
  enforced at offer time but not at sale time. Fix: require an accepted offer (by id)
  and an open listing status before creating the PaymentOrder.
- **D3 — Accepting an offer creates no PaymentOrder, contradicting the docstring, REPORT.md and UI contract.**
  `marketplace.py`'s module docstring ("Accepting an offer creates a PaymentOrder hold
  (via PaymentService)") and `selena/UI-CONTRACT.md` ("Accepting shows 'Payment pending'
  until the PaymentOrder succeeds, then 'Sold'") both describe a hold that the code never
  creates: `decide_offer(accept=True)` only flips the offer status to `accepted`. The
  sale then depends on the buyer separately calling `buy_listing` — which, per D2, is
  not even linked to the accepted offer. Fix: create the PaymentOrder hold on accept
  (or correct the docstring/contract to the real two-call flow and link `buy_listing` to
  the accepted offer).
- **D4 — Unknown-outcome handling exists only for `book_flight`.**
  Only `book_flight` catches `ProviderError(unknown_outcome=True)` and records an
  `unknown` row with "do NOT re-book". `book_hotel`, `book_car`, `book_restaurant`,
  `book_train`, `purchase_product` and `create_payment_order` all let the 5xx propagate
  with **no record at all** — verified empirically: Stripe 5xx on payment creation →
  `ProviderError` raised, `list_payment_orders == []`; Duffel 5xx on stay booking →
  raised, `list_bookings == []`. For payments this is the worst case: the money outcome
  is unknown and there is no `PaymentOrder` row to reconcile against. Fix: apply the
  flight pattern (unknown row + "check before retrying") to every money write.
- **D5 — `cancel_booking` is provider-backed only for flight/restaurant/train.**
  Hotel, car and purchase cancellations flip the local row to `cancelled` with **zero**
  provider calls (verified empirically: 0 new transport calls for a hotel cancel and a
  car cancel). Selena would show "cancelled" while the provider booking stays live
  (and chargeable). Fix: add provider cancel calls for hotel/car/purchase, or refuse
  cancellation for kinds with no provider cancel path.
- **D6 — Gate tool-name sets drift from the registry; several sensitive tools bypass the gate entirely.**
  `gate_adapter.READ_TOOLS`/`MONEY_TOOLS` name tools that do not exist (`hold_offer`,
  `confirm_payment`) and omit real ones. Verified empirically via `DenyByDefaultGate`:
  `hold_flight_offer`, `refresh_payment_order`, `list_my_listings`, `withdraw_listing`,
  `remove_wallet_method` all return "Unknown tool … — denied fail-closed." Conversely,
  `hold_flight_offer`, `withdraw_listing`, `add_wallet_method`, `remove_wallet_method`
  and `refresh_payment_order` never call the gate at all — `withdraw_listing` and
  `add_wallet_method` are registry-`sensitive` yet execute with no approval check.
  The gate therefore cannot serve as the single enforcement point the module docstrings
  claim. Fix: derive the gate's tool sets from the registry (single source of truth)
  and route every sensitive tool through `guard()`.
- **D7 — Duffel Stays client does not match Duffel's documented Stays flow; car flow unverified.**
  Duffel's own Stays guide (duffel.com/docs/guides/getting-started-with-stays) specifies
  search by lat/lng+radius or accommodation IDs → `search_result_id` → fetch-all-rates →
  create quote → create booking with `quote_id`. The candidate posts
  `{location, check_in_date, check_out_date, guests, rooms}` to `/stays/search` and
  `{stay_offer_id}` to `/stays/bookings` — shapes Duffel does not document. Stays also
  needs a separate access request ("Request access to Duffel Stays"), and Duffel Cars is
  Beta/pay-at-pickup with sandbox car booking unavailable ("only accommodation flows book
  in the sandbox"). Consequence: `book_hotel` via Duffel will not work against the real
  API as written, and G-PROV-1 ("Duffel test key unblocks flight/hotel/car live proof")
  understates the hotel/car blockers. Fix: rework the Stays client to the documented
  4-step flow and split G-PROV-1 into flight / Stays-access / cars-sandbox sub-gaps.
- **D8 — Stripe live path bypasses the transport and mislabels failures.**
  `stripe_payments._form_post` detects `StubTransport` by class-name string and, for any
  other transport, issues a raw `urllib` call itself — bypassing the `Transport`
  abstraction, `require_ok`, and any recording/redaction. It then raises
  `ProviderError(…, unknown_outcome=True)` for **every** exception, including 4xx
  validation failures whose outcome is definitively "not charged". Related: `payments`
  `_idempotent` is used for create/refund but `create_plan_checkout` has **no**
  idempotency at all — a retry mints duplicate Checkout Sessions and duplicate
  `PaymentOrder` rows. Fix: route all Stripe calls through the transport; set
  `unknown_outcome` only for 5xx/network on writes; add idempotency to plan checkout.
- **D9 — Unresolved vault surrogate for `payment_method_id` is silently dropped, not refused.**
  `create_payment_order` converts a `{{vault:…}}` payment-method id to `None` and
  proceeds. Verified empirically: the Stripe call carried no `payment_method` field and
  the (stub) order still came back `succeeded`. This is fail-open where `base.py`
  fails closed on unresolved surrogates. Fix: raise `ValidationError` on an unresolved
  surrogate instead of silently dropping it.
- **D10 — "Re-uses the Sentinel candidate vault" is not true.**
  `vault_adapter.SENTINEL_VAULT_AVAILABLE` is probed via `find_spec("sentinel.vault")`
  but never read anywhere in the package (grep: only its definition), and `sentinel.vault`
  is never imported or called. No code in this candidate resolves surrogates: resolution
  happens only inside the real Sentinel's `_allow`, not in the standalone
  `DenyByDefaultGate` path (which returns the caller's args as `resolved_args` verbatim).
  Fix: either wire the real vault import or correct REPORT.md/vault_adapter.py to say
  the vault is a same-shape local stand-in only, with resolution owned by the Sentinel
  adapter path.

### Minor

- **d1** — REPORT.md per-file test counts wrong: test_payments is 10 (not 9),
  test_interface is 8 (not 9). Total 38 is correct.
- **d2** — 350K hard block + grace asserted nowhere (see claim 8).
- **d3** — Sentinel deny reason is the fail-closed "cannot verify" sentence, not the
  "Arabic hard-block sentence" REPORT.md claims (see §3.2).
- **d4** — Sentinel test imports another candidate tree by absolute path; suite is not
  self-contained (see §4).
- **d5** — `Money.from_dict` coerces floats (`12.5 → 12`, verified) bypassing the float
  rejection; `Money.major` misrenders zero-decimal currencies (`Money(450,"JPY").major ==
  "450.0 JPY"`).
- **d6** — `store.claim_idempotency` docstring says "returns True on first use and False
  on replay" — it returns `None` / stored-result dict. Also, reusing the same key for a
  *different* kind silently overwrites the prior claim (no cross-kind namespacing).
- **d7** — `handle_webhook` returns `"recorded"` for recognised events but persists
  nothing (no store write, no audit call); "apply the event" overstates what happens.
- **d8** — `search_flights` does `raw.get("data", {}).get("offers")` and crashes with
  `AttributeError` if the provider returns `data` as a list; `require_ok` marks GET 5xx
  as `unknown_outcome=True` (outcome of a read is never unknown).
- **d9** — `TicketmasterClient._url` does not URL-encode query params (a keyword with a
  space breaks the request); `AmadeusClient.get_access_token` sends `client_secret` as
  a JSON body where Amadeus's token endpoint expects form-encoded fields.
- **d10** — OpenTable client paths are invented from the Muse-side CLI contract, not
  OpenTable docs (real: `POST /v2/booking/{rid}/reservations`, `/inhouse/v1/…`);
  also the Booking API needs partner approval, so G-PROV-3 understates the gate (see §6).
- **d11** — `decide_offer` takes a `buyer_id` parameter and then ignores it (overwrites
  from the offer) — misleading signature.
- **d12** — `StripeClient._form_post` detects the stub by class-name string comparison —
  brittle; use the transport interface instead (see D8).
- **d13** — `cancel_booking` accepts `idempotency_key` but never uses it (no wrapper, no
  provider header); double-cancel safety rests only on the status check.
- **d14** — Owner-marked-paid has no representation (see claim 11).
- **d15** — Risk story for holds is inconsistent: registry marks `hold_flight_offer`
  `safe`, while the gate's `MONEY_TOOLS` lists `hold_offer` as sensitive (different name,
  different risk). Decide one.

## 6. Gaps G-PROV-1…10 — real and complete?

All ten gaps are real. The list is **not complete** as an account of what is owed:

- **G-PROV-1 understated.** "Duffel test key" does not unblock hotel/car live proof:
  Stays needs a separate access request and the client must be reworked to the documented
  4-step flow (D7); sandbox car booking is unavailable per Duffel's own docs.
- **G-PROV-3 understated.** OpenTable needs a **partner application + signed agreement**
  (3–4 weeks) before any API call, not just per-user consent via G3a. The consent gap
  is real but secondary; the partner gate comes first. (Verified by web search, §2 claim 22.)
- **Missing entirely:** the code defects D1–D6, D8–D10 are not provider gaps and appear
  nowhere in the gap list. A reader of REPORT.md + PROVIDERS.md would conclude the only
  blockers to live use are credentials/agreements; in fact the idempotency, sale-state,
  unknown-outcome, cancel, and gate-drift defects must be fixed first, since they change
  what the live behaviour would be, not just whether it is reachable.
- **G-PROV-9 should be extended** to include modelling owner-marked-paid (d14): the
  entitlement step needs a paid-flag source, which does not exist yet in any module.
- Nothing in the gap list is fake or overstated otherwise: G-PROV-2/4/5/6/7/8/10 are all
  genuine blockers, correctly scoped. No claimed behaviour was found that is covered by
  no gap and no defect — the uncovered items are exactly D1–D10/d1–d15 above.

## 7. Conditions for PASS (all must be closed or explicitly re-scoped)

- **C1 (D1):** Fix idempotency claim-on-failure — a failed write must not poison its key,
  and a replay after failure must re-raise or re-execute, never silently return `{}`.
  Re-prove with the 400-then-retry and 500-then-retry cases for flight + payment.
- **C2 (D2 + D3):** Enforce the marketplace sale state machine — `buy_listing` requires
  an accepted offer + open listing; accepting an offer creates the PaymentOrder hold the
  docstring/contract promise (or correct the docstring/contract and link the two calls).
- **C3 (D4):** Apply the `unknown`-outcome pattern to every money write (payments,
  hotel, car, restaurant, train, purchase), with a stored row for reconciliation.
- **C4 (D5):** Make `cancel_booking` provider-backed for hotel/car/purchase, or refuse
  cancellation for those kinds until the provider cancel path exists.
- **C5 (D6):** Reconcile gate tool sets with the registry (single source of truth) and
  route every sensitive tool through `guard()`.
- **C6 (D7 + G-PROV-1/G-PROV-3):** Rework the Duffel Stays client to the documented
  search→rates→quote→booking flow; correct the OpenTable client paths to the documented
  Booking API; split G-PROV-1 (Stays access, cars sandbox) and rewrite G-PROV-3 to lead
  with the OpenTable partner agreement.
- **C7 (D8 + D9 + D10):** Route all Stripe calls through the transport with correct
  `unknown_outcome` semantics; add idempotency to `create_plan_checkout`; refuse (don't
  drop) unresolved vault surrogates on the payment path; correct the vault-reuse claim
  in REPORT.md/`vault_adapter.py`.

Minor items d1–d15 should be fixed opportunistically with C1–C7 (d1–d3 are one-line
report corrections; d5–d7 are small code fixes); none of them alone blocks a pass.

## 8. What is genuinely good here (for the record)

- The §36 store design (per-user files, 0600, atomic replace, no cross-user enumeration,
  not-found on cross-user reads) is sound and tested; the dual-write fix is correct.
- The flight booking flow is the strongest part: search → hold → gated book → confirm,
  idempotent replay proven at exactly 1 provider POST, cancel idempotent, 5xx → unknown.
- Money discipline (integer minor units, float rejection at the boundary), wallet
  masking, plan-price refusal, and webhook HMAC verification are all correctly
  implemented and tested.
- The Sentinel adapter check is genuinely done against the real candidate Sentinel,
  and the report is candid that live proof is missing everywhere. The claim
  classification is honest at the top level; the failures are in specific sub-claims,
  not in the overall posture.
- No live writes, no deploys, no restarts, no foundation changes, Hermes-side only,
  no plaintext credentials — all verified as far as observable on this VM.
