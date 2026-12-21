# G5a — Health + budgets (Functions 21, 22) — INDEPENDENT REVIEW

**Reviewer:** independent reviewer (did not build this). **Date:** 2026-11-11 ~02:40–02:50 EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5a-health-budgets/`
**Candidate under review:** `candidate/` + `tests/` as found; REPORT.md read in full first.
**Verdict: CONDITIONAL PASS** — the candidate is real, well-tested, and most claims hold,
but two material defects (D1, D2) break the live-sync paths end to end, and D3 is a
claim-vs-code mismatch. Conditions C1–C3 below must be fixed and re-reviewed before any
live proof is attempted. Nothing here was deployed, installed, or written live by either
side; the reviewer was read-only on the candidate (one self-created `__pycache__` from
probe imports was removed again afterwards).

## 1. Test re-run (fresh copy)

Command, from a fresh copy in `/tmp/g5a-fresh` (copy of the whole group dir, caches removed):

```
python3 -m pytest tests/ -q
36 passed in 0.59s
```

Python 3.12.3, pytest 9.2.0 — matches REPORT.md's "36 passed in 0.40s" (time differs,
count identical). `ast.parse` clean on all 16 Python files (15 candidate + 1 test), matching
the REPORT's 16/16 claim. All tests run against `StubTransport` / temp-file SQLite; no
network, no phone, no Plaid credentials, no live services — as claimed.

I read `tests/test_g5a.py` (400 lines) in full. Counted test functions: 36, matching the
run. Coverage matches REPORT.md's list in substance (see §3), with the test-quality
weaknesses noted in D8. Two test names overclaim what they assert (see D3, D8).

## 2. Per-claim verdicts

| # | Claim (REPORT.md) | Verdict | Evidence |
|---|---|---|---|
| 1 | Both engines built as candidates with the files listed | **Verified** | All 14 files present (7 health, 6 finance, vault.py, CONTRACTS.md, README.md); 36/36 tests pass from a fresh copy; ast 16/16. |
| 2 | Health store: per-user SQLite, every query `WHERE user_id=?`, empty user fails closed | **Verified** | Read `health/store.py` in full: all queries filter `user_id=?`; `require_user` raises on empty/non-string. Tests `test_empty_user_fails_closed_health`, `test_health_rows_are_per_user` pass. |
| 3 | Pairing: start pending + on-phone instructions, no invented URL | **Verified** | `pairing.py`: `PAIRING_INSTRUCTIONS` contain no URL (grep `http` = 0 matches); status `pending` until confirm. Test passes. |
| 4 | Pairing: partial grants kept; denied types = UNKNOWN, not zero | **Verified** | `confirm_pairing` keeps only granted categories; returns `denied_or_unknown_categories` + "Denied types are UNKNOWN, not zero" note; `pairing_status` reports `missing_categories_are: "unknown, not zero"`. Test `test_pairing_partial_grant_kept` passes. |
| 5 | Revoke stops sync; synced records remain until explicit delete | **Verified** | `revoke_pairing` only flips status to `revoked`; no delete path touches metrics; test `test_revoke_keeps_records` passes. (Incompleteness noted in D10: no delete operation exists at all.) |
| 6 | One active provider per user; replacement explicit, never silent merge | **Partially Verified** | `start_pairing` returns `replaces_active_provider: True` and overwrites the single row — replacement is explicit in the response. BUT see D5: merely *starting* a replacement already destroys the active pairing before any confirmation. |
| 7 | Sync refuses without an active pairing | **Verified** | `HealthService._provider` raises unless status == `active`; test `test_sync_requires_active_pairing` passes. |
| 8 | Aggregates only for trends; raw samples never summed by our code | **Verified** | `trends.summarize_metric` averages stored daily aggregates; multi-source day picks one source deterministically and reports `multi_source_days`; test asserts 8000 not 16000. `providers.samples()` exists but nothing in the candidate sums its output. |
| 9 | Unknown metric names raise; field names discovered, not assumed | **Partially Verified** | `HealthProvider.metrics` raises `HealthProviderError` on unknown canonical names; test passes. BUT D1: the canonical↔provider field mapping is applied to the *request* and never reversed on the *response*, so a real provider-shaped payload stores 0 rows (proven by probe, §5). |
| 10 | Incomplete coverage carries a warning; missing days UNKNOWN | **Verified** | `HealthProvider.metrics` adds `coverage_warning` when `coverage.complete` is false; `summarize_metric` reports `coverage: "2/7"` + `missing_days`; tests pass. |
| 11 | 7-day trend summaries with coverage; baseline first-half vs recent-half | **Verified** | `trends.weekly_summary` defaults to last 7 days; `summarize_metric` computes `change_pct` from first-half vs second-half averages when n ≥ 4, else a "too few days" note. Tests pass. |
| 12 | BP / resting-HR flags as clinician-conversation flags, not diagnoses | **Verified** | `FLAG_RULES` (systolic ≥ 180, resting HR ≥ 100) word flags as "re-check … then raise with a clinician"; no diagnosis language in code or tests. |
| 13 | Visit review: verbatim records with source/dates/units/reference range; provenance labels | **Verified** | `visit_review.build_visit_summary` renders `[record]` / `[user report]` / `[interpretation — question, not a conclusion]` lines with source, dates, units, reference range. Test asserts `[record]` and `[interpretation` present. |
| 14 | Visit-review gaps as questions (condition w/o monitoring test; stale test > 1 yr; meds w/o condition) | **Partially Verified** | `find_gaps` implements exactly these three; stale-test and (implicitly) provenance are asserted in the test. BUT the meds-without-condition gap and the condition-without-monitoring-test gap have no asserting test (see D8), and the module docstring promises a fourth gap (condition without its usual medication) that is *not* implemented (see D6). |
| 15 | Urgent symptoms → "seek timely care first" banner before any history | **Verified** | `check_urgent` (chest pain, fainting, severe breathlessness, coughing blood); banner inserted before "Current concern"; test asserts banner index < concern index and `urgent_flags == ["Chest pain"]`. |
| 16 | Never suggests starting/stopping/changing a medicine; missing test never called normal | **Verified** (code-read + weak test) | Markdown contains only "No medication change is suggested here; any start/stop/change is a question for the clinician"; no-medication-advice is probed only by two negative string checks (see D8). "A missing test is not a normal result" is asserted in a test. |
| 17 | Plaid flow: link_token → Link → public_token exchange → vault-held access token; read-only; sandbox/dev/prod | **Partially Verified** | `plaid_connector.py` implements the flow with correct base URLs (sandbox/development/production.plaid.com) and only read endpoints (`accounts/get`, `transactions/get|sync`, `recurring/get`, `liabilities/get`, `holdings/get`) — no money-movement endpoint exists, so read-only holds. BUT D2: the exchanged access token is *discarded*, never stored in any vault — the "vault-held" half of the claim is false in code. |
| 18 | Sandbox-only public-token helper; rejected in production | **Verified** | `create_sandbox_public_token` raises unless `environment == "sandbox"`; test `test_plaid_sandbox_helper_rejected_outside_sandbox` passes. |
| 19 | Access token = vault NAME only in store; never returned/logged | **Partially Verified** | `plaid_items.vault_name` holds only `plaid:<item_id>`; `linked_items()` returns no token; test asserts the stub token string is absent from the sandbox-link response. BUT per D2 the real token is never persisted anywhere, so the design's "stored in the vault under this name" note (service.py:79) is a false statement about the code. |
| 20 | Mask-only accounts; Plaid sign convention kept (positive = outflow) | **Verified** | Accounts table has only a `mask` column, no full-number field; `sync_accounts` stores `mask` only (test asserts); `sync_transactions` stores amounts as-is (test: +42.5 outflow, −1500.0 inflow). |
| 21 | Monthly budget engine: per-currency totals, never merged | **Partially Verified** | Spending/income/`total_spent` are per-currency dicts (reviewer probe: USD 100 + EUR 50 reported separately, no merge). BUT D4: a category can hold only *one* currency's budget per month — the budgets table PK `(user_id, period, category)` omits currency, so a second `set_budget` for the same category silently overwrites the first (proven by probe: EUR budget overwrote USD, USD limit read back as `None`). |
| 22 | Pending shown separately, NOT counted as spent | **Verified** | `month_report` splits `pending` out, counts only posted non-transfer rows; test asserts `total_spent == 200.0` with a 50.0 pending charge excluded and `pending_total == 50.0`. |
| 23 | Own-account transfers auto-detected (opposite amounts, own accounts, ≤ 3 days) and excluded from income and spending | **Verified** | `detect_transfers` pairs opposite-signed same-amount rows across different own accounts within 3 days, marks `is_transfer`; test asserts `transfers_excluded_count == 2`, `total_spent == 200.0`, `income == 2000.0`. Heuristic false positives are possible (unrelated equal amounts) but that is the documented design, not a hidden defect. |
| 24 | Per-due-date cash check (bill due 3rd cannot wait for payday) | **Verified** | `cash_check` sorts bills by due date and decrements a running per-currency balance; test asserts Rent (250, 3rd) payable, Electric (100, 5th) not payable on a 300 balance. Note: it uses current balances as the period-start balance and models no mid-month income — conservative by design, documented in the code note. |
| 25 | Recurring bills only when active AND confirmed by a recent transaction | **Partially Verified — claim overstates the code** | Inactive streams are skipped and confirmed ones are flagged (test passes). BUT D3: an *active but unconfirmed* stream is still returned in the list with `confirmed_by_transaction: False` + a note — it is not excluded. REPORT.md, CONTRACTS.md and the test name all say "only … count", which the code does not do. |
| 26 | CSV import: tolerant parsing, unparseable rows reported never guessed, dedup key `(date, amount, name, account)` | **Verified** | `csv_import.parse_csv` tolerates header variants, currency symbols, `(…)` negatives, debit/credit columns, 7 date formats; bad rows land in `errors`; `dedup_key` = sha256 of date|amount|name|account; test asserts parse 2 + 1 error and re-import adds nothing. |
| 27 | Avalanche vs snowball simulation (same debts, same extra): months, total interest, payoff order | **Verified** | `debts.compare_payoff_plans` runs both on identical inputs; test asserts avalanche cheaper, avalanche pays Card A first, snowball Card B first. Infeasible plans return `done: False, months: None` (code-read; no test covers infeasibility). `per_debt[].paid_off_month` is always `None` — see D7. |
| 28 | Health sync design (on-device read, aggregates, one provider) — research basis | **Verified** | Consistent with the Muse-side connector docs cited and the standard HealthKit/Health Connect model (no server-side Apple Health API); code follows it (phone uploads aggregates; `HealthCliTransport` is explicitly a Muse-side reference, not the Selena live path). No live phone proof exists — see gaps. |
| 29 | Plaid link-token flow + read-only + sandbox shape — research basis | **Verified** | Matches Plaid's documented flow and hosts; code follows it. No live Plaid proof exists — see gaps. |
| 30 | Live proof of either function against a real phone / real bank | **Unknown** | As the REPORT itself classifies. No live pairing, no Plaid credentials, no live deploy. |
| 31 | Endpoints work on live Selena :3100 | **Unknown** | As the REPORT itself classifies. Candidate-only; no live install, no live-browser proof. (Also see D10: the CONTRACTS.md endpoints have no HTTP implementation anywhere in this candidate.) |

## 3. De-link verification (vault.py)

- G5a copy: `candidate/hermes/sentinel/vault.py` — inode **5423142**, links 1, size 4963,
  md5 **e9b99161f3cd7f14a3aa6d175f05c673**.
- W23 original: `~/workspace/muse-replication-program-20261110/parallel/sentinel-surfaces/candidate/hermes/sentinel/vault.py`
  (the path MAPPING.md cites; `~/workspace/parallel/` itself does not exist) — inode **5191725**,
  links 1, size 4963, md5 **e9b99161f3cd7f14a3aa6d175f05c673**.
- **Result: VERIFIED exactly as claimed** — inodes differ (5423142 vs 5191725, matching the
  REPORT's numbers), md5 identical, both link count 1 (no hard link). The 4 sibling-group
  copies (g3a, g4, g5b) are all the same md5 with distinct inodes, consistent with
  plain `cp` copies. No file in the group dir has link count > 1.
- Note: `sentinel/vault.py` is **never imported by any candidate module** (grep: zero
  imports of `sentinel`/`vault` in `candidate/**/*.py` or `tests/`). It is a standalone
  copy, not wired into the finance flow — see D2.

## 4. Token-quota-counter grep

`grep -rniE 'quota|300,?000|token.?counter|token.?budget'` over `candidate/` + `tests/`
returns **only** the explicit notes in `candidate/selena/CONTRACTS.md:38-39` and
`candidate/README.md:43-44` ("The Selena token-quota counter (300,000 / 300,000) is
TOKEN usage, not money budgeting — the two are never mixed"). No code reads, imports, or
references the token quota counter. **Verified as claimed.**

## 5. Defects (found by independent re-read + probes)

### Material

**D1 — `sync_metrics` silently drops provider-named fields (breaks real sync).**
`HealthProvider.metrics` maps canonical names to provider names for the *request*
(`FIELD_MAP`: `steps` → `steps_count`) via `HealthCliTransport`, but
`HealthService.sync_metrics` reads `rec.get(metric)` with the *canonical* name and
skips the row when it is `None` — the comment says "try the mapped name" but the code
never does. Reviewer probe: stub returning `{"date": "2026-11-01", "steps_count": 7000}`
stores **0 rows**. The existing test passes only because its stub returns canonical
`steps`. Any real provider-shaped payload (the exact shape `FIELD_MAP` exists for)
syncs nothing, silently. **Fix:** reverse-map provider field names on ingest
(or accept both names), and add a test with provider-named fields.

**D2 — Plaid access token is discarded on link; the vault is never wired in (breaks the
link → sync chain).**
`FinanceService.link_item_sandbox` exchanges the public token, then uses only
`exchanged["item_id"]` to build `vault_name = "plaid:<item_id>"`. The returned
`access_token` is never read, never passed to `vault.store()`, and no `Vault`
instance exists anywhere in the candidate — `sentinel/vault.py` is never imported
(§3). The response note "access_token stored in the vault under this name" is false
in the code: nothing is stored under that name. With a real Plaid backend, the token
would be unrecoverable after linking and no subsequent `sync_accounts` /
`sync_transactions` could authenticate; the stub transport masks this because
`_access_token` falls back to returning the vault *name* as the token. **Fix:**
wire a `Vault` into `FinanceService`, `vault.store(user_id, vault_name, access_token)`
on exchange (real + sandbox paths), and keep the injected `resolve_access_token`
as the only read path. This also sharpens gap G5a-2: the gap is not only "no Plaid
credentials in the vault" — the store/resolve path itself does not exist yet.

**D3 — Recurring bills: unconfirmed active streams are returned, not excluded.**
`budget_engine.recurring_bills` appends every `is_active` stream, setting
`confirmed_by_transaction: False` + a caution note when no recent matching
transaction exists. Reviewer probe: an active $30 gym stream with zero recent
transactions is returned in the list. REPORT.md ("only count when is_active AND
confirmed"), CONTRACTS.md ("Only is_active streams confirmed by a recent transaction
count as current bills") and the test name `test_recurring_only_active_and_confirmed`
all state the opposite, and the unconfirmed-active case is untested. A consumer
treating the returned list as "current bills" is misled. **Fix:** either exclude
unconfirmed streams from the returned list (matching the claim) or change the claim
and document that the list includes flagged-but-unconfirmed streams; add a test for
the unconfirmed-active case either way.

### Minor

**D4 — Per-category budget is single-currency: second `set_budget` overwrites the first.**
Budgets table PK is `(user_id, period, category)` — currency is not part of the key,
and `month_report` looks up one budget per category. Reviewer probe: setting SHOPPING
USD 80 then EUR 40 leaves the EUR budget only; the USD per-currency entry reports
`limit: None`. Per-currency *spending* is correct (§2 claim 21); per-currency
*budgets* for the same category are impossible. **Fix:** include currency in the PK
(or a separate row per currency) and surface both limits.

**D5 — Starting a replacement pairing immediately kills the active pairing.**
`start_pairing` overwrites the single pairings row with status `pending` even if the
user never confirms. Reviewer probe: after `start_pairing("u1", "healthconnect")`
on an active healthkit pairing, status is `pending` and `sync_metrics` is refused.
The old active pairing is lost before any confirmation. **Fix:** keep the active row
until `confirm_pairing` succeeds, or record the replacement as a separate pending row.

**D6 — Visit-review docstring promises a gap the code does not implement.**
`visit_review.py` module docstring lists "condition without its usual medication" as
a gap; `find_gaps` implements only condition-without-monitoring-test, stale test,
and meds-without-condition. **Fix:** implement it or correct the docstring.

**D7 — `debts.simulate` returns `per_debt[].paid_off_month: None` for every debt.**
Placeholder field never filled; `payoff_order` is the only per-debt timing signal.
**Fix:** record the month each debt hits zero, or drop the field.

**D8 — Weak/vacuous assertions in the visit-review test.**
`test_visit_summary_labels_provenance_and_gaps` contains `assert "start" not in ...
or True` (a tautology — tests nothing) and a weak `or`-guarded medication assertion;
neither the meds-without-condition gap nor the condition-without-monitoring-test gap
is asserted. The no-medication-advice rule is probed only by two negative string
checks. **Fix:** assert the actual gap questions appear for a meds-without-condition
fixture and a condition-without-test fixture; drop the tautological assertion.

**D9 — `month_report` drops budgets in a currency with no spending that month.**
`currencies` is derived only from posted transactions, so a budget set in a currency
with zero spending in the period is silently absent from the report. **Fix:** union
budget currencies into the per-currency view (follows from D4's fix).

**D10 — Named gaps are incomplete.**
(a) The CONTRACTS.md HTTP endpoints (`POST /v1/health/...`, `/v1/finance/...`) have
no implementation anywhere in this candidate — endpoints are spec-only. Gap G5a-4
names only the Selena UI side; the Hermes endpoint layer is an additional unnamed gap.
(b) Revoke keeps records by design, but no data-delete operation exists at all
(the pairing docstring defers it to a "separate, explicit, approval-gated operation"
that is not built or named as a gap).

## 6. Gaps audit (REPORT's 5 named gaps — real and complete?)

| Gap | Real? | Assessment |
|---|---|---|
| G5a-1 phone-app upload path | Yes | Real and correctly stated; `HealthCliTransport` is a Muse-side reference only. Understated in one respect: D1 means even the reference sync path drops provider-named fields — fixing D1 is prerequisite to any live sync proof. |
| G5a-2 Plaid credentials + production decision | Yes | Real. Understated: D2 — the vault store/resolve wiring does not exist yet, so the gap is bigger than "credentials missing". |
| G5a-3 clinical data source / lab-feed provider | Yes | Real and correctly stated. |
| G5a-4 Selena UI wiring | Yes | Real. Incomplete: the Hermes HTTP endpoints themselves are also unbuilt (D10a). |
| G5a-5 debt APR completeness | Yes | Real and correctly stated (null APR → 0% + flag, in code and in the payoff note). |

**Completeness verdict:** the 5 gaps are real but **not complete** — D1, D2, D10 (endpoint layer,
delete path) are additional blockers not covered by them.

## 7. No-live-writes / Hermes-only / credentials

- **No live writes/deploys/restarts:** no evidence of any. The candidate is self-contained
  (stdlib-only, temp-file SQLite in tests, no install/deploy scripts, no service files);
  grep for live paths (`/opt/selena`, `selena-web`, `:3100`, `:8889`, `systemctl`, `nginx`,
  `/var/www`) returns nothing except the phrase "Muse-side reference deployment" in
  docstrings. The group dir contains only REPORT.md, `candidate/` and `tests/` (plus
  `__pycache__` regenerated by this reviewer's probe imports, removed again). Full
  machine-wide proof is not feasible from this sandbox, but there is no artifact of any
  live touch. **Verified to the extent checkable.**
- **Hermes-side only / Selena frontend-only respected:** all logic lives under
  `candidate/hermes/`; the only Selena-side file is `candidate/selena/CONTRACTS.md`,
  a contract document with no code and no backend logic. **Verified.**
- **Plaintext credentials:** none. Grep for API-key/secret/password patterns finds only
  the test fixture `plaid_secret="REDACTED_EXAMPLE"` — a surrogate placeholder,
  not a real secret — and stub tokens (`link-sandbox-stub-token`,
  `access-sandbox-stub-token`) inside `StubTransport`, which are fake test values.
  The vault copy itself holds no real secrets. **Verified.**

## 8. Conditions for PASS (C1–C3)

1. **C1 (D1):** fix `sync_metrics` field-name handling so provider-named fields are
   stored; add a test with a provider-shaped (`steps_count`) payload asserting rows stored.
2. **C2 (D2):** wire the Sentinel vault into the Plaid link flow — store the exchanged
   access token under `vault_name` at link time, keep `resolve_access_token` as the only
   read path — and correct the "stored in the vault" note to describe the real mechanism;
   add a test asserting the token is retrievable via the vault after a sandbox link.
3. **C3 (D3):** make `recurring_bills` match its claim (exclude unconfirmed streams) or
   correct the claim in REPORT.md/CONTRACTS.md and the test name; add a test for the
   unconfirmed-active case.

D4–D10 are minor and may be fixed in the same pass or tracked as follow-ups, but D4
(per-currency budget PK) and D5 (replacement kills active pairing) should be fixed
before live use. After C1–C3, re-run `pytest tests/ -q` from a fresh copy and re-review.

## 9. Final verdict

**CONDITIONAL PASS.** The build is genuine and carefully done: §36 scoping and
fail-closed behaviour are real in code, the pairing/trend/visit-review safety rules
are implemented as claimed, the budget engine's transfer/pending/cash-check arithmetic
is proven by tests, the token-quota counter is untouched, the vault de-link is exact,
and the candidate is Hermes-only with no live writes. The two material defects are
both in the live-sync paths that stubs currently mask: health sync drops real
provider-shaped rows (D1), and Plaid linking discards the access token it just
exchanged with no vault wiring at all (D2). Fix C1–C3 and re-review.
