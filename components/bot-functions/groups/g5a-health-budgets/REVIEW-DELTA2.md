# G5a — Health + budgets (Functions 21, 22) — NARROW DELTA RE-REVIEW (round 2)

**Reviewer:** independent narrow delta re-reviewer (did not build this, did not
run either fix round). **Date:** 2026-11-11 ~02:51–03:00 EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5a-health-budgets/`
**Scope — NARROW, by design:** this review covers ONLY the single remaining
defect from the first delta review, ND1 / condition C4 (the
`HealthStore.daily_metrics` metric filter), plus the hygiene/scope checks
listed in §5. It is NOT a full re-review: C1–C3 and D4–D10 were already
Verified in REVIEW-DELTA.md and were spot-checked only for being untouched
(§4). REVIEW-DELTA.md (the authority) and REPORT.md (including the appended
fix-round-2 section) were read in full first.
**Verdict: clean PASS.** ND1/C4 is fixed, proven by code-reading, the new
test, this reviewer's own independent probe, and a negative control that
fails on the reverted code. No remaining conditions, no new defects found.
Nothing here was deployed, installed, or written live by either side; the
reviewer was read-only on the group dir (all runs from a fresh copy in
workspace scratch, removed afterwards).

## 1. ND1 / C4 — the fix, verified

`candidate/hermes/tools/health/store.py`, `daily_metrics` (read in full):

```python
# NOTE (fix round 2, ND1/C4): the metric filter MUST come before
# ORDER BY — appending "AND metric=?" after ORDER BY made SQLite
# parse it as part of the ORDER BY expression, silently ignoring
# the filter (valid SQL, no error).
sql = ("SELECT * FROM daily_metrics WHERE user_id=? "
       "AND date>=? AND date<=?")
args: list = [user_id, start_date, end_date]
if metric:
    sql += " AND metric=?"
    args.append(metric)
sql += " ORDER BY date, metric"
```

- **Filter placement — Verified.** The parameterised `WHERE user_id=? AND
  date>=? AND date<=? AND metric=?` precedes `ORDER BY date, metric`,
  exactly as C4 required. The in-code comment records why the placement
  matters (the original misplaced-`AND` failure mode).
- **`metric_dates` — Verified, correct by inheritance.** It delegates to
  `daily_metrics(user_id, start_date, end_date, metric)` and returns
  `sorted({r["date"] for r in rows})`; no change was needed and none was
  made. Delegation confirmed by reading and by the probe (§2).

## 2. Reviewer's own independent probe (fresh copy, NOT the fix-round test)

Fresh copy in `~/workspace/.tmp-g5a-delta2` (whole group dir, caches
removed, `TMPDIR` redirected off `/tmp` — `/tmp` was 100% full, 512M
tmpfs, 4.6M free, during this review). Steps on 2026-11-01 only,
heart-rate on 11-01 + 11-02, stored directly via `HealthStore`:

```
steps: [('2026-11-01', 'steps', 7000.0)]
hr:    [('2026-11-01', 'heart_rate_avg_bpm', 62.0), ('2026-11-02', 'heart_rate_avg_bpm', 64.0)]
all:   3
metric_dates steps: ['2026-11-01']
metric_dates hr:    ['2026-11-01', '2026-11-02']
PROBE PASS
```

Plus an extra probe assertion not in the fix-round test: querying a metric
with no rows in the window (`sleep_total_duration_sec`) returns `[]`.
This reproduces the first delta reviewer's original probe and shows the
bug is gone: `metric="steps"` returns only the steps row, and
`metric_dates("steps")` is `["2026-11-01"]` (it was
`["2026-11-01", "2026-11-02"]` under the bug).

## 3. New test + negative control

- **New test — Verified.** `test_daily_metrics_metric_filter_multi_metric`
  (`tests/test_g5a.py:601`): steps 11-01 only, heart-rate 11-01 + 11-02.
  Asserts steps query returns only the steps row (value 7000.0), heart-rate
  query returns only the two heart-rate rows (62.0, 64.0), the unfiltered
  query still returns all 3 rows, and `metric_dates` matches per metric
  (steps → `["2026-11-01"]`, heart-rate → both dates). Passes in the
  fresh-copy suite (§4).
- **Negative control — Verified, in scratch only (never the group dir).**
  The fix was reverted in the scratch copy (restored the misplaced clause:
  `... AND date<=? ORDER BY date, metric` + trailing ` AND metric=?`):
  `pytest tests/test_g5a.py::test_daily_metrics_metric_filter_multi_metric`
  → **1 failed** (`AssertionError` at `tests/test_g5a.py:614`), in 1.60s.
  The test genuinely catches ND1; it does not merely pass on the fix.
  The scratch copy was deleted after the control.

## 4. Suite re-run (fresh copy)

```
ast.parse clean on 17 Python files (candidate/ + tests/)
grep test-function count: 52  (^def test_)
python3 -m pytest tests/ -q  →  52 passed in 56.46s
```

52 = the prior 51 + 1 new test, as expected; grep count matches the run.
All tests run against `StubTransport` / temp-file SQLite; no network, no
phone, no Plaid credentials, no live services.
**Timing note (not a defect):** wall time 56.46s vs ~2s of CPU
(user 0.88s + sys 1.01s). No `time.sleep` exists in `candidate/` or
`tests/` (grep hits are only the word "sleep" as a metric/category name),
and no test does pathological work — the wall time is system load / the
near-full `/tmp`, the same pattern the first delta reviewer saw (~60s
wall then, vs the fix round's 0.36s on a healthy machine). The suite
itself is fast; nothing here indicates a slow test.

## 5. Scope, docs, hygiene — spot-checked

| Check | Verdict | Evidence |
|---|---|---|
| Only the three files changed this round | **Verified (mtime-corroborated)** | No git repo exists, so no diff is possible; file mtimes show only `candidate/hermes/tools/health/store.py` and `tests/test_g5a.py` newer (00:49) than the fix-round-1 cluster (00:44), and `REPORT.md` appended at 00:51. Every other candidate/test file is 00:44 or earlier. |
| C1–C3, D4–D10, gap corrections untouched | **Verified (spot-check)** | `service.py` still uses `provider_field` for provider-named fields (C1); `budget_engine.recurring_bills` still returns only `confirmed_by_transaction: True` rows (C3); `pending_pairings` table present (D5); `debts.simulate` still records `paid_off_month` (D7). No full re-review was done — the first delta review already Verified these. |
| D4 pre-existing-DB caveat untouched | **Verified** | Present unchanged in REPORT.md fix-round-1 §D4 (`CREATE TABLE IF NOT EXISTS` — pre-existing finance DB keeps the old schema, no migration written). |
| `get_cursor` doc note + final file clean | **Verified** | REPORT.md fix-round-2 "Doc note" records the fix-round-1 `finance/store.py` `get_cursor` indentation incident (early no-op edit briefly mangled a line; caught immediately by the test run; fixed before anything was verified). The final `get_cursor` (store.py:213–218) is clean — proper indentation, `ast.parse` clean, suite green. |
| REPORT.md append-only | **Verified** | Fix-round-2 section is the final section (`## Fix round 2`, line 259); all earlier sections (original report, fix round 1, gaps, claim classification) intact above it. |
| Vault de-link intact | **Verified** | Group copy inode **5423142**, links 1, md5 **e9b99161f3cd7f14a3aa6d175f05c673** — identical to both prior reviews. No file in the group dir has link count > 1. |
| No live writes / no files outside the group dir | **Verified** | Candidate is self-contained (stdlib-only, temp-file SQLite in tests); no deploy scripts, no service files. Reviewer ran everything from workspace scratch (`~/workspace/.tmp-g5a-delta2`, removed after the review). |
| No plaintext credentials | **Verified** | Grep over `candidate/` + `tests/` finds only vault-surrogate placeholders, stub tokens, and literal `"<redacted>"` placeholders in test fixtures. |
| No `__pycache__` / `.pytest_cache` in the group dir | **Verified** | `find` returns nothing after the review; scratch dirs removed. |
| No claim depends on a failed command | **Verified** | No command failed in this review. The only environmental failure is the pre-existing full `/tmp`, which was worked around with workspace scratch + redirected `TMPDIR`. |

## 6. Cosmetic note (not a defect, not a condition)

The new test's header comment says "heart-rate only on 11-02" — in fact
heart-rate is stored on 11-01 **and** 11-02 (steps is the one that exists
only on 11-01). The assertions themselves are correct and match the data
setup; only the comment sentence is imprecise. Left as-is; it does not
affect the test, the fix, or any claim.

## 7. Claim classification (fix-round-2 claims)

| Claim | Class | Basis |
|---|---|---|
| C4/ND1 fixed: metric filter in `WHERE` before `ORDER BY`, with in-code comment | **Verified** | Code read (§1); reviewer's own probe (§2); negative control (§3) |
| `metric_dates` correct by inheritance via delegation | **Verified** | Delegation read in code; probe asserts both metrics' date lists |
| New multi-metric test passes and genuinely catches ND1 | **Verified** | 52/52 fresh-copy suite; test FAILS on the reverted copy |
| Suite 52 passed, grep count 52, `ast.parse` clean | **Verified** | Fresh-copy re-run (§4) |
| Only store.py + test_g5a.py + REPORT.md changed this round | **Verified** | Mtime corroboration (§5); no git repo for a diff |
| `get_cursor` incident recorded; final file clean | **Verified** | REPORT.md doc note present; `get_cursor` read clean, suite green |
| C1–C3, D4–D10, gaps, D4 caveat untouched | **Verified (spot-check)** | §5; full re-verification was already done in REVIEW-DELTA.md |
| Live proof of either function on a real phone / real bank | **Unknown** | Unchanged from prior reviews — candidate-only, no live deploy, named gaps G5a-1–G5a-6 stand |

## 8. Final verdict

**clean PASS.** C4 (ND1) is the last open condition from the first delta
review and it is now fixed and independently proven — by the code, by the
new test, by this reviewer's own probe, and by a negative control that
fails exactly where it should. With C1–C3 and D4–D10 already Verified and
untouched, and hygiene/de-link/docs all holding, G5a has no remaining
conditions. G5a is the fourth group to reach clean PASS.
