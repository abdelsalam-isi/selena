# G5a — Health + budgets (Functions 21, 22) — INDEPENDENT DELTA REVIEW

**Reviewer:** independent delta reviewer (did not build this, did not run the fix
round). **Date:** 2026-11-11 ~02:50–03:05 EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5a-health-budgets/`
**Candidate under review:** `candidate/` + `tests/` as found, plus the fix-round
section appended to REPORT.md. REVIEW.md (original, CONDITIONAL PASS, C1–C3)
read in full first.
**Verdict: CONDITIONAL PASS** — all three original conditions C1–C3 are
verified fixed, minors D4–D10 are all verified fixed, and the suite is green
from a fresh copy. But independent multi-metric probing found one NEW defect
(ND1) the fix round did not catch: `HealthStore.daily_metrics` silently
ignores its `metric` filter (a misplaced `AND` clause after `ORDER BY`).
Its in-candidate blast radius is contained today (see §6), but the store
contract is broken and `metric_dates` returns wrong dates. Condition C4
below must be fixed and re-checked before live use. Nothing here was
deployed, installed, or written live by either side; the reviewer was
read-only on the group dir (all runs from a fresh copy in workspace
scratch, removed afterwards).

## 1. Test re-run (fresh copy, /tmp avoided)

`/tmp` was 99% full (512M tmpfs, 7.3M free) during this review, so the
fresh copy went to workspace scratch (`~/workspace/.tmp-g5a-delta`, copy of
the whole group dir, caches removed, `TMPDIR` redirected off `/tmp`):

```
python3 -m pytest tests/ -q
51 passed
```

`ast.parse` clean on all 17 Python files (16 original + `sentinel/__init__.py`).
Test-function count by grep: 51 (`^def test_`), matching the run — the
original 36 + 15 new. All tests run against `StubTransport` / temp-file
SQLite; no network, no phone, no Plaid credentials, no live services.
(The run took ~60s wall in this session vs the fix round's 0.36s — system
load / near-full /tmp, not a test failure; count and result identical.)

## 2. Per-condition verdicts (C1–C3)

| # | Condition | Verdict | Evidence |
|---|---|---|---|
| C1/D1 | `sync_metrics` stores provider-named fields | **Verified** | `health/service.py` looks each record up under the canonical name first, then `provider_field(provider, metric)` from `FIELD_MAP` (`providers.provider_field()` helper, e.g. `steps` → `steps_count`); stored under the canonical metric either way. Reviewer's own probe (fresh copy, NOT the fix-round test): provider-shaped payload with `steps_count: 7000`, `hr_average_bpm: 62`, `sleep_total_duration_sec: 27000` + a canonical `steps: 7500` row stored **4 rows** (was 0 in the original probe); a record carrying BOTH names stores the canonical value (1111, not 9999). New test `test_sync_metrics_stores_provider_named_fields` (2 rows, `steps_count: 7000/7500`) passes. Old canonical-shaped test still passes. |
| C2/D2 | Vault wired into Plaid link flow; token stored at link time; fail-closed resolve | **Verified** | `finance/service.py:19` imports the group's own de-linked vault copy (`from sentinel.vault import Vault`); `Vault` owned per service, injectable via `vault=`. Both link paths store via `_record_linked_item`: `link_item_sandbox` (sandbox) and new `link_exchange` (production Plaid Link flow). `_access_token` resolves via injected `resolve_access_token` first, else the vault surrogate; raises if the vault holds nothing — the old vault-name-as-token fallback is gone (no code path returns the name as a token). New tests pass: sandbox store→resolve round-trip (incl. per-user scoping — u2 resolves `None` — and surrogate redaction), production `link_exchange` round-trip, injected-resolver precedence, fail-closed legacy item. Reviewer's own probe with a service using its DEFAULT vault (not injected): sandbox link → `vault.resolve` returns `access-sandbox-stub-token`, `sync_accounts` authenticates through it, `link_exchange` round-trips the same way, token never in the response. |
| C2 key discovery | `plaid:<item_id>` cannot work; renamed `plaid_<item_id>` | **Verified — proven empirically, not just by reading** | Vault copy `SURROGATE_RE = \{\{vault:[A-Za-z0-9_.-]+:[0-9a-f]{4}\}\}` (read in `sentinel/vault.py`). Reviewer probe: `Vault.store("u1", "plaid:stub-item-1", ...)` produces `{{vault:plaid:stub-item-1:e0ab}}`; `resolve` → `None`, `redact` leaves the surrogate raw in the text; `surrogate_for` + `resolve` also → `None`. The underscore name round-trips (`resolve` → token) and redacts cleanly. Rename is consistent everywhere it matters: `service.py` (`plaid_{item_id}`), `plaid_connector.py` docstring, docstrings, and the updated assertion `vault_name == "plaid_stub-item-1"`; a test guards the grammar with a regex assertion. The vault copy itself was NOT changed. Two cosmetic leftovers (not defects): `service.py:91` docstring mentions `plaid:<item_id>` only to explain why it is forbidden, and `service.py:204` uses `f"plaid:{acct}"` as a *debt id* (never a vault name — different namespace, no grammar interaction). |
| C3/D3 | `recurring_bills` excludes unconfirmed active streams | **Verified** | `budget_engine.recurring_bills` now `continue`s on unconfirmed streams (comment states the exclusion explicitly); returned rows are always `confirmed_by_transaction: True`. New test `test_recurring_excludes_unconfirmed_active` (active gym $30, zero recent transactions → excluded; confirmed streaming $12 → kept) passes. Claim in REPORT.md/CONTRACTS.md/test name now matches the code; no claim change was needed. |

## 3. Minors D4–D10 — all verified

| # | Verdict | Evidence |
|---|---|---|
| D4 | **Verified** | `budgets` PK is now `(user_id, period, category, currency)` in `finance/store.py` SCHEMA; `month_report` keys budgets by `(category, currency)`. New test: SHOPPING USD 80 + EUR 40 both read back with both limits in the report (was EUR-only, USD `None`). Caveat confirmed as recorded in REPORT.md fix-round §D4: `CREATE TABLE IF NOT EXISTS` means a pre-existing finance DB keeps the old schema — candidate-only, no live DBs, no migration written. (With the old schema, a 5-value `set_budget` insert would error rather than silently overwrite — still a pre-existing-DB hazard, but correctly disclosed and out of candidate scope.) |
| D5 | **Verified** | New `pending_pairings` table; `start_pairing` on an active pairing stages the replacement there and leaves the active row untouched; `confirm_pairing` takes over and clears the staged row; `pairing_status` reports `pending_replacement`; `revoke_pairing` calls `clear_pending_pairing`. New test passes (status stays active/healthkit + sync succeeds after start; healthconnect only after confirm; pending cleared after confirm). Old `test_one_active_provider_replaced` still passes. |
| D6 | **Verified** | `visit_review.py` docstring now lists exactly the three implemented gaps and states the "usual medication" gap is deliberately NOT implemented (naming one would be a clinical claim). |
| D7 | **Verified** | `debts.simulate` records `paid_off_month` in both the minimums loop and the extra-payment loop (`_mark_paid`); `per_debt[]` carries it, `None` only if never paid off. New test asserts avalanche pays Card A before Card B and snowball the reverse, consistent with `payoff_order`. |
| D8 | **Verified** | No `or True` assertion remains in code (the only occurrence is a comment describing the removal); the test asserts the exact sentence "No medication change is suggested here" plus the two negative start/stop-taking checks; new tests assert the meds-without-condition gap and the condition-without-monitoring-test gap appear in `gap_questions`. |
| D9 | **Verified** | `month_report` unions budget currencies into the per-currency view (`currencies = posted ∪ budget currencies`). New test: EUR TRAVEL budget with zero EUR spending appears with `spent: 0.0` and its limit. |
| D10a | **Verified** | Choice recorded explicitly: CONTRACTS.md now carries a prominent SPEC-ONLY status block ("NO HTTP implementation anywhere in this candidate… do not treat this document as proof that any endpoint works on live Selena"); the missing endpoint layer is named gap **G5a-6** in REPORT.md. |
| D10b | **Verified** | Explicit approval-gated `delete_user_data(user_id, confirm=True)` on both services/stores; `confirm` must be `True` (else `ValueError`, deletes nothing); revoke still never deletes; vault-held token explicitly NOT deleted (revocation stays with Sentinel, stated in code). Tests cover confirm-gating and per-user scoping for both engines. Health delete removes pairing/pending/metrics/sessions/clinical/summaries; finance removes items/accounts/transactions/budgets/debts/cursors. |

## 4. Gaps — corrections verified

- **G5a-2 corrected:** REPORT.md now states the wiring gap, not just missing
  credentials; the wiring exists in the candidate (verified §2, C2);
  remaining gap is credentials + production decision + live proof. Correct.
- **G5a-6 added:** Hermes HTTP endpoint layer unbuilt, endpoints spec-only.
  Correct and consistent with CONTRACTS.md.
- **D1/D2 recorded as (now-fixed) blockers** in REPORT.md. Correct.
- G5a-1, G5a-3, G5a-4, G5a-5 stand as written; D10b delete gap is closed
  by this round (no new gap number needed). Correct.

## 5. De-link, quota, hygiene — re-verified

- **Vault de-link intact:** group copy inode **5423142**, links 1, size 4963,
  md5 **e9b99161f3cd7f14a3aa6d175f05c673**; W23 original inode **5191725**,
  links 1, same md5. `vault.py` untouched (only `sentinel/__init__.py`
  added). No file in the group dir has link count > 1.
- **Quota:** grep over `candidate/` + `tests/` returns only the explicit
  CONTRACTS.md/README.md notes — no code reads the token-quota counter.
- **`finance/store.py` `get_cursor`:** final file is clean — proper
  indentation, `ast.parse` clean, suite green from a clean copy. (Note:
  REPORT.md does not mention the incidental mangling/fix; the code state
  is what was verified. Minor documentation omission, not a defect.)
- **No live writes / no files outside the group dir:** candidate is
  self-contained (stdlib-only, temp-file SQLite in tests); no deploy
  scripts, no service files. Reviewer ran everything from workspace
  scratch (`~/workspace/.tmp-g5a-delta`, removed after the review); the
  group dir contains no `__pycache__` / `.pytest_cache` left by this review.
- **Plaintext credentials:** none. Grep finds only vault-surrogate
  placeholders (`{{vault:plaid_client_id:aaaa}}`, etc.) and stub tokens
  (`access-sandbox-stub-token`) in tests/stubs.
- **No claim depends on a failed command:** the only failed command
  encountered was the fix round's `/tmp`-full fresh-copy attempt, which
  is environmental; this reviewer's fresh copy (workspace scratch,
  `TMPDIR` redirected) passed 51/51.

## 6. NEW defect found by this delta review

### ND1 — `HealthStore.daily_metrics` silently ignores its `metric` filter

`health/store.py` builds the query as:

```python
sql = ("SELECT * FROM daily_metrics WHERE user_id=? "
       "AND date>=? AND date<=? ORDER BY date, metric")
...
if metric:
    sql += " AND metric=?"
```

The `AND metric=?` clause is appended **after** `ORDER BY`, so SQLite
parses it as part of the ORDER BY expression (`ORDER BY date, metric AND
metric=?` — valid SQL, no error) and the filter never applies.
Reviewer probe (fresh copy, two metrics in one window):

```
raw rows: [('2026-11-01', 'steps', 7000.0), ('2026-11-01', 'heart_rate_avg_bpm', 62.0)]
daily_metrics(..., metric="steps")            -> BOTH rows (should be steps only)
daily_metrics(..., metric="heart_rate_avg_bpm") -> BOTH rows
metric_dates("steps")                         -> ['2026-11-01', '2026-11-02']  (wrong:
                                                  steps exists only on 11-01)
```

**Impact, contained but real:** storage is correct (raw rows carry the
right metric/value). The only in-candidate consumer, `trends.weekly_summary`,
is saved because `summarize_metric` re-filters rows by `r["metric"] ==
metric` — reviewer probe confirms weekly steps coverage `1/2`, avg `8000.0`
and hr coverage `1/2`, avg `62.0`, both correct. `metric_dates` has no
in-candidate callers, so nothing shipped today misreports. But the store
method's contract is broken in exactly the silent-drop class D1 was, every
existing test masks it (each fixture stores only one metric per queried
window — including the fix round's own new C1 test), and any future caller
that trusts the filter — notably the G5a-6 endpoint layer — would get
cross-metric contamination. **Attribution:** most likely pre-existing
(original build), not introduced by the fix round — the fix round's edits
to `health/store.py` were the schema (`pending_pairings`) and
`delete_user_data`; the `daily_metrics` body matches the original file,
and the sibling query builders in the same file (`clinical_records`,
finance `transactions`) place their filters before `ORDER BY` correctly.
This cannot be proven from the tree (no pristine copy is retained), so it
is recorded as ND1 either way.

**Fix (condition C4):** move the `metric` filter before `ORDER BY`
(or use a parameterised `WHERE ... AND metric=?` clause), and add a
multi-metric test asserting `daily_metrics(..., metric="steps")` returns
only steps rows (and `metric_dates` matches) when steps + heart-rate share
a window.

## 7. Conditions for PASS (one new)

1. **C1 (D1) — DONE, verified** (§2).
2. **C2 (D2) — DONE, verified, including the vault-grammar discovery** (§2).
3. **C3 (D3) — DONE, verified** (§2).
4. **C4 (ND1, new):** fix the `daily_metrics` metric filter placement and
   add a multi-metric test; re-run `pytest tests/ -q` from a fresh copy.

D4–D10 are all verified fixed. After C4, re-run the suite from a fresh copy
and re-check this one method; no further full re-review is needed.

## 8. Final verdict

**CONDITIONAL PASS.** The fix round did what it claimed: C1–C3 are
proven fixed by code-reading, the fix-round tests, and this reviewer's own
independent probes (including an empirical proof of the vault-grammar
discovery — a colon-named surrogate resolves to `None` and is not even
redacted, while the underscore name round-trips). D4–D10 are all genuinely
fixed, the gaps are correctly re-recorded (G5a-2 corrected, G5a-6 added),
the de-link is intact, and 51/51 tests pass from a fresh copy with 17/17
files parsing clean. The single open item is ND1, a real but contained
store-filter bug this reviewer's multi-metric probe caught and the
fix-round tests mask — a two-line fix plus one test (C4).
