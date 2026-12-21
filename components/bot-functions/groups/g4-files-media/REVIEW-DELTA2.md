# G4 — Files, media, knowledge — DELTA REVIEW 2 (fix-round-2 verification)

**Reviewer:** independent delta re-reviewer (did not build this, did not run
either fix round). **Date:** 2026-11-11 ~05:00 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`,
candidate only. Read-only: nothing in the group dir was modified by this
review except this file itself, as tasked. The suite was never run against
the group dir; all runs and probes used fresh workspace scratch copies,
removed afterwards.
**Verdict: clean PASS** — both remaining items from the first delta review
(N1 + N2) are verified fixed, the suite re-runs 79/79 from a fresh copy,
the negative control proves the new test genuinely guards the fix, and
nothing else regressed. G4 is the third group to reach clean PASS.
No live deploy is claimed or implied by this verdict.

## 1. Test re-run (reviewer, fresh copy)

`/tmp` was 100% full at review time (512M tmpfs, 4.6M free), so — as the
fix round did — the fresh copy went to workspace scratch. No other
agent's `/tmp` dirs were touched:

```
rm -rf ~/workspace/.tmp-g4-delta2 && cp -r <group dir> ~/workspace/.tmp-g4-delta2
cd ~/workspace/.tmp-g4-delta2 && python3 -m pytest tests/ -q
79 passed in 1.97s
```

**Verified.** 79/79 = the delta reviewer's 78/78 + 1 new test, matching
the fix-round-2 claim (its 2.12s vs this run's 1.97s is run-to-run
variance, not a discrepancy). No network, no keys. Per-file counts
match the fix-round-2 table exactly:

| File | Fix round 2 says | Actual `def test_` count | Result |
|---|---|---|---|
| `tests/test_files.py` | 15 | 15 | ✓ |
| `tests/test_connectors.py` | 23 | 23 | ✓ |
| `tests/test_media.py` | 19 | 19 | ✓ |
| `tests/test_meetings.py` | 13 | 13 | ✓ |
| `tests/test_tools.py` | 9 (was 8) | 9 | ✓ |
| **Total** | **79** | **79** | ✓ |

`py_compile` clean on both edited files (`candidate/hermes/g4/tools.py`,
`tests/test_tools.py`), run in the fresh copy.

## 2. N1 — `tools.notes_append` on `google_drive` — FIXED, Verified

### Code read

`candidate/hermes/g4/tools.py:160-174` (`notes_append`):

```python
ctx = _notes_ctx(user_id, vault, transport, guard=guard)
conn = get_connector(provider, ctx)
if not hasattr(conn, "update"):
    raise ConnectorError(
        "invalid_args",
        f"notes.append is not supported for provider '{provider}': "
        "append works for google_docs and notion only.")
return conn.update(provider_id, text=text).__dict__
```

- The guard runs **before any provider call** (immediately after
  `get_connector`, before `conn.update`).
- For `provider='google_drive'` the rendered message is exactly
  `"notes.append is not supported for provider 'google_drive': append
  works for google_docs and notion only."` — byte-identical to the
  message the task specified (verified by the probe below, not just
  by reading the f-string).
- **No fake append path was added:** `GoogleDriveConnector` still has
  no `update` method (grep: `def update` exists only in
  `google_docs.py:118` and `notion.py:139`); dispatch has no
  `google_drive.update` entry (the only `google_drive.update` hit in
  the tree is the guard's own comment); `google_docs` and `notion`
  `update` implementations are untouched (their mtimes are the
  fix-round-1 times, 00:46, not this round's 00:49).

### Reviewer reproduction of the original defect (fresh copy, independent probe)

With a connected Google user (`google.refresh_token` in the vault),
calling `tools.notes_append("alice", provider="google_drive",
provider_id="doc1", text="more", vault=vault, transport=StubTransport())`:

```
ConnectorError code=invalid_args
  msg="notes.append is not supported for provider 'google_drive': append works for google_docs and notion only."
  calls=0
```

Clean `ConnectorError("invalid_args")`, exact message, **zero recorded
transport calls** (refused before any provider touch), no raw
`AttributeError`. This reproduces the delta review's probe scenario
and shows the opposite outcome.

### New test

`tests/test_tools.py:100` `test_notes_append_drive_refuses_cleanly`
asserts exactly this: connected Google user, `pytest.raises
(ConnectorError)`, `exc.value.code == "invalid_args"`, `not t.recorded`.
It passes in the fresh-copy suite run.

### Negative control (scratch copy only, never the group dir)

In a second scratch copy (`~/workspace/.tmp-g4-delta2-neg`), the
`hasattr` guard block was removed from `tools.py` and nothing else
was touched:

```
python3 -m pytest tests/test_tools.py::test_notes_append_drive_refuses_cleanly -q
FAILED — AttributeError: 'GoogleDriveConnector' object has no attribute 'update'
  candidate/hermes/g4/tools.py:164: AttributeError
1 failed in 0.21s
python3 -m pytest tests/ -q
1 failed, 78 passed in 1.62s
```

The new test FAILS with the **original** `AttributeError` at the
original call site when the guard is gone, and the rest of the suite
is unaffected (78 passed). The test genuinely guards the fix; it is
not a tautology. The group dir was not modified by this control —
verified afterwards: group-dir `tools.py` still contains the guard
(md5 identical to the reviewed fresh copy's).

### No regression in the other append paths (fresh copy, independent probe)

Same probe script, with guard grants via `GrantStore`/`DefaultGuard`
and stub routes (incl. the OAuth token route + `selena-app` client
id/secret for Google):

- `google_docs` append: OK — `provider_id=doc1`, 4 recorded calls
  (token refresh + GET doc + batchUpdate + GET doc).
- `notion` append: OK — `provider_id=pg1`, 2 recorded calls
  (PATCH children + GET page).

Both real `update` paths still work through the tool surface after
the guard was added. (An earlier probe draft failed twice on the
reviewer's own stub setup — first missing the token-refresh route,
then missing `documentId` in the GET doc payload — both fixed in the
probe, not in the candidate; the candidate was never edited.)

## 3. N2 — D8 paragraph connectors count — FIXED, Verified

The appended fix-round D8 paragraph (REPORT.md:339-341) now reads:

> actual pre-fix counts were files **10** (not 11), media **13**
> (not 11), tools **6** (not 7); connectors **10** (not 11) and
> meetings 11 were right; total 50 was right.

"connectors **10**" — the correction the delta review asked for. The
only remaining "connectors 11" string in REPORT.md is at line 477,
inside the fix-round-2 section itself, where it *quotes the old error*
("The fix-round D8 paragraph said 'connectors 11→(see below)'") —
a historical description of what was wrong, not a live claim.

## 4. REPORT.md append-only — Verified

- Original §Tests table intact (lines 124–128): still reads
  11/10/11/11/7 — the errors D8 identified, uncorrected in place,
  exactly as the append-only rule requires.
- Original sections (lines 1–200) intact; fix round 1 begins at
  line 202 (`# FIX ROUND — …`); fix round 2 is a further appended
  section at the end (REPORT.md is now 521 lines). The N2 correction
  is inside the fix-round-1 appended section, as the fix-round-2
  report states — no original-section text was rewritten.
- The fix-round-2 section's own claims check out against this
  review: 79/79 fresh-copy run (see §1), per-file counts (§1),
  negative-control claim (§2), files-changed table (see §5).

## 5. Only three files changed in this round — Verified

`find` mtimes in the group dir: every candidate/doc/test file other
than the three below carries the fix-round-1 timestamps (00:45–00:46
EET); only these three carry the fix-round-2 timestamp (00:49 EET):

| File | Change in this round |
|---|---|
| `candidate/hermes/g4/tools.py` | `notes_append` guard (N1) |
| `tests/test_tools.py` | +1 test (N1) |
| `REPORT.md` | Appended fix-round-2 section + N2 correction |

(REVIEW-DELTA.md at 00:48 is the first delta review itself, not an
implementer edit. The `find -newer REVIEW.md` listing is not usable
as evidence here — REVIEW.md predates the fix rounds — so mtimes
above are the check.)

## 6. D1–D5, D6–D10, gaps 8–13 — no regression, Verified

- The full suite re-run (79/79, §1) includes every named test the
  first delta review relied on: rename/move collision refusal and
  same-name no-op (D2), cross-instance grant verify / key-file 0600
  (D3), Drive/Docs create-with-text exact bodies (D4),
  Notion create exact body (D5), stub redaction (D6), guard
  deny/allow (D7), podcast partial manifest, glossary-before-chunking,
  decision+commitment, forged-quote strip, apostrophe escape, shared
  token cache, 10-thread concurrent registers (D10a–i). All pass.
- Spot greps confirm the fix-round-1 code is still in place:
  `organize.py` `_check_collision`, `share.py`
  `library/.shares-hmac-key`, Drive `create` via Docs `batchUpdate`
  (no `pending_text` in live code — only the two historical mentions
  the delta review already recorded), no `credential_names`, no live
  `sandbox` flag.
- G3a interface files have not moved since the delta review:
  `groups/g3a-connectors/INTERFACE.md` md5 still
  `34116afe9454a61bb41e1f5ef200ddcc` and `connectors/registry.py` md5
  still `a20a85085d7e3621d22e0a6eb929f439` (the delta review's "end"
  values) — the D1 adaptation target is unchanged.
- The still-open items from the first delta review remain open and
  honestly recorded, unchanged: live-provider proof (gap 2),
  approval→grant redemption loop (gap 13 / G3a G-8), multi-host
  writers (gap 11 residual). They are deploy/live work, not
  conditions on this candidate, and nothing in this round claims
  them done.

## 7. Hygiene — Verified

- No live writes / deploys / restarts: everything lives under the
  group dir; no deploy script, service file, or `.tsx` added in this
  round (only the three files in §5 changed).
- No files were created outside the group dir by this review except
  its own scratch copies (`~/workspace/.tmp-g4-delta2`,
  `~/workspace/.tmp-g4-delta2-neg`, and one throwaway probe script
  in `/tmp` — all removed afterwards; `ls` confirms no `tmp-g4*`
  remains under `~/workspace/`).
- De-link intact, checked in the GROUP dir itself (not the copy):
  `vault.py` inode 5423304, nlink 1, md5
  `e9b99161f3cd7f14a3aa6d175f05c673` (matches the W23 source md5
  cited by G3a and the first delta review); `workspace.py` inode
  5423303, nlink 1, md5 `488c5b15e9fc7308a542ffe4627cd693`.
  `find … -links +1` over the group dir: 0 hardlinked files.
- No plaintext credentials: grep over the two edited files for
  key/token/password patterns finds nothing except test fixtures
  (`refresh_abc`, `tok_notion`) and vault-name strings. No real key,
  password, or Bearer token in code/docs/tests.
- No claim in this review depends on a failed command: every command
  run succeeded; the only failures were the reviewer's own probe
  drafts (missing stub routes, §2) and the intentional negative
  control (§2), both fixed/expected in the probe, not the candidate.
- The implementer's "78/78 from the group dir itself" style claim
  does not apply here: fix round 2 explicitly did NOT run the suite
  against the group dir (fresh copy only), and neither did this
  reviewer — consistent with the task.

## 8. New defects found by this delta re-review

**None.** No new defect was found. N1 and N2 are both fixed as
claimed, and the checks above found no regression, no scope creep
beyond the three files, and no honesty gap in the fix-round-2
report.

## 9. Claim classification (fix-round-2 claims, reviewer-assessed)

| Fix-round-2 claim | Level | Basis |
|---|---|---|
| N1: `notes_append` on `google_drive` refuses as `ConnectorError("invalid_args")` before any provider call | **Verified** | Code read + independent reviewer probe (exact message, code, 0 calls) |
| N1: no fake append path added; docs/notion paths untouched | **Verified** | No `update` on Drive, no dispatch entry; docs/notion append probed working; mtimes |
| N1: new test asserts code + zero transport calls | **Verified** | Test read + passes in fresh-copy suite |
| N1: negative control — guard removed ⇒ test fails with `AttributeError` | **Verified** | Reviewer ran the control in a scratch copy: 1 failed (`AttributeError`), 78 passed |
| N2: D8 paragraph now reads "connectors **10** (not 11)" | **Verified** | REPORT.md:340 read; original table intact |
| Original REPORT sections untouched (append-only) | **Verified** | Structure read; original table still 11/10/11/11/7 |
| Suite 79 passed (78 + 1), per-file 15/23/19/13/9 | **Verified** | Fresh-copy re-run by reviewer: 79 passed in 1.97s |
| `py_compile` clean on both edited files | **Verified** | Re-run in fresh copy |
| Only three files changed in this round | **Verified** | mtimes (§5) + suite + spot greps |
| D1–D5, D6–D10, gaps 8–13 unregressed | **Verified** | Full suite + G3a md5s + spot greps |
| De-link intact; vault md5 `e9b99161…`; 0 hardlinked files | **Verified** | Stat/md5/find in the group dir itself |
| Live-provider behaviour (Drive/Docs/Notion/image/audio/translation) | **Unknown** | No live call made; correctly named as gap 2, not claimed |

## 10. Conditions

**None.** Both conditions from REVIEW-DELTA.md are closed:

1. **N1** — closed: clean `ConnectorError("invalid_args")` refusal +
   test + proven negative control.
2. **N2** — closed: "connectors 11" corrected to "10" in the appended
   D8 paragraph.

The pre-existing open gaps (live-provider proof, approval→grant
redemption, multi-host writers) remain as named, honestly-recorded
gaps for deploy/live work — they were never conditions on this
candidate and are not re-opened here.
