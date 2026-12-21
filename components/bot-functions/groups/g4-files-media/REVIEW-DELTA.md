# G4 — Files, media, knowledge — DELTA REVIEW (fix-round verification)

**Reviewer:** independent delta reviewer (did not build this, did not run the
fix round). **Date:** 2026-11-11 ~03:00 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`,
candidate only. Read-only: nothing in the group dir was modified by this
review (the only write is this file itself, as tasked).
**Verdict: CONDITIONAL PASS** — every condition from the original review
(D1–D5 + minors D6–D10) is verified fixed, and the suite re-runs 78/78 from
a fresh copy. One new minor defect remains (N1, below): `tools.notes_append`
with `provider='google_drive'` raises a raw `AttributeError` instead of a
clean refusal. It is small and quick, but it is reachable through the
documented 15-tool surface, so it is a named condition rather than a
footnote. Fix it (or explicitly accept it) and this is a clean PASS.
No live deploy is claimed or implied by this verdict.

## 1. Test re-run (reviewer, fresh copy)

`/tmp` was 99% full (512M tmpfs, 7.3M free) at review time, so the fresh
copy went to workspace scratch instead — no other agent's `/tmp` dirs
were touched:

```
rm -rf ~/workspace/.tmp-g4-delta && cp -r <group dir> ~/workspace/.tmp-g4-delta
cd ~/workspace/.tmp-g4-delta && python3 -m pytest tests/ -q
78 passed in 2.00s
```

**Verified.** Same 78/78 as REPORT.md's fix-round claim, from a fresh copy,
no network, no keys. Per-file counts match the fix-round table exactly:

| File | REPORT (fix round) says | Actual `def test_` count | Result |
|---|---|---|---|
| `tests/test_files.py` | 15 | 15 | ✓ |
| `tests/test_connectors.py` | 23 | 23 | ✓ |
| `tests/test_media.py` | 19 | 19 | ✓ |
| `tests/test_meetings.py` | 13 | 13 | ✓ |
| `tests/test_tools.py` | 8 | 8 | ✓ |
| **Total** | **78** | **78** | ✓ |

28 new tests by name (13 connectors, 5 files, 6 media, 2 meetings, 2 tools)
= 78 − 50, as claimed. `py_compile` clean on all candidate + test files
(run in the fresh copy). The implementer's "78/78 from the group dir
itself" claim was not re-run by this reviewer (task: never run the suite
against the group dir); the fresh-copy run is the verification.

## 2. G3a md5 re-check (current files, reviewer-measured)

| File | REPORT fix-round "end" | Current (reviewer) | Match |
|---|---|---|---|
| `g3a/INTERFACE.md` | `34116afe9454a61bb41e1f5ef200ddcc` | `34116afe9454a61bb41e1f5ef200ddcc` | ✓ |
| `g3a/.../connectors/base.py` | `7323c7b5b5d2f5fe8dd400f2d5cbe065` (unchanged) | `7323c7b5b5d2f5fe8dd400f2d5cbe065` | ✓ |
| `g3a/.../connectors/http.py` | `f0efaedcf3cad80ab98304a81326a2b8` (unchanged) | `f0efaedcf3cad80ab98304a81326a2b8` | ✓ |
| `g3a/.../connectors/registry.py` | `a20a85085d7e3621d22e0a6eb929f439` | `a20a85085d7e3621d22e0a6eb929f439` | ✓ |
| `g3a/.../connectors/errors.py` | `4e6c33c25bcb417788558f9722d4192f` (unchanged) | `4e6c33c25bcb417788558f9722d4192f` | ✓ |
| `g3a/.../connectors/guard.py` | `c26f03b911c5c8ce429b1bdd8abc028a` (unchanged) | `c26f03b911c5c8ce429b1bdd8abc028a` | ✓ |

The two mid-round-changed files (INTERFACE.md, registry.py) match the
fix-round "end" values, i.e. the current G3a tree is the clean-PASS final
state the fix round adapted to — no later G3a edit has moved them. (G3a's
fix round 2 touched only `oauth.py` + its test, per the task; INTERFACE.md
/ registry.py are untouched since.)

## 3. Per-condition verdicts

Levels: **Verified** / **Partially Verified** / **Inferred** / **Unknown**.

### D1 — Canonical interface adaptation (condition 1) — FIXED, Verified

- Decision recorded and the old claim withdrawn: rewritten
  `docs/CONNECTOR-CONTRACT.md` states G3a v1 is canonical, calls the
  pre-fix "only the import path changes" claim FALSE, and carries the
  full per-dimension adaptation table. `docs/DESIGN.md` likewise updated
  (canonical, old interface gone). No stale "G3a must adopt" claim
  remains outside the append-only original REPORT section (which the fix
  section explicitly withdraws).
- `g3a_compat.py` read in full and compared against the CURRENT G3a
  files (`base.py`, `http.py`, `errors.py`, `guard.py`, `registry.py`,
  INTERFACE.md v1): it is a faithful local implementation — same class
  names, signatures, error codes, transport and guard semantics.
  Verified point by point: `validate_user_id` (same refusal set,
  strip, >128), `ConnectorContext(user_id, vault, transport,
  guard=None, token_cache={})` with `__post_init__` validation,
  `HttpResponse` (`.status/.json()/.text()`), `request(..., body,
  timeout) -> HttpResponse`, errors RETURNED not raised,
  `StubTransport` first-prefix match with REDACTED `Authorization`,
  `refresh_google_access_token` (form-encoded, `selena-app`
  client id/secret, `google.refresh_token`, 60 s skew, one refresh +
  one retry on 401, shared `ctx.token_cache`), `BaseConnector`
  (`is_connected` requires non-empty resolved values,
  `_request` surrogate refusal in body AND URL, `_check` 404/403+429/
  rate-limit branches, `_require_write_allowed`), `GoogleApiConnector`,
  guard (`ALWAYS_ASK_ACTIONS`, `Grant`/`GrantStore`/`DefaultGuard`,
  wildcard-owner rule, fail-closed decide, G-8 note). The only
  differences from G3a are the three documented deviations, each
  judged below.
- Connectors subclass `BaseConnector` / `GoogleApiConnector`
  (`google_drive.py`, `google_docs.py`, `notion.py` read in full).
  `required_vault_names` present in all three
  (`google.refresh_token` ×2, `notion.token`); grep for the old
  `credential_names` attribute across `candidate/` + `tests/`: **none**.
  Old undotted vault names (`google_refresh_token`,
  `google_oauth_client_*`, `notion_token`): **none** outside
  historical mentions.
- Registry: canonical never-raising JSON `dispatch` + 17
  `TOOL_DEFINITIONS` (counted by import probe: 17; drive 6, docs 5,
  notion 6; `upload_bytes` correctly has no dispatch entry). Dispatch
  shape matches G3a's own (`_ok` / `tool_error`, `ConnectorError` →
  `as_dict()`, generic `Exception` → `provider_error` JSON; G4's
  generic message is even safer — no exception type name, unlike
  G3a's). `get_connector` kept as a raising helper — documented, and
  the agent surface is `dispatch`. Acceptable residual.
- All 7 G4 writes guard-gated — verified in code: Drive
  `create`/`delete`/`upload_bytes`, Docs `create`/`update`, Notion
  `create`/`update` each call `_require_write_allowed` first; no guard
  ⇒ denied. Tests cover no-guard deny, wrong-destination deny, scoped
  allow (connectors + tools surface).
- Recorded deviations, judged:
  1. `ALWAYS_ASK_ACTIONS` = G3a's 4 + G4's 7 — verified in code (11
     actions); merge into canonical `guard.py` at integration is a
     named residual, not a divergence in semantics. **Accepted.**
  2. Multipart upload via raw `ctx.transport.request` (`_raw_request`)
     — verified in code: same rules as `_request` (connected check,
     merged auth headers, one refresh + one retry on 401). **Accepted.**
  3. `ConnectorItem` dataclass retained — verified: `dispatch`
     serialises via `asdict`; no credential fields. **Accepted**
     (one `asdict` call at integration if strict dicts are wanted).
- Mid-round bug re-check (reviewer probe, fresh copy): for users with
  NO credentials, `is_connected()` is `False` for all three connectors
  (Notion, Drive, Docs); `get_connector("notion", ctx)` raises
  `NotConnected` (code `not_connected`); after storing
  `notion.token`, Notion reports connected. The bug is fixed, and
  `test_unconnected_user_not_connected` covers it.

### D2 — Rename/move collision (condition 2) — FIXED, Verified

- `organize.py` `_check_collision` refuses when the destination exists
  on disk OR another index entry holds that (folder, name); same-name
  rename is a no-op (early return in `rename`); same-folder move is a
  no-op via the realpath-equality branch in `_check_collision`.
- Reviewer replay of the original probe (fresh copy, independent
  script): rename `a.txt`→`b.txt` → `Refused`; `b.txt` still holds
  `b"BBB"`; exactly one index entry named `b.txt`. Move `a.txt` into
  `sub/` (occupied) → `Refused`; `sub/a.txt` keeps its bytes.
  Same-name rename returns the entry unchanged.
- Tests `test_rename_onto_existing_name_is_refused`,
  `test_move_onto_existing_name_is_refused`,
  `test_rename_to_same_name_is_noop` exist and pass.

### D3 — HMAC key persistence (condition 3) — FIXED, Verified

- `share.py` read in full. Precedence implemented exactly as claimed:
  explicit `hmac_key` arg (32-byte validated) > `$SELENA_SHARE_HMAC_KEY`
  (hex or base64, decoded by `_decode_key`) > key file
  `library/.shares-hmac-key`. Key file created once with `O_EXCL`,
  mode `0o600`; concurrent creator re-reads. Corrupt/unreadable key
  file raises `RuntimeError` loudly — no silent fallback.
- Reviewer probe (fresh copy): grant minted by instance 1 verifies in
  instances 2 and 3 over the same workspace; key file exists, 64 hex
  chars = 32 bytes, mode `0600`. Corrupt key file → `RuntimeError`.
- `wiring.py` step 4 documents the persistence + deploy backup duty.
  Test `test_share_grant_verifies_across_instances` exists and passes.

### D4 — Drive `create` with text (condition 4) — FIXED, Verified

- `google_drive.py` `create(title, text=...)` now writes via Docs
  `batchUpdate` `insertText` at index 1 (`_insert_text`, internal step
  of the guarded `google_drive.create` action — one guard decision,
  no double-guard). `pending_text` is gone from code (only two
  historical mentions remain: a comment and the test asserting its
  absence). Docs `create` still writes its text via its own
  single-guarded path (`google_docs.create`; `_create_empty_doc` is an
  internal step, not a call to the guarded Drive `create`).
- Tests `test_drive_create_with_text_writes_it` (asserts the
  batchUpdate body carries the text, no `pending_text`),
  `test_drive_create_without_text_skips_batch_update`,
  `test_docs_create_with_text_writes_it` exist and pass.

### D5 — Notion `create` body (condition 5) — FIXED, Verified (stub-level)

- `notion.py` `create` sends the documented wrapped shape
  `{"title": {"title": [{"text": {"content": title}}]}}` (code read).
- Test `test_notion_create_exact_request_body` asserts the EXACT
  request-body JSON (parent + properties + children paragraphs).
  Live-provider acceptance is still owed (named gap 2) — the report
  says so honestly; the stub proves what we send, not what Notion
  accepts.

### Minors D6–D10 — FIXED, Verified

| Minor | Check (reviewer) |
|---|---|
| D6 stub redaction | `redact_headers` redacts `Authorization` → `[redacted]`; reviewer probe: recorded call shows `[redacted]`. Test exists and passes. |
| D7 write guard | See D1: all 7 writes gated; no-guard deny proven in code + tests. |
| D8 count errors | Original REPORT table untouched (append-only, see §5); the fix section corrects the counts (files 10, media 13, tools 6) — matches the original review. One slip in the fix text itself: see new defect N2 (doc nit, non-blocking). |
| D9 sandbox / refusal set | `sandbox` gone from code (only historical mentions in a comment and the rewritten contract doc). Refusal set is G3a's full set in the context (`__post_init__`), `Library._require_user`, and `tools._require_user` — all via `validate_user_id`. |
| D10a podcast partial manifest | `create_podcast` writes a partial manifest (`"complete": false`, segments-so-far, failed section, error) inside the `except` before re-raising; docstring no longer overclaims. Test exists and passes. |
| D10b Notion `get` docstring | No `/v1/blocks/{id}` fallback claim remains in `notion.py`. |
| D10c glossary ordering | `_apply_glossary` applied BEFORE chunking in BOTH translators (code read). Test `test_translate_glossary_wins_over_phrase_table` passes. |
| D10d decision+commitment | Rule-based extractor records BOTH for a line carrying both (code read: decision appended, then falls through to the person-commit branch). Test passes. |
| D10e full-quote check | `_checked_quote` checks the FULL quote verbatim (`q in full_text`); truncation to 160 is display-only. Test with forged long quote passes. |
| D10f Drive apostrophe | `_escape_query` escapes `\` then `'` (code read). Test passes. |
| D10g Docs shared client/cache | `GoogleDocsConnector.__init__` creates one `self._drive`, reused by `search`/`create`; token via shared `ctx.token_cache`. Test `test_docs_search_shares_one_token_refresh` passes. |
| D10h real media clients | Image/audio clients speak through shared `ctx.transport` (code read); LibreTranslate takes an optional transport (raw-urllib fallback only when constructed without one — documented). Stub-transport tests for b64_json, URL fallback, error statuses, exact bodies exist and pass. |
| D10i flock locking | `library_lock` (flock on `library/.lock`, same host) serialises mutating ops; `_locked()` drops the index/shares cache so writes re-read fresh inside the lock. 10-thread concurrent-register test passes (10 entries, none lost). |

## 4. Gaps 8–13 — completeness and honesty

| Gap | Judgement |
|---|---|
| 8. Interface divergence (D1) — resolved, swap residual | Honest. Compat layer + import-swap plan + guard-merge residual all recorded in `g3a_compat.py`, the contract doc, and REPORT. |
| 9. HMAC persistence (D3) — defined | Honest. Key file + env + explicit arg; deploy-backup residual recorded in `wiring.py` step 4. |
| 10. Body-shape verification — exact-body tests; live proof owed | Honest. Notion/refresh/image/audio/TTS/translate bodies asserted; gap 2 (live proof) still open. |
| 11. Concurrency — same-host flock; multi-host out of scope | Honest. `library_lock` docstring + `wiring.py` step 9 state the multi-host limit. |
| 12. Real media clients — now stub-tested; live proof owed | Honest. Same live-proof residual as gap 10. |
| 13. Approval→grant redemption (inherited G3a G-8) | Honest. Recorded in `g3a_compat.py` (`DefaultGuard` docstring), `wiring.py` step 8, and REPORT. Writes are deny-only until the gateway builds the loop — stated, not hidden. |

Gap list is now complete against the original review's §5 (G-a…G-e all
covered) plus the inherited G-8. No gap is asserted away that the code
does not support. Remaining residuals are all deploy-time or live-proof
items, none of them claimed as done.

## 5. REPORT.md append-only — Verified

Original sections (lines 1–200: claim classification, what was built,
tests table, de-link proof, gaps 1–7, research, "For the reviewer") are
intact — the original §Tests table still reads 11/10/11/11/7 (the errors
D8 identified), and the original gap-1 text still reads "G3a must
adopt/re-export it… only the import path" at line ~155. The fix round
is a single appended section (line 202, `# FIX ROUND — …`) that
explicitly withdraws that claim. Nothing in the original history was
rewritten. (The one textual slip is inside the appended section itself
— see N2.)

## 6. Hygiene — Verified

- No live writes / deploys / restarts: everything built lives under
  the group dir; no deploy script, service file, or `.tsx`; the only
  path outside the group dir referenced is the production default
  `home_root="/srv/selena-users"` (a default, not a write). Tests run
  in `tmp_path` only. (A negative cannot be proven from inside the
  repo; nothing in the tree contradicts the claim.)
- No files outside the group dir were created by the fix round as far
  as inspectable; this review ran its suite and probes only in its own
  scratch (`~/workspace/.tmp-g4-delta`, removed afterwards) and one
  throwaway probe script in `/tmp` (removed afterwards).
- De-link intact, checked in the GROUP dir itself (not the copy):
  `vault.py` inode 5423304, nlink 1, md5
  `e9b99161f3cd7f14a3aa6d175f05c673` (matches the W23 source md5 cited
  by G3a); `workspace.py` inode 5423303, nlink 1, md5
  `488c5b15e9fc7308a542ffe4627cd693`. `find … -links +1` over the group
  dir: 0 hardlinked files.
- No plaintext credentials: grep for key/token/password patterns over
  `candidate/` + `docs/` finds nothing except test fixtures and
  vault-name strings. (A `.pytest_cache` dir exists in the group dir
  from the fix round running pytest there — harmless, inside the group
  dir.)
- No claim depends on a failed command: every command this review ran
  succeeded; the only failure was the reviewer's own first probe
  script (missing `mkdir` for the workspace root), fixed in the probe
  itself, not in the candidate.

## 7. New defects found by this delta review

### N1 — `tools.notes_append` on `google_drive` raises raw `AttributeError` (minor, REMAINING CONDITION)

`GoogleDriveConnector` has no `update` method (correctly — Drive files
are not Docs; dispatch has no `google_drive.update` entry), but
`tools.notes_append` calls `conn.update(provider_id, text=text)` for
ANY provider. Reviewer probe (fresh copy): `notes_append('alice',
provider='google_drive', ...)` → `AttributeError:
'GoogleDriveConnector' object has no attribute 'update'`. The
15-tool `TOOL_DEFS` advertises `notes.append` with
`provider: google_drive|google_docs|notion`, so the crash is reachable
through the documented tool surface, and it escapes as an untyped
exception rather than a `ConnectorError`. **Fix:** refuse cleanly
(`ConnectorError("invalid_args", …)` for providers without `update`,
or map a Google-Doc Drive file to the Docs append) + a test.
Pre-existing shape (not a fix-round regression), but it is a real
defect in the shipped surface and was not listed in the original
review — hence the remaining condition.

### N2 — Fix-round D8 line misstates the pre-fix connectors count (doc nit, NON-BLOCKING)

The appended D8 paragraph says "connectors 11→(see below)"; the
original table said connectors **10**, the original review confirmed
10, and the appended per-file table itself says 23 = 10 original + 13
new. Correct the "11" to "10" in the same pass as N1. (Meetings 11 was
right; files 10 / media 13 / tools 6 corrections are right.)

## 8. Claim classification (fix-round claims, reviewer-assessed)

| Fix-round claim | Level | Basis |
|---|---|---|
| D1 adapted to canonical G3a v1 (compat faithful, swap import-only) | **Verified** | Full code read vs current G3a files + md5 re-check + probes |
| D2 rename/move refuse on collision; same-name no-op | **Verified** | Code read + reviewer replay of the original probe |
| D3 HMAC key persisted; cross-instance grant verifies; corrupt file fails loudly | **Verified** | Code read + reviewer probe (3 instances, 0600, corrupt → RuntimeError) |
| D4 Drive create writes text via Docs batchUpdate; `pending_text` gone | **Verified** | Code read + exact-body tests |
| D5 Notion create body is the documented wrapped shape | **Verified** (stub-level) | Code read + exact-body test; live acceptance still Unknown (gap 2) |
| Minors D6–D10 fixed | **Verified** | Code read + probes + named tests, each item checked |
| Gaps 8–13 complete and honest | **Verified** | Each gap traced to code/docs; residuals named, none claimed done |
| Suite 78 passed (50 + 28), per-file 15/23/19/13/8 | **Verified** | Fresh-copy re-run by reviewer: 78 passed in 2.00s |
| `py_compile` clean; no network, no keys | **Verified** | Re-run in fresh copy |
| REPORT append-only; G3a md5s as recorded | **Verified** | Structure read + md5 re-measurement |
| De-link intact; vault md5 `e9b99161…`; 0 hardlinked files | **Verified** | Stat/md5/find in the group dir itself |
| Live-provider behaviour (Drive/Docs/Notion/image/audio/translation) | **Unknown** | No live call made; correctly named as gap 2, not claimed |

## 9. Conditions for lifting CONDITIONAL PASS

1. **N1:** `notes.append` with `google_drive` fails cleanly as a
   `ConnectorError` (or is mapped to a defined append path) + a test
   covering it. (Minor; the dispatch surface is already consistent
   — it has no `google_drive.update` entry.)
2. **N2 (nit, same pass):** correct "connectors 11" → "10" in the
   appended D8 paragraph.

Everything from the original review (D1–D5, D6–D10, gaps 8–13) is
closed and verified. Live-provider proof (gap 2), the approval→grant
redemption loop (gap 13 / G3a G-8), and multi-host writers (gap 11)
remain open as named, honestly-recorded gaps — they are deploy/live
work, not conditions on this candidate.
