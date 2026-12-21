# G3a — DELTA-2 REVIEW: fix-round-2 verification (REVIEW-DELTA.md CONDITIONAL PASS → re-check of C6/d1)

**Reviewer:** independent delta-2 reviewer (did not build this, did not
implement fix round 1 or fix round 2). **Date:** 2026-11-11 ~02:50 EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g3a-connectors/`.
**Scope:** verify fix-round-2's §9 claims against the single remaining
condition C6 (defect d1) from REVIEW-DELTA.md, independently — by
reading the code and re-running the suite from a fresh copy, plus
independent probes written for this review (not the suite's own tests),
plus a negative control in a scratch copy. Nothing in the group dir was
modified by this review except writing this file. All verification work
was done in `/tmp/g3a-delta2` (fresh copy) and `/tmp/g3a-delta2-neg`
(negative-control scratch, deleted afterwards); nothing outside the
group dir was touched except that scratch.

## Verdict: PASS (clean)

The single remaining defect is fixed, proven by code read, by the new
suite test, by three independent probes, and by a negative control that
confirms the new test actually bites. The full suite re-runs **46/46
green** from a fresh copy. `vault.py` is untouched (md5 identical to
the W23 source), candidate code contains zero `.has()` call sites, and
nothing else in candidate code changed versus the first delta review's
state except `oauth.py` + the test file. REPORT.md §9 is a pure
append. No new defects found. **C6 is closed; no conditions remain.
G3a is the first group to reach clean PASS** (candidate-only; G-1…G-8
live gaps stand as named, correctly unclaimed).

---

## 1. Test re-run (fresh copy, by this reviewer)

- Copied the group dir to `/tmp/g3a-delta2`, ran `./tests/run_tests.sh`:
  **46 passed, 0 failed (0.24 s). Exit 0.** (REPORT §9 claims 0.26 s
  for its fresh run — timing differs by machine load; the count is
  what matters and it matches.)
- Counted `def test_*` in `tests/test_g3a_connectors.py`: **46** test
  functions — 45 prior + 1 new (`test_reconnect_without_refresh_token_after_revoke`),
  matching REPORT §9's "32 original + 13 fix-round + 1 fix-round-2".
- `py_compile` on all candidate Python + the test file (run in the
  fresh copy): **OK**.
- The new test run standalone in the fresh copy:
  `test_reconnect_without_refresh_token_after_revoke` — **1 passed**.
- Tests remain stub-only (StubTransport + real W23 vault copy), no
  network, no credentials, no live provider — as REPORT states.

## 2. C6/d1 — the fix, verified by code read

`candidate/hermes/tools/connectors/oauth.py`, `finish_connect`
Google branch (new lines ~259–268). The old fallback:

```python
elif not self.vault.has(user_id, "google.refresh_token"):
    raise ConnectorError("provider_error", ...)
```

is replaced by a resolve-and-nonempty check:

```python
else:
    # C6/d1: key-existence alone is NOT enough — revoke()
    # leaves the key present with an empty value, so resolve
    # the stored token and require it non-empty.
    surrogate = self.vault.surrogate_for(user_id, "google.refresh_token")
    existing = self.vault.resolve(user_id, surrogate) if surrogate else None
    if not existing:
        raise ConnectorError("provider_error",
                             "Google returned no refresh token; reconnect and grant offline access.")
```

Verified point by point:

| C6 requirement | Verdict | Basis |
|---|---|---|
| No more key-existence `vault.has()` in the fallback | **Verified** | `grep -rn '\.has(' candidate/` returns nothing (exit 1). The only `vault.has` mentions anywhere are the two pre-existing test assertions in `tests/test_g3a_connectors.py:117,459` — not candidate code. |
| Stored token resolved via its surrogate (`surrogate_for` + `resolve`) and required non-empty | **Verified** | Read above: `surrogate_for(user_id, "google.refresh_token")`, then `resolve(user_id, surrogate)`, then `if not existing:` — rejects both `""` and `None`. |
| No-surrogate case also raises | **Verified** | `if surrogate else None` → `existing` is `None` → raises. Proven by probe 2 (§4): fresh connect with no prior refresh token raises `provider_error`. |
| Raise is `ConnectorError("provider_error")` | **Verified** | Code read + test + probe 1 assert `exc.value.code == "provider_error"`. |
| No connection recorded on that path | **Verified** | The raise happens before `self.store.put(conn)` (the `Connection` is only constructed after the Google/GitHub branch); `list_connections` stays `[]` in test and probes. |
| Raise happens BEFORE the access-token parking, so no token is left parked | **Verified** | Code order: the `else:` raise block sits before the `if data.get("access_token"):` parking block. Test asserts `flow.take_access_token("alice") is None` after the failed reconnect (first token drained beforehand); probe 1 asserts the same. |
| `vault.py` NOT touched | **Verified** | md5 `e9b99161f3cd7f14a3aa6d175f05c673` = W23 source md5; `cmp` identical; inodes differ (copy `5424543` vs source `5191725`); copy mtime `2026-11-10 22:18`-era unchanged (group copy dated 00:38, before both fix rounds). See §6. |

## 3. The new test reproduces the first delta reviewer's probe exactly

`tests/test_g3a_connectors.py:595`,
`test_reconnect_without_refresh_token_after_revoke(vault, tmp_path)`:

- Connect (stub returns `access_token` + `refresh_token`) → `is_connected()` True.
- `revoke("alice", "gmail")` → `is_connected()` False, `list_connections` `[]`.
- Drains the first parked token (`take_access_token`) so the later
  no-parked-token assertion is meaningful.
- Reconnect with a **fresh** `StubTransport` returning only
  `access_token` (no `refresh_token`) → `finish_connect` raises
  `provider_error`.
- Asserts: `list_connections` stays `[]`, `is_connected()` stays
  False, `vault.resolve("alice", vault.surrogate_for("alice",
  "google.refresh_token")) == ""`, `take_access_token("alice") is None`.

Every element of the delta reviewer's probe is present, with the same
assertions. The fresh-stub choice is correct and explicitly noted in
the test comment: StubTransport serves the first matching route, so a
second registration on the same stub would never be reached — this is
the stub behaviour the implementer's first draft tripped over (the
"DID NOT RAISE" failure in its record was the test, not the code, and
the fix was to the test). **Verified by reading the test and by
running it (passes in the fresh copy).**

## 4. Independent probes (this reviewer, fresh copy, not suite tests)

Script `/tmp/g3a-delta2/probe_c6.py` (scratch, not in the group dir).
All three passed:

- **Probe 1 — the delta reviewer's probe, verbatim:** connect →
  revoke (`is_connected` False, listing empty) → reconnect with a
  token response containing only `access_token` → `finish_connect`
  raises `provider_error`; `list_connections` `[]`; `is_connected()`
  False; resolved refresh value `""`; `take_access_token()` is `None`
  (no token parked). **PASS.**
- **Probe 2 — no-surrogate edge:** fresh connect (never connected
  before) with a token response containing no `refresh_token` →
  raises `provider_error`, no record, no parked token. **PASS.** (This
  is the case the old `has()` check would also have caught — key
  absent — so it is a regression guard for the new branch, not the
  defect itself.)
- **Probe 3 — happy path intact:** revoke → reconnect **with** a fresh
  `refresh_token` → reconnects normally, `list_connections` shows
  `gmail`, `is_connected()` True. **PASS.** The fix does not break
  legitimate reconnects.

## 5. Negative control — the new test actually bites

In a scratch copy only (`/tmp/g3a-delta2-neg`, deleted afterwards; the
group dir was never touched by this check), I reverted the fix —
restoring the old `elif not self.vault.has(user_id,
"google.refresh_token"):` line — and ran the new test alone:

- Result: **FAILED — `Failed: DID NOT RAISE ConnectorError`**
  (`tests/test_g3a_connectors.py:625`), exit 1.

This is exactly the failure the fix-round-2 implementer claims
("DID NOT RAISE"), reproduced independently. The test fails on the
defective code and passes only because of the fix. **Verified.**
(The implementer's leftover `/tmp/g3a-fix2-fresh` copy is in the same
reverted state — 46 tests, old `oauth.py` — consistent with it being
their negative-control scratch; it is not group-dir state and I did
not rely on it.)

## 6. No-regression / scope checks

- **Full suite from fresh copy: 46 passed, 0 failed** (§1). The 45
  prior tests all still pass; the one addition is the new C6 test.
- **Nothing else in candidate code changed vs the first delta
  review's state.** Evidence: (a) `diff -rq` between
  `/tmp/g3a-fix-fresh` (the fix-round-1 fresh copy: 45 tests, all
  C1–C5 fixes in place, `oauth.py` still carrying the old `has()`
  line) and the group dir shows only `README.md`, `REPORT.md`,
  `oauth.py`, `tests/test_g3a_connectors.py` differing, plus
  `REVIEW-DELTA.md` added — i.e. across both fix rounds combined,
  candidate code changed only in `oauth.py` (round 2) and no other
  candidate file; (b) mtimes corroborate: every other candidate file
  is dated 00:42 (fix round 1), only `oauth.py` (00:45:37) and the
  test file (00:45:32) are dated 00:45 (fix round 2); `vault.py`
  dated 00:38, untouched by either round. The `README.md`/`REPORT.md`
  differences vs that baseline are the already-verified fix-round-1
  doc updates (§8) plus §9 (this round).
- **REPORT.md updated append-only for round 2.** `diff` between
  `/tmp/g3a-fix2-fresh/REPORT.md` (which already contains §8, i.e.
  the delta-review state) and the current `REPORT.md` shows a pure
  addition: `245a246,299` — §9 only. §3's 45-test counts are left
  as-is and §9 states they "are pre-round-2 and are superseded by
  this section for the total" (now 46). **Verified.**
- **C1–C5 and m1–m12 stand as verified in REVIEW-DELTA.md.** No
  candidate file behind them changed in round 2 (only `oauth.py`
  changed, and only in the C6 fallback block — the `diff` of
  `oauth.py` vs the delta-review state is exactly the 3-line
  `elif has(...)` → 9-line resolve-and-nonempty block, lines
  260–268; the form-encoded exchange, state handling, and GitHub
  branch are untouched). The 45 prior tests passing again confirms
  no regression.
- **`delete_event` non-idempotency decision stands as accepted**
  (REVIEW-DELTA.md §4); untouched by round 2.

## 7. Hygiene / de-link / cleanliness (re-verified)

- **Group dir:** exactly **22 files** (21 at delta review +
  `REVIEW-DELTA.md`); 0 `__pycache__` / `.pytest_cache` / `*.pyc`
  artefacts. This review ran the suite only from `/tmp/g3a-delta2`
  (and the negative control from `/tmp/g3a-delta2-neg`, since
  deleted); the group dir is clean after this review (re-checked:
  0 artefacts, 22 files). The only file this review adds to the
  group dir is `REVIEW-DELTA2.md` (this file).
- **Vault de-link:** copy md5 `e9b99161f3cd7f14a3aa6d175f05c673` =
  W23 source md5; `cmp` reports **IDENTICAL**; inodes differ
  (source `5191725`, copy `5424543`); **0** hardlinked files in the
  group dir; W23 source mtime unchanged.
- **No plaintext credentials:** grep over `candidate/` + `tests/`
  for `ghp_`/`gho_`/`ya29.`/`AIza`/`xox[baprs]-`/`password=`/`api_key=`
  literals → **0 hits**. (The `sk-` substring in `guard.py` is the
  word "ask" — one hit, false positive, as at delta review.)
- **No live writes:** no live paths, PIDs, or restart commands in
  the build; nothing outside the group dir was touched by the fix
  round as far as the group dir shows, and this review wrote only
  `REVIEW-DELTA2.md` into the group dir plus scratch in `/tmp`.
- **No claim depends on a failed command:** the fresh suite run
  passed (46/46, exit 0); every probe in §4 returned a definitive
  result; the one "failure" observed is the negative control in §5
  failing as it must — a successful control, not a failed
  verification step. The implementer's one failed exec (first-draft
  test, "DID NOT RAISE") is accounted for: the stub serves the first
  matching route, the test was fixed (fresh stub), not the code.

## 8. Claim classification (fix-round-2 claims in REPORT §9)

| Fix-round-2 claim | Class | Basis |
|---|---|---|
| C6/d1 fixed: fallback resolves stored refresh via surrogate + requires non-empty; empty/`None`/no-surrogate raises `provider_error`, no connection recorded | **Verified** | Code read (§2) + test + probes 1–2 (§3–§4). |
| Raise happens before access-token parking, so no token left parked | **Verified** | Code order + `take_access_token() is None` assertions in test and probe 1 (§2–§4). |
| New test reproduces the delta reviewer's probe exactly | **Verified** | Test read line-by-line against REVIEW-DELTA.md §5 probe (§3); passes in fresh copy. |
| Test bites: fails on old `vault.has()` line with "DID NOT RAISE" | **Verified** | Independent negative control reproduces exactly that failure (§5). |
| `vault.py` NOT touched; md5 as above | **Verified** | md5 + `cmp` + inodes (§2, §7). |
| Candidate code contains zero `.has()` call sites | **Verified** | Grep over `candidate/` returns nothing (§2). |
| Suite now 46 passed, 0 failed from a fresh copy | **Verified** | This reviewer's own fresh-copy run: 46 passed, 0 failed, exit 0 (§1). |
| `py_compile` clean | **Verified** | Run in the fresh copy (§1). |
| Nothing else touched; C1, C3, C4, C5, m1–m12 as verified in REVIEW-DELTA.md | **Verified** | Diff + mtimes (§6); 45 prior tests re-pass. |
| REPORT §9 appended; §3 45-test counts left as-is, superseded by §9 for the total (46) | **Verified** | Pure-addition diff (§6). |
| First-draft test failure explained (stub first-match route; test fixed, not code) | **Verified** | Test comment + negative-control behaviour; consistent with StubTransport semantics. |

## 9. Gaps

G-1…G-8 stand exactly as in REPORT §5 and REVIEW-DELTA.md §8 (live
provider proof, live §36/multi-user, gateway wiring, attachment
download, Google verification, vault delete, draft-first send,
approval→grant loop). Nothing in this delta-2 review claims live
proof, and nothing in fix round 2 added a live claim. C6 was a
candidate-level fix and is now closed.

## 10. Non-blocking note (not a condition, not a defect)

- **README.md line 27 still says "45 pytest tests"** — stale by one
  after round 2 (the suite is now 46). REPORT §9 handles the total
  correctly; the README line is a trivial doc staleness, not a claim
  about behaviour, and does not block PASS. Worth a one-word touch-up
  whenever the README is next edited.

---

**Final verdict: PASS (clean)** — condition C6 (d1) is closed and
verified by code read, suite test, independent probes, and negative
control; 46/46 green from a fresh copy; no regressions; no new
defects; no conditions remain. G3a is the first group to reach clean
PASS (candidate-only; live gaps G-1…G-8 remain as named).
