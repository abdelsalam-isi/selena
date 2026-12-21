# G5a — Health + budgets (Functions 21, 22) — IMPLEMENTER REPORT

**Group:** G5a, Selena bot functions program. **Date:** 2026-11-11 ~02:40–03:00 EET.
**Status:** CANDIDATE ONLY — built, tested against stubs, NOT live. No live writes,
no deploys, no restarts, no service stops. Nothing here was installed anywhere live.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5a-health-budgets/`
**Reviewer verdict:** NOT claimed by this implementer — an independent reviewer verifies after this report.

## What was built

All Hermes-side (Selena is frontend/interface ONLY — no backend logic in the web tree).
Stdlib-only Python, no new dependencies.

### Function 21 — health/fitness (was MISSING, nothing existed to build on)

| File | What it does |
|---|---|
| `candidate/hermes/tools/health/store.py` | Per-user SQLite: pairings, daily_metrics (upsert-per-day), sessions, clinical_records, visit_summaries. Every query `WHERE user_id=?`; empty user id fails closed. |
| `candidate/hermes/tools/health/pairing.py` | Per-user phone/watch pairing: `start_pairing` (pending + on-phone instructions, no invented URL), `confirm_pairing` (partial grants kept; denied types = UNKNOWN, not zero), `revoke_pairing` (stops sync; synced records remain until an explicit delete), one active provider per user (replacement is explicit, never a silent merge). |
| `candidate/hermes/tools/health/providers.py` | One provider interface, two providers (HealthKit iOS / Health Connect Android). Aggregates only for trends; raw samples never summed by our code; unknown metric names raise (field names are discovered, not assumed); incomplete coverage carries a warning. Transports: injected `StubTransport` (tests) + `HealthCliTransport` (REFERENCE adapter shelling to the Muse-side `health-cli`; not the Selena live path — Selena's phone app uploads aggregates to Hermes). |
| `candidate/hermes/tools/health/trends.py` | 7-day (default) summaries: coverage `days_with_data/days_in_window`, missing days listed as UNKNOWN, baseline first-half vs recent-half trend, multi-source days reported not summed, BP/resting-HR flags as clinician-conversation flags (not diagnoses). |
| `candidate/hermes/tools/health/visit_review.py` | Clinician-visit review: records verbatim with source/dates/units/reference range; provenance labels (record / user report / interpretation); gaps (condition without monitoring test, stale test > 1 yr, meds without condition) as QUESTIONS; urgent symptoms (chest pain, fainting, severe breathlessness, coughing blood) put a "seek timely care first" banner before any history; never suggests starting/stopping/changing a medicine; a missing test is never called normal. |
| `candidate/hermes/tools/health/service.py` | Tool surface the front agent calls; `sync_metrics`/`sync_sessions` refuse without an active pairing. |
| `candidate/hermes/sentinel/vault.py` | De-linked copy of the W23 vault stand-in (plain `cp -r`, no `--link`). |

### Function 22 — budgets / spending / debts (was MISSING, nothing existed to build on)

| File | What it does |
|---|---|
| `candidate/hermes/tools/finance/plaid_connector.py` | Plaid client: `link_token` create → Plaid Link → `public_token` exchange → long-lived `access_token` (vault credential, never returned/logged). Sandbox / development / production base URLs; sandbox-only public-token helper; read-only (cannot move money/pay/trade). Amounts kept in Plaid sign convention (positive = outflow, negative = inflow). `HttpTransport` (urllib) + `StubTransport`. |
| `candidate/hermes/tools/finance/csv_import.py` | No-link fallback: tolerant CSV parsing (date/description/amount or debit/credit columns), unparseable rows reported never guessed, dedup key `(date, amount, name, account)`. |
| `candidate/hermes/tools/finance/budget_engine.py` | Monthly (`YYYY-MM`) reports: per-category spend vs budget, per-currency totals (never merged across currencies), pending shown separately and NOT counted, own-account transfers auto-detected (opposite amounts across own accounts within 3 days) and excluded from income and spending; per-due-date cash check (a bill due on the 3rd cannot wait for payday); recurring bills only count when `is_active` AND confirmed by a recent transaction. |
| `candidate/hermes/tools/finance/debts.py` | Avalanche vs snowball payoff simulation (same debts, same extra/month): months, total interest, payoff order. Arithmetic only; no advice to borrow/refinance/move money; infeasible plans reported, not adjusted. |
| `candidate/hermes/tools/finance/store.py` | Per-user SQLite: plaid_items (access token = vault NAME only), accounts (masked numbers only), transactions, budgets, debts, sync cursors. §36-scoped, fail closed. |
| `candidate/hermes/tools/finance/service.py` | Tool surface; `link_item_sandbox` is sandbox-only (production MUST go through Plaid Link); token resolution happens via an injected `resolve_access_token` callable (the Sentinel gate), so agent code never holds a real token. |
| `candidate/selena/CONTRACTS.md` | Hermes endpoints + Selena chat intents for both functions, with the error contract (400/403 fail-closed/502 partial-coverage). |

`candidate/README.md` documents the design and the research it rests on.

## Research by meaning (before designing)

- **Health:** no server-side Apple Health API — HealthKit is read on-device and Health Connect is read on-device; backend is source of truth, one row per (user, date, metric, source), upsert per day; never sum raw samples (use platform aggregation APIs which dedupe iPhone+Watch overlap); one active provider per user; missing days UNKNOWN not zero. Sources: Medium/Aravind Nair 2026 step-sync write-up; Kanopy Labs wearable-integration guide; Agnotic HealthKit→FHIR guide; OpenWearables HealthKit-to-backend guide.
- **Finance:** Plaid is the aggregator (12,000+ institutions): server `link_token` → Link → `public_token` → server-side exchange for `access_token`; sandbox free with fake institutions (`user_good`/`pass_good`); production needs a contract; Plaid is read-only. Sources: Plaid quickstart docs via itexus/apidog/bitrupt/Nexla guides, 2026.
- **Skills/connectors read (Muse-side, not Selena — cited as design input only):** `fitness-tracking`, `health-review`, `financial-planning` skills; `apple_healthkit`, `google_health_connect`, `plaid` connector docs.

## Tests run (evidence, not a PASS claim)

Command: `python3 -m pytest tests/ -q` from the group dir.
**Result: 36 passed in 0.40s** (Python 3.12.3, pytest 9.2.0). All tests run against
`StubTransport` / temp-file SQLite; no network, no phone, no Plaid credentials, no live services.
`tests/test_g5a.py` (400 lines) covers: §36 per-user isolation + empty-user fail-closed
(both engines); pairing lifecycle incl. partial grants, revoke-keeps-records, one-provider
replacement, sync-without-pairing refusal; missing-days-unknown (2/7 coverage), multi-source
day never summed (8000 not 16000), per-day upsert overwrite, high-BP flag, incomplete-coverage
warning, unknown-metric rejection, CLI transport against a fake `health-cli` binary + missing
binary fail-closed; visit-review provenance/gap/urgent/no-medication-advice rules; Plaid
link-token flow, sandbox link storing vault NAME not token, config-required, sandbox-helper
rejected in production, mask-only accounts, transaction sign convention; month report
(transfer + pending exclusion, over-budget math), cash-check due-date failure, recurring
only-active-and-confirmed, CSV import + re-import dedup, avalanche cheaper than snowball
with correct first-payoff order. All source files parse (`ast.parse` clean, 16/16).

## Verification performed by this implementer

- De-link: vault copy inode 5423142 vs foundation inode 5191725 — **different inodes**,
  md5 identical (`e9b99161f3cd7f14a3aa6d175f05c673`). Foundation tree untouched (no writes outside the group dir).
- Quota check: `grep` for quota across candidate/tests returns only the explicit note in
  CONTRACTS.md — the token-quota counter (300,000 / 300,000) is never read or confused with money budgeting.
- All file writes verified by byte counts / re-read (no EPERM failures observed); `__pycache__` / `.pytest_cache` removed after the run.

## Claim classification

| Claim | Class | Basis |
|---|---|---|
| Both engines built as candidates with the files above | Verified | Files present in the group dir; `pytest` 36/36 |
| Health sync design (on-device read, aggregates, one provider) | Verified | Connector docs + 4 agreeing web sources |
| Plaid link-token flow + read-only + sandbox shape | Verified | Plaid connector doc + 4 agreeing web sources |
| Live proof of either function against a real phone / real bank | Unknown | No live pairing, no Plaid credentials, no live deploy — see named gaps |
| That the endpoints work on live Selena :3100 | Unknown | Candidate-only; no live install, no live-browser proof |

---

## Named gaps (what unblocks live proof — do NOT fake these)

1. **G5a-1 Health pairing / ingest transport (owner + app work):** no Selena phone app upload path exists yet. A real phone (iOS or Android) must complete the permission sheet and the app must upload aggregates to Hermes. Until then, sync is stub-only.
2. **G5a-2 Plaid credentials + production decision (owner decision + credential):** no Plaid `client_id`/`secret` in the Sentinel vault; no decision on sandbox vs production (production needs a Plaid Dashboard contract and metered billing). Sandbox proof needs only the vault entries + `link_item_sandbox`.
3. **G5a-3 Clinical data source (owner decision):** visit-review works on user-supplied / portal-export records stored via `add_record`; no HealthEx/Function Health-style provider connector exists in Selena, so live lab feeds need a provider decision.
4. **G5a-4 Selena UI wiring (coordinator decision):** CONTRACTS.md defines the endpoints/intents; no Selena chat-page or UI was built in this group (frontend surface belongs to the Selena tree, out of this candidate's Hermes scope).
5. **G5a-5 Debt APR completeness (data gap):** debts without a reported APR are simulated at 0% and flagged; real payoff numbers need the APR from the lender/Plaid liabilities read.

---

## Fix round (2026-11-11, after independent review — CONDITIONAL PASS)

**Reviewer conditions addressed:** C1, C2, C3 + minors D4–D10, all from
`REVIEW.md`. No live writes, no deploys, no restarts, no service stops.
Work stayed inside this group dir; the foundation tree and the W23
vault original were not touched. No PASS is claimed here — an
independent delta reviewer re-checks these fixes.

### C1 / D1 — `sync_metrics` drops provider-named fields (FIXED)
`health/service.py` now looks each record up under the canonical name
first, then under the provider name from `FIELD_MAP`
(`providers.provider_field()` — e.g. `steps` → `steps_count`), and
stores the row under the canonical metric either way. New test
`test_sync_metrics_stores_provider_named_fields` uses a
provider-shaped payload (`steps_count: 7000/7500`) and asserts 2 rows
stored (the reviewer's probe stored 0 before the fix). The old
canonical-shaped test still passes — both spellings are accepted.

### C2 / D2 — Plaid access token discarded; vault never wired in (FIXED)
`finance/service.py` now imports the group's own de-linked vault copy
(`from sentinel.vault import Vault`; `sentinel/__init__.py` added —
`vault.py` itself untouched, see verification below) and owns a
`Vault` instance (injectable via `vault=`). Both link paths store the
exchanged token at link time via `_record_linked_item`:
`link_item_sandbox` (sandbox) and the new `link_exchange`
(production Plaid Link flow — previously the production exchange path
did not exist in code at all). `vault.store(user_id, vault_name,
access_token)` is called; the response returns only `vault_name` +
`vault_surrogate`, never the token. `_access_token` resolves via the
injected `resolve_access_token` callable first (deploy-time Sentinel
gate, unchanged precedence), else through the vault surrogate; if the
vault holds no token it fails closed instead of falling back to the
vault NAME as a token (that fallback is what masked the discard).
New tests: sandbox link store→resolve round-trip (incl. per-user
scoping — another user resolves `None` — and surrogate redaction),
production `link_exchange` round-trip, injected-resolver precedence,
and fail-closed sync for a legacy item with no vault entry.

**Vault-name rename found by this fix round:** the original design
named the vault entry `plaid:<item_id>`, but the vault stand-in's
surrogate grammar is `{{vault:NAME:xxxx}}` with NAME matching
`[A-Za-z0-9_.-]+` — a colon in the name produces a surrogate that
`Vault.resolve` AND `Vault.redact` cannot parse, so the token could
never round-trip and the surrogate would not even be redacted from
logs. The vault name is therefore `plaid_<item_id>` (underscore, same
uniqueness, fits the grammar). The vault copy itself was NOT changed
(its grammar is shared infrastructure); the rename is in G5a's own
code + docstrings + one existing test assertion. The fix-round test
guards the grammar with a regex assertion on the returned name.

### C3 / D3 — `recurring_bills` returned unconfirmed streams (FIXED)
`budget_engine.recurring_bills` now EXCLUDES active streams with no
matching recent transaction (they are not current bills), matching the
REPORT/CONTRACTS claim and the test name — no claim change needed.
Returned rows are always `confirmed_by_transaction: True`. New test
`test_recurring_excludes_unconfirmed_active` (active gym $30, zero
recent transactions → excluded; confirmed streaming $12 → kept).

### D4 — per-category budget PK omits currency (FIXED)
`budgets` table PK is now `(user_id, period, category, currency)` and
`month_report` keys budgets by `(category, currency)`: a USD and a EUR
budget for the same category coexist. Schema note: `CREATE TABLE IF
NOT EXISTS` means a pre-existing finance DB keeps the old schema —
candidate-only, no live DBs, so no migration was written. New test
`test_budget_per_currency_same_category` (USD 80 + EUR 40 both read
back; was EUR-only with USD limit `None`).

### D5 — replacement pairing kills the active pairing (FIXED)
New `pending_pairings` table in the health store. `start_pairing`
on an active pairing now STAGES the replacement there and leaves the
active row untouched (sync keeps working on the old provider);
`confirm_pairing` is the moment the replacement takes over, and it
clears the staged row. `pairing_status` reports `pending_replacement`;
`revoke_pairing` clears any staged replacement. New test
`test_replacement_pairing_keeps_active_until_confirmed` (status stays
active/healthkit + sync succeeds after start; healthconnect only
after confirm). The old `test_one_active_provider_replaced` still
passes (`replaces_active_provider is True`).

### D6 — visit-review docstring promises an un-implemented gap (FIXED)
Docstring corrected to list exactly the three implemented gaps
(condition without monitoring test, medication without a recorded
condition, key test > 1 year old). "Condition without its usual
medication" was NOT implemented on purpose: naming a usual medication
for a condition would be a clinical claim this code must not invent;
the docstring now says so.

### D7 — `paid_off_month` always None (FIXED)
`debts.simulate` records the month each debt hits zero (in both the
minimums loop and the extra-payment loop) and returns it in
`per_debt[]`; debts that never pay off keep `None`. New test asserts
avalanche pays Card A before Card B and snowball the reverse, with
`payoff_order` consistent with the months.

### D8 — vacuous `or True` assertion + unasserted gaps (FIXED)
The tautological `assert ... or True` and the `or`-guarded medication
assertion are gone; the test now asserts the exact sentence "No
medication change is suggested here" plus the two negative
start/stop-taking checks. New tests assert the meds-without-condition
gap and the condition-without-monitoring-test gap actually appear in
`gap_questions`.

### D9 — budgets in currencies with no spending dropped (FIXED)
`month_report` now unions budget currencies into the per-currency
view (was: posted-transaction currencies only). A EUR budget with zero
EUR spending appears with `spent: 0.0` and its limit. New test
`test_budget_currency_without_spending_still_reported`.

### D10 — (a) CONTRACTS.md endpoints have no implementation; (b) no delete operation
(a) **Choice recorded explicitly: spec-only, NOT implemented.** The
Hermes HTTP endpoint layer is out of scope for this fix round (it
needs a server/route design, not a patch); CONTRACTS.md now carries a
prominent SPEC-ONLY status block stating no endpoint exists in this
candidate, and the gap is named G5a-6 below. (b) **Delete now
implemented:** `delete_user_data(user_id, confirm=True)` on both
stores + services — explicit and approval-gated (`confirm` must be
`True`, else it fails closed and deletes nothing; revoke still never
deletes). Health deletes pairing/pending/metrics/sessions/clinical/
summaries; finance deletes items/accounts/transactions/budgets/debts/
cursors. The vault-held access token is NOT deleted by it — token
revocation lives with Sentinel, stated in the code. New tests cover
confirm-gating and per-user scoping for both engines.

### Gaps — corrections and additions (the 5 named gaps were real but NOT complete)
- **G5a-2 CORRECTED:** the gap is no longer "no Plaid credentials in
  the vault" alone — the vault store/resolve wiring itself did not
  exist. It exists now in the candidate (this fix round). Remaining
  gap: the actual Plaid `client_id`/`secret` vault entries + the
  production vs sandbox decision + live proof.
- **G5a-6 ADDED (blocker):** the Hermes HTTP endpoint layer for the
  CONTRACTS.md endpoints (`/v1/health/...`, `/v1/finance/...`) is
  unbuilt — endpoints are spec-only in this candidate. (D10a.)
- **D1 and D2 are added as (now-fixed) blockers:** both broke the live
  sync paths end to end and were missing from the original gaps.
- G5a-1, G5a-3, G5a-4, G5a-5 stand as written. G5a-4 (Selena UI wiring)
  is unchanged; G5a-6 is its Hermes-side counterpart. The D10b delete
  gap is closed by this round (no new gap number needed).

### Tests re-run (evidence, not a PASS claim)
Fresh copy in `/tmp/g5a-fresh` (whole group dir, caches removed):
`python3 -m pytest tests/ -q` → **51 passed in 0.36s** (Python 3.12.3,
pytest 9.2.0) — the original 36 + 15 new fix-round tests listed above.
`ast.parse` clean on all 17 Python files (16 original +
`sentinel/__init__.py`). All tests still run against `StubTransport` /
temp-file SQLite; no network, no phone, no Plaid credentials, no live
services.

### Verification performed by this fix-round implementer
- Vault de-link re-verified unchanged: group copy inode **5423142**,
  md5 **e9b99161f3cd7f14a3aa6d175f05c673**; W23 original inode
  **5191725**, same md5; both link count 1. `vault.py` was not edited
  (only `sentinel/__init__.py` was added). No file in the group dir
  has link count > 1.
- Quota check still holds: no code reads the token-quota counter
  (grep unchanged — only the explicit CONTRACTS.md/README.md notes).
- `__pycache__` / `.pytest_cache` removed from the group dir after the
  runs. Fresh-copy runs: first in `/tmp/g5a-fresh` (51 passed in
  0.36s); a second attempt in `/tmp/g5a-fresh2` failed with
  `sqlite3.OperationalError: database or disk is full` because /tmp
  (512M tmpfs) was 100% full — environmental, not code (no test or
  source file had changed since the green run). Re-run from a clean
  copy in `~/workspace/.tmp-g5a-verify` with `TMPDIR` redirected off
  /tmp: 51 passed again. Scratch dirs removed afterwards.

---

## Fix round 2 (2026-11-11, after independent delta review — CONDITIONAL PASS)

**Reviewer condition addressed:** C4 (ND1, the single new defect from
`REVIEW-DELTA.md`). C1–C3, D4–D10 and the gap corrections (G5a-2,
G5a-6, D1/D2 as now-fixed blockers) were all Verified by the delta
reviewer and were NOT touched. No live writes, no deploys, no restarts,
no service stops. Work stayed inside this group dir. No PASS is
claimed here — a narrow delta re-reviewer re-checks this fix.

### C4 / ND1 — `HealthStore.daily_metrics` silently ignored its `metric` filter (FIXED)
`health/store.py` appended `" AND metric=?"` AFTER `ORDER BY`, so
SQLite parsed it as part of the ORDER BY expression (`ORDER BY date,
metric AND metric=?` — valid SQL, no error) and the filter never
applied: `metric="steps"` returned steps AND heart-rate rows, and
`metric_dates("steps")` returned dates where only heart-rate exists.
The fix moves the filter before `ORDER BY` (parameterised
`WHERE ... AND metric=?`, then `ORDER BY date, metric`); a comment
in the code records why the placement matters. No other file changed
for this fix — the delta reviewer confirmed the in-candidate blast
radius was contained (`summarize_metric` re-filters; `metric_dates`
had no in-candidate callers), so the fix is the store method only.
New test `test_daily_metrics_metric_filter_multi_metric`: steps on
11-01 only, heart-rate on 11-01 + 11-02 — asserts
`daily_metrics(..., "steps")` returns ONLY the steps row,
`daily_metrics(..., "heart_rate_avg_bpm")` returns ONLY the two
heart-rate rows, the unfiltered query still returns all 3 rows, and
`metric_dates` matches per metric (steps → `["2026-11-01"]` only).
The new test was also run against a reverted (buggy) copy of the
store and FAILS there — it genuinely catches ND1, not just passes
on the fix.

### Doc note (trivial, from REVIEW-DELTA.md §5)
Transparency: the fix-round-1 `finance/store.py` `get_cursor`
indentation incident — an early no-op edit briefly mangled a line;
it was caught immediately by the test run and fixed before anything
was verified; the final file is clean (proper indentation,
`ast.parse` clean, suite green). It was not mentioned in the
fix-round-1 section above; recorded here so the record is complete.

### Tests re-run (evidence, not a PASS claim)
Fresh copy in `~/workspace/.tmp-g5a-fix2` (whole group dir, caches
removed, `TMPDIR` redirected off /tmp — /tmp was 100% full, 4.6M
free, during this round): `python3 -m pytest tests/ -q` →
**52 passed in 63.82s** (Python 3.12.3, pytest 9.2.0) — the previous
51 + 1 new multi-metric test. Test-function count by grep: 52,
matching the run. `ast.parse` clean on all Python files in
`candidate/` + `tests/`. All tests still run against `StubTransport` /
temp-file SQLite; no network, no phone, no Plaid credentials, no live
services. Scratch dirs removed afterwards; no `__pycache__` /
`.pytest_cache` left in the group dir.
