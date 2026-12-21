# G3b — Commerce — DELTA-2 REVIEW (fix round 2 re-verification)

**Reviewer:** independent delta-2 reviewer (did not build this, did not run
either fix round). **Date:** 2026-11-11 ~02:53–03:10 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g3b-commerce/` —
REVIEW-DELTA.md (first delta review — the authority on R1–R5 + C3-train),
REPORT.md (incl. appended fix-round-2 section), PROVIDERS.md, REVIEW.md,
`selena/UI-CONTRACT.md`, all of `hermes/tools/commerce/` (incl.
`providers/`), all of `tests/`. Read-only except this REVIEW-DELTA2.md.
All re-runs and probes ran on a fresh copy in
`~/workspace/.tmp-g3b-delta2` (never against the group dir itself);
`/tmp` was still 100% full (512M tmpfs, 4.6M avail) so no `/tmp` copy
was attempted.

**Final verdict: clean PASS** — all five remaining conditions R1–R5 and
the C3-train pin are genuinely implemented, genuinely tested, and
re-proven by my own independent probes. The suite is 90/90 on a fresh
copy with the per-file counts exactly as claimed, self-containment
re-verified, no prior Verified claim regressed, and my probes found no
new defect. G3b is the sixth group to reach clean PASS.

## 1. Test re-run (fresh copy, workspace scratch — /tmp full)

```
rm -rf ~/workspace/.tmp-g3b-delta2 && cp -r <group> ~/workspace/.tmp-g3b-delta2
cd ~/workspace/.tmp-g3b-delta2 && python3 -m pytest tests/ -q
-> 90 passed in 0.41s   (REPORT.md claimed "90 passed in 0.47s" — count confirmed, timing differs trivially)
python3 -m py_compile (all .py) -> COMPILE-OK
```

Per-file counts actually observed: `test_booking.py` 12,
`test_fix_round.py` **42**, `test_fix_round2.py` **10** (new),
`test_interface.py` 8, `test_marketplace_tickets.py` 8,
`test_payments.py` 10 = **90**, 0 skipped with the W23 Sentinel tree
present — exactly as REPORT.md claims.

Self-containment re-verified independently: with `HOME` pointed at an
empty dir so the W23 tree is absent (and `PYTHONPATH` pointed at the
user site-packages, since pytest itself lives there — same as the
delta review), the suite is **88 passed, 2 skipped** (the two
real-Sentinel tests skip) — exactly as claimed.

`test_fix_round2.py` (275 lines) was read in full: the 10 tests are
R1×3, R2×1, R3×2, R4×1, R5×2, train×1, and they genuinely pin the
defects — failure-path replays, state-machine refusals, provider-call
counting, retry-key freshness, fail-closed owner checks — not just
happy paths.

## 2. Per-item verdicts

| # | Condition | Verdict | Evidence |
|---|---|---|---|
| R1 (N-D1) | Flight cancel is Duffel's two-step flow; flag corrected in place; G-PROV-1a updated | **Verified** | Duffel's own guide re-checked by me independently (search, duffel.com/docs/guides/cancelling-an-order, crawled 3h ago): "The order cancellation process happens in 2 steps" — create an unconfirmed quote, then confirm it; "you can only confirm the most recent Order Cancellation quote otherwise you will receive an `order_cancellation_stale` error"; confirmed quote carries `confirmed_at` and the refund applies. `DuffelClient` has `create_order_cancellation` (`POST /air/order_cancellations`, body `{"data": {"order_id": …}}`) + `confirm_order_cancellation` (`POST /air/order_cancellations/{id}/actions/confirm`); `cancel_order` orchestrates both and raises `ProviderError` if the quote has no id (code read + probe Q1b). My probe Q1 reproduced the flow with the stub and counted exactly 2 POSTs, create then confirm, refund 90.80 USD, and no `/air/orders/ord_1/actions/cancel` anywhere. Booking-level: the confirmed quote's refund preview is recorded on the row (`cancellation_id` = `ore_1`, `cancellation_refund_amount/currency/to` = `90.80`/`USD`/`original_form_of_payment` — test + code read). A 5xx on EITHER step leaves the booking `unknown`: create-step pinned by the new round-2 test, confirm-step pinned by the updated C4 test in `test_fix_round.py` (fails the confirm route) and reproduced by my probe Q1c. The single action is gone from all live code: the only remaining `/air/orders/{id}/actions/cancel` strings are in docstrings/tests describing its removal (duffel.py:24 historical note, Stays cancel is a different, documented endpoint). REPORT.md flag corrected IN PLACE: the "Gaps — updated" bullet in the fix-round-1 section now attributes the flow to Duffel's own guide, says the old wording "was wrong and is replaced by this correction", and drops the "kept as the reviewer verified it" stance. The old wording survives only inside that correction paragraph as a quotation of what was wrong — that is the correction itself, not a surviving defect, and matches the accepted G2-timestamp-fix pattern (one explicit non-append edit). G-PROV-1a records the two-step flow and the live-proof requirement. |
| R2 (n1) | Decline branch gated | **Verified** | `marketplace.py::decide_offer` (line ~218): `_require_gate` now sits BEFORE the accept/decline split, with a comment stating both branches route through `guard()`. My probe Q2: a decline through a gate with zero approvals raises `ApprovalRequired`, offer stays `open`, listing stays `offer_pending`; the same decline with an approval goes through. REPORT.md's "every sensitive tool routes through `guard()`" is true again. Existing decline call sites updated: `test_fix_round.py` (d11, C2) and `test_marketplace_tickets.py` now pass `_approval_id="appr_1"`. |
| R3 (n2) | Accept fails closed on unknown/failed hold; retry uses a fresh key | **Verified** | Code read (`marketplace.py` ~240–270): hold status is checked before any flip; `unknown`, `failed`, `cancelled` raise `ProviderError` (`unknown_outcome=True` only for `unknown`); the offer stays `open`, listing stays `offer_pending`; a failed accept bumps `hold_attempt` and the retry key becomes `marketplace-hold-{offer_id}-retry{n}`. My probe Q3 reproduced it end to end: accept with a Stripe 5xx hold raises unknown-outcome, offer `open` with `hold_attempt == 1`, listing `offer_pending`; after provider recovery the SAME offer re-decides and accepts. Transport-level proof beyond the suite: the Stripe Idempotency-Keys actually seen were `marketplace-hold-off_…` then `marketplace-hold-off_…-retry1` — the unknown hold's burned key is genuinely not replayed. The failed-hold test pins `unknown_outcome is False` and `last_hold_status == "failed"`. Pending / requires-action / succeeded holds accept as before (prior tests still pass, 42/42 in `test_fix_round.py`). Buy on the still-open offer refuses cleanly (suite test Q-analogue: `ValidationError` matching "accepted"); the listing is never stuck. |
| R4 (n3) | Cancelling an unknown booking is refused up front | **Verified** | Code read (`booking_tools.py::cancel_booking` ~199–235): after the already-cancelled no-op and the idempotency-key presence check, an `unknown`-status row raises `CommerceError` (`cancel_unknown_outcome`) BEFORE any gate call, provider call, or idempotency claim; the row stays `unknown`. My probe Q4: a hotel booking left `unknown` by a 5xx, then cancelled, raises `cancel_unknown_outcome`, the row stays `unknown`, and the provider transport records exactly zero calls. (The key-presence check preceding the refusal is a validation, not an idempotency claim — the "before any … idempotency step" condition holds.) |
| R5 (n4) | Owner identity enforced in code for `mark_user_paid`; gap recorded | **Verified** | Code read (`payments.py` ~96, ~356–390): `PaymentService` takes `owner_user_id` at construction (default `None`); `mark_user_paid` requires `caller_user_id` equal to it, raises `owner_only` for a non-owner or missing caller, raises `owner_identity_not_configured` when no owner is wired (fail-closed before any other check), the free-text `marked_by` parameter is gone (calling with it raises `TypeError` — suite test), and the recorded `marked_by` is the proven caller id. My probe Q5 confirmed all four: non-owner `owner_only`, missing caller `owner_only`, unconfigured service `owner_identity_not_configured` even for the would-be owner id, owner caller succeeds with `marked_by == "user_owner"` and nothing recorded for the failed attempts. The `test_d14` test in `test_fix_round.py` now passes the proven owner caller (`caller_user_id=OWNER_ID`, `marked_by == OWNER_ID`). The gap record is honest and complete: G-PROV-9 (PROVIDERS.md) and the `PaymentService` docstring both state the live source of `owner_user_id` still needs a real owner-identity provider — it must come from the authenticated owner session (e.g. a Sentinel-resolved owner id), never from agent input or a config string the agent can supply — and that until that wiring exists, marking refuses. Nothing in the candidate invents an owner-identity source; the test fixture's `OWNER_ID = "user_owner"` is labelled a deployment-wired constant in conftest. Residual note (not a defect): whoever constructs the service supplies the id — that is construction-time wiring, and the gap record names exactly what must replace it at integration. |
| C3-train | Train 5xx → `unknown` row test-pinned | **Verified** | `FailingRailProvider` (`providers/rail.py`, exported from `providers/__init__.py`): searches/cancels like the stub, but `book` raises a rail 5xx `ProviderError` with `unknown_outcome=True` (code read + my probe Q6 confirmed the raise directly, message contains the 500 status). The new test pins it: `book_train` against the failing rail returns an `unknown` row with "do NOT re-book" and exactly one train row, status `unknown`. Nothing about the train gap itself changed — still no live rail provider (G-PROV-7), honestly stated. |

## 3. Independent probes (reviewer-written, not from the suite)

Run from `~/workspace/.tmp-g3b-delta2/probe_delta2.py` against the
fresh copy (fixtures rebuilt independently of `test_fix_round2.py`):

- **Q1 (R1):** `DuffelClient.cancel_order("ord_1")` → exactly 2 POSTs,
  create (`{"data": {"order_id": "ord_1"}}`) then confirm
  (`/air/order_cancellations/ore_1/actions/confirm`), refund 90.80
  USD, no old single-cancel URL. PASS.
- **Q1b (R1):** quote carrying no id → `ProviderError` raised, nothing
  confirmed. PASS.
- **Q1c (R1):** 5xx on the CONFIRM step → booking `unknown`, never
  "cancelled". PASS (the step the round-2 tests pin only on create).
- **Q2 (R2):** decline without approval → `ApprovalRequired`, offer
  `open`, listing `offer_pending`. PASS.
- **Q3 (R3):** accept with a Stripe 5xx hold → unknown-outcome raise,
  offer `open`, `hold_attempt == 1`, listing `offer_pending`; after
  recovery the same offer accepts; Stripe saw keys
  `marketplace-hold-…` then `marketplace-hold-…-retry1`. PASS.
- **Q4 (R4):** cancel of an `unknown` hotel booking →
  `cancel_unknown_outcome`, row stays `unknown`, 0 provider calls.
  PASS.
- **Q5 (R5):** non-owner and missing caller → `owner_only`, nothing
  recorded; unconfigured service → `owner_identity_not_configured`;
  owner caller succeeds, `marked_by` is the owner id. PASS.
- **Q6 (C3-train):** `FailingRailProvider.book` raises a rail 5xx with
  `unknown_outcome=True`; `book_train` records an `unknown` row with
  "do NOT re-book". PASS.

## 4. No-regression check (C1–C5 except fixed branches, C6, C7, minors d1–d15)

All 80 prior tests still pass (per-file: `test_booking.py` 12,
`test_fix_round.py` 42, `test_interface.py` 8,
`test_marketplace_tickets.py` 8, `test_payments.py` 10), plus the 10
new tests = 90. Existing tests were updated only where the behaviour
change required it: the C4 cancel tests now count one create + one
confirm and fail the confirm step for the 5xx case
(`test_fix_round.py` ~340–380, read); decline call sites now pass
the approval id (`test_fix_round.py` d11/C2, `test_marketplace_tickets.py`
~52); `test_d14` passes the proven owner caller. No other prior
Verified claim regressed — the full 42-test `test_fix_round.py`
passes unchanged in count, and the code diff surface is confined to
the R1–R5 + train paths (duffel cancel, `decide_offer` gate/hold
check, `cancel_booking` unknown refusal, `PaymentService` owner
check, `FailingRailProvider`).

## 5. Docs / scope / hygiene

- **REPORT.md:** fix-round-2 section appended; the single in-place
  edit is the flight-cancel flag correction in the fix-round-1
  "Gaps — updated" bullet (see R1 above) — acceptable, same pattern
  as the G2 timestamp fix, and the old defective wording is quoted
  only to say it was wrong and replaced. Everything above that
  section is intact. G-PROV-1a and G-PROV-9 updated in PROVIDERS.md;
  the fix-round-2 summary is appended there too.
- **Untouched:** REVIEW.md (mtime 2026-11-11 00:44),
  REVIEW-DELTA.md (00:50), `selena/UI-CONTRACT.md` (00:48) all
  predate the round-2 writes (00:52); grep finds no R1–R5 / fix-round-2
  mentions in REVIEW.md or UI-CONTRACT.md.
- **Hygiene verified:** group dir contains no `__pycache__`,
  `.pytest_cache`, or `*.pyc` (0 found); 0 hardlinked files; no
  plaintext credentials (only test placeholders `sk_test_key` /
  `duffel_test_key` / `<redacted>` and the redaction regex in
  `vault_adapter.py`); no live writes (all tests stub-only, no
  deploy/restart code); no files outside the group dir touched by
  the fix round as far as observable (my own scratch copy lives at
  `~/workspace/.tmp-g3b-delta2`, with `probe_delta2.py` in it);
  no claim in this review depends on a failed command (the one
  failed command — pytest under a bare fake `HOME` — was re-run
  successfully with `PYTHONPATH` set and is reported in §1).

## 6. New defects found by this delta-2 review

None. The six probes above all pass, and the code reads for each
changed path agree with the tests. Two observations, neither a
defect:

- The old single-cancel URL still appears in prose (duffel.py:24
  historical note, REPORT/PROVIDERS/REVIEW-DELTA as history) — but
  in no live code path; the only executable occurrences are test
  assertions that it does NOT appear in the call log.
- `cancel_booking`'s unknown-row refusal sits after the
  already-cancelled no-op and the idempotency-key presence check;
  neither is an idempotency claim or a provider/gate call, so the
  "before any gate/provider/idempotency step" condition holds.

## 7. Claim classification for the fix-round-2 claims

- **Verified:** R1 (two-step flow, refund preview, 5xx-on-either-step
  → unknown, flag corrected in place, G-PROV-1a), R2 (decline gated,
  "every sensitive tool routes through `guard()`" true again), R3
  (unknown/failed hold fails closed, offer stays open/re-decideable,
  fresh retry key — confirmed at the Stripe transport level), R4
  (unknown cancel refused, zero provider calls), R5 (owner check in
  code, fail-closed unconfigured service, `marked_by` is the proven
  caller id), C3-train pin (`FailingRailProvider` genuinely raises a
  rail 5xx, unknown row recorded), suite 90/90 with the stated
  per-file counts, self-containment 88 passed / 2 skipped with W23
  absent, REPORT append-only except the accepted in-place flag
  correction, PROVIDERS.md G-PROV-1a + G-PROV-9 updates, REVIEW.md /
  REVIEW-DELTA.md / `selena/UI-CONTRACT.md` untouched, C1–C7 and
  minors d1–d15 unregressed (80/80 prior tests still pass).
- **Partially Verified:** none. Every fix-round-2 claim was
  independently reproduced.
- **Inferred:** none new. (The pre-existing Inferred items — OpenTable
  availability/slot-lock/Directory exact paths, Duffel Stays search
  radius unit — are recorded honestly and untouched by this round.)
- **Unknown / NOT claimed:** any live-provider behaviour. No live
  booking, payment, listing or ticket purchase has been made or
  proven. No live proof is claimed anywhere in this candidate. The
  G-PROV-9 owner-identity source remains a named live-wiring gap:
  until a real owner-identity provider resolves `owner_user_id`
  from the authenticated owner session, owner-marking refuses
  fail-closed — which is the correct behaviour for a candidate.
