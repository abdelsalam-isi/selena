# G3b — Commerce — DELTA REVIEW (fix round re-verification)

**Reviewer:** independent delta reviewer (did not build this, did not run the
fix round). **Date:** 2026-11-11 ~05:00 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g3b-commerce/` —
REPORT.md (incl. appended fix-round section), PROVIDERS.md, REVIEW.md
(original: defects D1–D10 + minors d1–d15, conditions C1–C7),
`selena/UI-CONTRACT.md`, all of `hermes/tools/commerce/` (incl.
`providers/`), all of `tests/`. Read-only: nothing in the group dir was
modified except this REVIEW-DELTA.md. All re-runs and probes ran on a
fresh copy in `~/workspace/.tmp-g3b-delta` (never against the group dir
itself); `/tmp` was 100% full (512M tmpfs, 3.5M avail) so no `/tmp` copy
was attempted.

**Final verdict: CONDITIONAL PASS** — every fix-round condition C1–C7 is
substantially implemented, genuinely tested, and re-proven by my own
independent probes. The suite is 80/80 on a fresh copy with the
per-file counts exactly as claimed. But my probes found four new defects
the fix round introduced or left (n1–n4 below), and my web check shows
the flight-cancel path contradicts Duffel's own guide — the REPORT flag
about it is present but understated (N-D1). None of these is
live-dangerous today (nothing is deployed), and none overturns C1–C7,
which is why this is conditional, not fail. Conditions R1–R5 must close
before this candidate is used as the basis for live wiring.

## 1. Test re-run (fresh copy, workspace scratch — /tmp full)

```
rm -rf ~/workspace/.tmp-g3b-delta && cp -r <group> ~/workspace/.tmp-g3b-delta
cd ~/workspace/.tmp-g3b-delta && python3 -m pytest tests/ -q
-> 80 passed in 0.59s   (REPORT.md claimed "80 passed in 0.28s" — count confirmed, timing differs trivially)
python3 -m py_compile (all .py) -> COMPILE-OK
```

Per-file counts actually observed: `test_booking.py` 12,
`test_fix_round.py` **42** (new), `test_interface.py` 8,
`test_marketplace_tickets.py` 8, `test_payments.py` 10 = **80**,
0 skipped with the W23 Sentinel tree present — exactly as REPORT.md
claims. `test_fix_round.py` (659 lines) was read in full: the 42 tests
genuinely pin the conditions (failure-path replays, state-machine
refusals, unknown rows, provider-call counting, gate/registry equality,
documented API shapes, Stripe transport + surrogate refusal), not just
happy paths. The two real-Sentinel tests RAN on this VM (0 skipped).

Self-containment (d4) re-verified independently: with `HOME` pointed at
an empty dir so the W23 tree is absent, both Sentinel tests SKIP and the
suite is **78 passed, 2 skipped** — the suite no longer fails without
the W23 tree. (First attempt with bare `HOME=` failed only because
pytest itself lives in the real user's site-packages; re-ran with
`PYTHONPATH` pointed at it — the skip behaviour itself is genuine.)

## 2. Per-condition verdicts

| # | Condition | Verdict | Evidence |
|---|---|---|---|
| C1 (D1) | Failed writes don't poison idempotency keys | **Verified** | `store.claim_idempotency` is a pure lookup; `store_idempotency_result` claims only after success; keys namespaced `kind:key`; stale `result=None` treated as unused (store.py, read). Reproduced the original defect myself (probe P1): flight 400 → raise, same-key replay re-raises with a 2nd provider POST (never `{}`), same key succeeds after provider recovery. Same for payments (test `test_c1_failed_payment…`, code-identical path). Refund/buy state checks inside the idempotent fn — replay of a completed refund = 1 Stripe POST (test + code). |
| C2 (D2+D3) | Marketplace sale state machine + hold on accept | **Verified** | Reproduced the original probe myself (P2): buy with zero offers ever made is refused (`NotFoundError`), listing stays `active`. `buy_listing` requires accepted offer by id, this buyer, this listing, open listing, amount == offer (code + tests for declined / wrong-amount / wrong-buyer / own-listing / sold). `decide_offer(accept=True)` creates the PaymentOrder hold first (key `marketplace-hold-{offer_id}`), flips only then, fails closed without payments (code + test). Buy reuses the hold: my probe P5 shows exactly 1 PaymentOrder and 1 Stripe intent POST across accept + buy, listing `sold`. `buyer_id` optional + validated (d11, code + test). One caveat: accept on an *unknown* hold (see n2). |
| C3 (D4) | Unknown-outcome handling on every money write | **Verified** (with one unpinned path) | `_book_with_unknown` wraps hotel, car, restaurant, train, purchase, flight; `_unknown_order` wraps payment create, refund, plan checkout. Reproduced for payments myself (P3): Stripe 5xx → `unknown` row with "do NOT re-pay", 1 row stored, refresh can't resolve it. Tests pin hotel/car/restaurant/purchase/payment/refund/plan-checkout 5xx rows. `PaymentOrder` has status `unknown`; `refund_unknown` blocks silent refresh flips (code + test). Train 5xx is code-wrapped but **no test pins it** (the rail stub cannot produce a 5xx) — code-true, test-unproven; see §5. |
| C4 (D5) | Cancel provider-backed or refused | **Verified** (with one new hole, n3) | Counted provider calls myself (P4): hotel cancel → exactly `POST /stays/bookings/staybk_1/actions/cancel`; purchase cancel → exactly `POST /checkout/cancel`; car cancel refused `cancel_not_supported`, 0 new provider calls, row stays `confirmed`. Cancel honours its key (1 provider call on double-cancel, test) and 5xx on cancel → row `unknown`, never "cancelled" (test). Hole: cancelling an `unknown`-outcome booking flips it to "cancelled" with 0 provider calls (n3). |
| C5 (D6) | Gate/registry reconciled | **Verified, except the decline branch (n1)** | `registry.TOOL_RISK` is the single source of truth; `gate_adapter` derives `READ_TOOLS`/`MONEY_TOOLS` from it; `build_registry` asserts handlers == TOOL_RISK. 39 tools, 22 safe / 17 sensitive; dead names `hold_offer`/`confirm_payment` gone (grep: only in REPORT/test assertions about their absence); gate-call names `decide_offer` / `create_plan_checkout` fixed (grep). Gate fires: my probe P6a — `withdraw_listing` without approval → `ApprovalRequired`; `add`/`remove_wallet_method` and `refresh_payment_order` gated (code + tests). The original 36 names are all still present (39 = 36 + `remove_wallet_method` + `fetch_stay_rates` + `create_stay_quote`; all 38 original tests still pass against the same names). Holds SAFE (d15). **But:** `decide_offer(accept=False)` executes with no gate call at all (n1). |
| C6 (D7) | Stays + OpenTable reworked to documented shapes | **Verified for Stays; OpenTable classification honest; flight-cancel flag understated (N-D1)** | Duffel Stays 4-step flow confirmed against Duffel's own guide (duffel.com/docs/guides/getting-started-with-stays, fetched 2026-11-11): search (lat/lng+radius or accommodation id, `search_result_id`) → `fetch_all_rates` (`rate.id`) → quotes (`quote.id`, minutes) → bookings with `quote_id` — the candidate matches step for step, in order (test_c6 asserts call order + bodies; my read of duffel.py agrees). Old `{location,…}` / `{stay_offer_id}` shapes are gone. OpenTable: create-reservation path `POST /v2/booking/{rid}/reservations`, 5-min slot lock, `X-Request-Id`, OAuth 2.0, partner-gated access all confirmed by independent web sources (ainora.lt audit of docs.opentable.com 2026-09-05; anchorterminal; vorplabs). The fix-round implementer's Verified-vs-Inferred split is honest: availability / slot-lock / Directory exact paths are labelled Inferred and my search could not confirm their exact strings either — the classification holds. `book_restaurant` locks, books with the token, releases on failure (code). G-PROV-1 split 1a/1b/1c, G-PROV-3 rewritten partner-first (PROVIDERS.md). Car shapes remain explicitly unverified guesses; sandbox car booking expected to fail per Duffel docs — stated in duffel.py + PROVIDERS.md. Flight cancel: see N-D1. |
| C7 (D8/D9/D10) | Stripe transport, surrogates, vault claim | **Verified** | Stripe `_form_post` routes every call through the injected transport with `form_body` — no raw urllib, no class-name stub detection (grep + code read; my probe P8's Stripe call count confirms the transport is what runs). `unknown_outcome` only from `require_ok` on 5xx/network writes; 4xx → `unknown_outcome=False`, no row (test). `create_plan_checkout` idempotent, key required (test: 1 Checkout Session for 2 calls). Unresolved `{{vault:…}}` payment-method id refused with `ValidationError`, 0 Stripe calls, 0 rows (probe P8). Dead `SENTINEL_VAULT_AVAILABLE` probe removed — `hasattr` false, no `find_spec` in vault_adapter.py (test + grep); module honestly documents itself as a local stand-in; real resolution is new gap G-PROV-11 (PROVIDERS.md + vault_adapter.py). |
| Minors d1–d15 | | **Verified, all** | d1 counts corrected (10/8, total right — re-run agrees). d2: 350K/349,999 are FREE-plan fields, asserted in tests, documented display-only. d3: Sentinel deny wording corrected to the fail-closed "cannot verify balance" sentence (test comment + REPORT). d4: skip-guarded, re-verified with W23 absent (§1). d5: `Money.from_dict` rejects floats/strings, `Money(450,"JPY").major == "450 JPY"` (code + test). d7: webhook events recorded in-memory `webhook_events` (code + test). d8: list-shaped flight data handled, `require_ok(is_write)` semantics (code + test). d9: Ticketmaster URL-encoding + Amadeus form-encoded token (code + test). d11: `buyer_id` validated (test). d13: cancel idempotency key honoured (test). d14: `mark_user_paid` / `owner_marked_paid` / `paid_plan_eligible` modelled (code + test; enforcement caveat n4). d15: hold SAFE (registry + gate derivation). d6: kind namespacing + docstring (code + test). d12: no stub class-name detection (grep). |

## 3. Independent probes (reviewer-written, not from the suite)

Run from `~/workspace/.tmp-g3b-delta/probe_delta.py` against the fresh
copy (fixtures rebuilt independently of `test_fix_round.py`):

- **P1 (C1):** flight POST 400 → raise; same-key replay re-raises,
  provider POSTs = 2 (not `{}`); key succeeds after recovery. PASS.
- **P2 (C2):** buy with zero offers → refused, listing stays `active`. PASS.
- **P3 (C3):** Stripe 5xx payment create → `unknown` row, "do NOT re-pay". PASS.
- **P4 (C4):** hotel cancel → 1 call to `/stays/bookings/staybk_1/actions/cancel`;
  purchase cancel → 1 call to `/checkout/cancel`; car cancel refused
  with 0 new calls, row stays `confirmed`. PASS.
- **P5 (C2/D3):** accept + buy → exactly 1 PaymentOrder, 1 Stripe
  intent POST, listing `sold`. PASS.
- **P6 (C5):** `withdraw_listing` without approval → `ApprovalRequired`.
  PASS — but `decide_offer(accept=False)` executed with NO approval
  (n1). FAIL (new defect).
- **P7 (C2):** accept when the hold 5xx's → offer flipped to `accepted`
  with hold status `unknown` (n2).
- **P8 (C7/D9):** unresolved surrogate payment-method → `ValidationError`,
  0 Stripe calls, 0 orders. PASS.
- **P9 (C4):** cancel of an `unknown`-outcome booking → `cancelled`
  with 0 provider calls (n3).
- **P10 (d14):** `mark_user_paid` accepts any `marked_by` string and
  records the mark with no owner check (n4).

## 4. New defects found by this delta review

### N-D1 — Flight cancel uses a single cancel action; Duffel's own guide says cancellation is two-step (material, live-wiring blocker)
`providers/duffel.py::cancel_order` posts
`POST /air/orders/{id}/actions/cancel`. Duffel's own guide "Cancelling
an Order" (duffel.com/docs/guides/cancelling-an-order, fetched
2026-11-11) states the process "happens in 2 steps": create an
unconfirmed cancellation quote via `POST /air/order_cancellations`,
then confirm via `POST /air/order_cancellations/{id}/actions/confirm`
— and the skill summary agrees ("Cancellation is two steps: create a
pending cancellation… then confirm it"). A targeted search for an
`/air/orders/{id}/actions/cancel` endpoint in Duffel's API reference
found no such endpoint (the reference's flights-endpoint list names
offer requests, offers, orders, order changes — no order-cancel
action), while the Stays cancel action (`/stays/bookings/{id}/actions/cancel`)
*is* documented. The candidate's flight-cancel path is therefore
probably wrong and will likely fail live; at minimum it is
unsubstantiated. REPORT.md's flag is **present but understated**: it
attributes the two-step flow to "a Duffel skill summary" when Duffel's
own guide says it, and it says the single action is "kept as the
reviewer verified it" — that verification no longer stands against the
vendor's own guide. (PROVIDERS.md G-PROV-1a does not mention the
cancel question at all.) Fix: rework flight cancel to the documented
two-step flow (create cancellation → confirm, showing the refund
preview), or prove the single action against Duffel's API reference;
either way correct the REPORT/PROVIDERS wording to cite Duffel's own
guide. This was already a flagged open item, which is why it is a
remaining condition rather than a FAIL — but the flag's wording must
not survive as written.

### n1 — `decide_offer(accept=False)` bypasses the gate (minor; C5 claim overstates)
`marketplace.py::decide_offer` returns on the decline branch *before*
`_require_gate` is called (the gate call sits after the `if not
accept:` block). A decline is a state change on a registry-`sensitive`
tool (offer → declined, listing `offer_pending` → `active`), yet it
executes with no approval at all — my probe P6b declined an offer
through a gate with zero approvals. REPORT.md's "Every sensitive tool
routes through `guard()`" is therefore false for this branch. Money
risk is nil (declining moves no money), so this is minor, but the
claim and the code must agree: either gate the decline too, or
re-scope `decide_offer`'s sensitivity (e.g. split accept/decline risk)
and correct REPORT.md.

### n2 — Accepting an offer on an unknown hold flips it to `accepted`, and the listing can then get stuck (minor)
`decide_offer(accept=True)` calls `create_payment_order`; on a Stripe
5xx that returns an `unknown` order *instead of raising* (by C3
design), and `decide_offer` proceeds to flip the offer to `accepted`
with that unknown hold (probe P7). If the hold later turns out failed,
`buy_listing` raises and the listing is stuck: the offer is `accepted`
(not `open`, so it can never be re-decided or declined) while the
listing stays `offer_pending` with no path back to `active` and no
expiry. Money-safe (no sale, no double charge — `buy_listing` correctly
refuses), but a dead listing. Fix: fail closed on an unknown hold
(keep the offer `open`) or add a re-decision/expiry path for
accepted-but-unpayable offers; add a test pinning the 5xx-accept case.

### n3 — Cancelling an `unknown`-outcome booking flips it to `cancelled` with zero provider calls (minor)
`booking_tools.py::cancel_booking` skips the provider call entirely
when the row has no `provider_booking_id` — which is exactly the case
for an `unknown` row (the 5xx left no provider id). My probe P9:
cancel of an unknown stay booking returned `cancelled` with 0 provider
calls. The booking's existence at the provider is *unknown* — it may
well exist and stay live/chargeable — yet Selena now shows
"cancelled". This cuts against C4's own rule ("a provider 5xx on the
cancel leaves the row `unknown`, never 'cancelled'"). Fix: refuse
cancellation of `unknown`-status rows (or leave them `unknown` with a
"check first" note) until the outcome is reconciled.

### n4 — `mark_user_paid` enforces no owner identity (minor, note)
`payments.py::mark_user_paid` records whatever `marked_by` string the
caller passes (probe P10: `marked_by="anyone_at_all"` was accepted) and
performs no owner check; the "OWNER-ONLY by deployment wiring" is a
docstring, not a check. The method is not a registry tool, so the
agent cannot call it through the tool surface — the exposure is to
whoever holds the service object. Acceptable if wiring truly is
owner-console-only, but the gap should be named: either enforce the
owner check in code or record in PROVIDERS.md that owner-marking is
enforced only by deployment wiring (G-PROV-9).

## 5. Other observations (not defects)

- **C3 train path unpinned by tests.** `book_train` is wrapped in
  `_book_with_unknown` (code-true), but no test produces a rail 5xx —
  the stub rail cannot fail that way — so "train 5xx → unknown row" is
  asserted in REPORT.md without a test. Add a failing-rail test double
  or soften the claim to "wrapped, unpinned".
- **Stays search radius unit.** The candidate passes `radius_km` as the
  `radius` field in the location search; whether Duffel expects km
  there (vs metres) was not pinned against the API reference in this
  review — confirm at live wiring along with the other Stays details.
- **`search_products` deliberately absent from the registry** (it always
  raises `search_not_wired`); the code documents this and the gate sets
  derive from the registry, so this is consistent, not drift.
- **REPORT.md append-only: confirmed as far as observable.** The
  original report section (38 tests, 9/9 per-file counts, original gap
  list G-PROV-1…10, original claim classification) is intact above the
  fix-round section, which is appended, not rewritten. I have no
  pre-fix copy to diff byte-for-byte, but every quotation of the
  original in REVIEW.md still matches the text in place.
- **PROVIDERS.md gaps G-PROV-1a/1b/1c–11: complete and honest**, with
  two wording gaps: G-PROV-1a does not mention the flight-cancel
  two-step question (only REPORT.md does, understated — N-D1), and
  G-PROV-9's owner-marking enforcement-by-wiring point (n4) is not
  named there.
- **Hygiene verified:** group dir contains no `__pycache__`,
  `.pytest_cache`, `*.pyc`, or hardlinked files (0 files with links
  > 1); no live writes (all tests stub-only; no deploy/restart code);
  no plaintext credentials (grep finds only test placeholders
  `sk_test_key` / `duffel_test_key` / `{{vault:…}}` in a redact test /
  `Bearer <key>` in docs); no files outside the group dir were touched
  by the fix round as far as observable; no claim in this review
  depends on a failed command (the one failed command — pytest under a
  bare fake `HOME` — was re-run successfully with `PYTHONPATH` set and
  is reported above).

## 6. What is genuinely good here (for the record)

- The fix round is real work, not wording: the idempotency rework
  (pure-lookup claim + kind namespacing + stale-entry handling), the
  marketplace hold/reuse design (exactly 1 PaymentOrder across
  accept + buy, re-proven by my own probe), the unknown-row pattern
  applied uniformly, the provider-backed cancels with call counting,
  and the registry-derived gate are all correctly implemented and
  honestly tested.
- The OpenTable Verified/Inferred split is exactly the right way to
  handle partially documented paths, and my independent web check
  sustains it; the Duffel Stays rework matches Duffel's own guide
  step for step.
- The d4 self-containment fix works both ways (runs with W23, skips
  without it), and the group dir is clean of re-run artifacts — the
  original review's `__pycache__` residue is gone.

## 7. Remaining conditions for PASS (all must close or be explicitly re-scoped)

- **R1 (N-D1):** Rework flight cancel to Duffel's documented two-step
  flow (`POST /air/order_cancellations` → confirm), or prove the
  single cancel action against Duffel's API reference. Correct the
  REPORT.md/PROVIDERS.md wording to cite Duffel's own guide, not a
  skill summary, and record the cancel question in G-PROV-1a.
- **R2 (n1):** Gate the `decide_offer` decline branch, or re-scope its
  risk and correct the "every sensitive tool routes through `guard()`"
  claim.
- **R3 (n3):** Refuse (or keep `unknown`) cancellation of
  `unknown`-status bookings; a booking whose existence is unknown must
  never be shown as `cancelled` with zero provider calls.
- **R4 (n2):** Fail closed when accepting an offer whose hold is
  `unknown` (keep the offer `open`), or add a re-decision/expiry path;
  add a test pinning the 5xx-accept case.
- **R5 (n4 + C3-train):** Name the owner-marking enforcement (code
  check or wiring-only, in G-PROV-9) and pin the train-5xx unknown row
  with a failing-rail test double (or soften the claim).

## 8. Claim classification for the fix-round claims

- **Verified:** C1, C2, C3 (except train, test-unproven), C4 (except n3),
  C5 (except decline branch), C6-Stays, C6-OpenTable classification,
  C7, minors d1–d15 as implemented, suite 80/80 with the stated
  per-file counts, REPORT append-only, PROVIDERS gaps 1a/1b/1c–11.
- **Partially Verified:** C6 flight-cancel flag (present, understated,
  and the "kept as verified" stance is contradicted by Duffel's own
  guide — N-D1); C3-train 5xx handling (code-wrapped, no test).
- **Inferred:** OpenTable availability / slot-lock / Directory exact
  paths (correctly labelled Inferred by the implementer; my web check
  could not confirm the exact strings either); Duffel Stays search
  radius unit.
- **Unknown / NOT claimed:** any live-provider behaviour. No live
  booking, payment, listing or ticket purchase has been made or proven.
  No live proof is claimed anywhere in this candidate.
