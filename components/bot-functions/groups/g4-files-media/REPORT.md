# G4 — Files, media, knowledge completion — IMPLEMENTER REPORT

**Group:** G4 (functions 17-missing-part, 18, 19-missing-parts, 20).
**Date:** 2026-11-11 ~03:00 EET. **Candidate only — NOT live.**
No live writes, no deploys, no restarts, no service stops. All work is
inside `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`.
**Reviewer:** independent reviewer to verify after this report — no
PASS is claimed here; evidence only.

## Claim classification (whole report)

| Claim | Level |
|---|---|
| Code built as described, tests 50/50 pass (see §Tests) | Verified (local run, this VM) |
| De-linked copies byte-identical, no shared inodes | Verified (stat, §De-link) |
| Research findings (share-link / connector / meeting / media patterns) | Partially Verified (web sources cited in docs/DESIGN.md; no live provider check) |
| Anything about live Selena/Hermes behaviour | Unknown (not probed; deploy ban stands) |
| Live-provider behaviour of Drive/Docs/Notion/image/audio/translation | Unknown — NAMED GAP, not claimed |

## What was built

Base dir: `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`

### 17 (missing part) — file organization + share-via-links

- `candidate/hermes/g4/files/organize.py` — per-user Library index
  (`library/index.json` in the user's workspace): register, list
  (folder/kind/tag), search (name/tag/folder), move, rename, tag,
  delete, dedupe by sha256. Every path resolved through the Sentinel
  `Workspace`; traversal/`..`/absolute escapes refused as not-found.
  Index writes are atomic (`os.replace` of a temp file).
- `candidate/hermes/g4/files/share.py` — capability-URL shares:
  `secrets.token_urlsafe(32)` token, exactly one file, download-only,
  default expiry 7 days (max 90), optional max downloads, revoke,
  download counting, uniform "not found" for unknown/expired/revoked
  tokens, HMAC-signed 5-minute download grants
  (`<token>.<expiry>.<hmac>`, verified without a DB hit).
- Reused, NOT rebuilt: `candidate/hermes/sentinel/workspace.py` and
  `vault.py` (de-linked copies; see §De-link). Per-user isolation
  itself stays candidate-only.

### 18 — notes connectors (Docs / Drive / Notion)

- `candidate/hermes/g4/connectors/base.py` — **the Shared Connector
  Interface**: `ConnectorContext`, `Connector` ABC, `HttpTransport`
  protocol, `ConnectorItem`, credential resolution at the boundary only.
- `candidate/hermes/g4/connectors/registry.py` — single lookup,
  fail-closed (`Refused` unknown provider, `NotConnected` unconnected user).
- `candidate/hermes/g4/connectors/transports.py` — `UrllibTransport`
  (real, stdlib only, never logs bodies/headers) and `StubTransport`
  (tests, longest-needle route match, call log).
- `candidate/hermes/g4/connectors/google_drive.py` — Drive v3:
  search/list/get/get_text (Docs export + text/* download)/create
  (Google Doc)/upload_bytes (multipart)/delete. Per-user OAuth
  refresh-token grant; access token minted at the boundary, cached
  in-memory until expiry.
- `candidate/hermes/g4/connectors/google_docs.py` — Docs API v1:
  get/get_text (paragraph extraction)/create/update (append via
  batchUpdate insertText); search via Drive, same Google identity.
- `candidate/hermes/g4/connectors/notion.py` — Notion API
  (2022-06-28): search/list/get/get_text/create/update; PAT or OAuth
  token from the vault, Bearer header at the boundary only.
- `docs/CONNECTOR-CONTRACT.md` — alignment contract for G3a.

### 19 (missing parts) — image, audio/podcast, translation

- `candidate/hermes/g4/media/images.py` — OpenAI-compatible
  `POST /v1/images/generations` (b64_json preferred, URL fallback);
  `StubImageProvider` returns a valid 1×1 PNG. Output saved to the
  user's `artifacts/images/` + Library entry (origin `generated`).
- `candidate/hermes/g4/media/audio.py` — OpenAI-compatible
  `POST /v1/audio/speech` (TTS); `StubAudioProvider` synthesises
  silent WAV. Podcast = per-section synth + manifest JSON;
  `render_wav_episode()` concatenates matching WAV segments.
- `candidate/hermes/g4/media/translate.py` — `Translator` interface;
  `StubTranslator` (5-phrase EN↔AR table, everything else marked
  `[stub: untranslated]`); `LibreTranslateTranslator` (real client,
  LibreTranslate-compatible endpoint); sentence-boundary chunking
  (max 4000 chars), glossary substitution, ISO 639-1 validation.
- NOT built, by brief: transcription (G1) and video (live video-forge).

### 20 — meeting summaries

- `candidate/hermes/g4/meetings/summarize.py` — structured summarizer:
  `MeetingSummary` (summary, decisions with rationale + quote, actions
  with single owner + due-only-if-stated + priority + quote +
  confidence, open questions, ambiguities, `needs_review=True`),
  Markdown one-pager, artifact filed to the user's
  `artifacts/meetings/` + Library entry.
  - `RuleBasedExtractor` — deterministic EN + AR patterns; soft phrases
    ("we should") are NOT actions; group owners ("the team") become
    `Unassigned` + an ambiguity; due dates kept as the exact phrase
    stated, never invented; decisions win over group "we will".
  - `ModelExtractor` — injected `complete(prompt) -> JSON` callable;
    schema-validated, every quote checked verbatim against the
    transcript (failed quotes stripped), non-attendee owners flagged,
    invalid JSON falls back to rule-based.

### Tool surface + wiring + Selena contract

- `candidate/hermes/g4/tools.py` — 15 Hermes tools (files ×6, notes ×4,
  media ×4, meetings ×1) with per-call user scoping.
- `candidate/hermes/g4/wiring.py` — deploy-time wiring notes + `G4Config`
  (all providers default stub/offline).
- `candidate/selena/CONTRACTS.md` — Selena-side endpoint contract
  (frontend only; no `.tsx` shipped — Selena is frontend-only, Hermes
  is the backend; the UI is built against this contract elsewhere).

### Docs

- `docs/DESIGN.md` — research basis + layout + honest limitations.
- `docs/CONNECTOR-CONTRACT.md` — G3a alignment contract.
- `candidate/hermes/g4/__init__.py`, `candidate/hermes/g4/errors.py`.

## Tests run (all local, stdlib + pytest 9.2.0, no network, no keys)

```
python3 -m pytest tests/ -q
50 passed in 1.38s
```

| File | Tests | What it proves |
|---|---|---|
| `tests/test_files.py` | 11 | register/list/search/tag, move/rename/delete, dedupe, traversal + other-user refusal, unscoped-user refusal, share create/resolve/revoke, uniform not-found, expiry, max-downloads, grant mint/verify/tamper, share-only-own-file |
| `tests/test_connectors.py` | 10 | registry lists 3 providers, unknown → Refused, unconnected → NotConnected, unscoped → Refused, Notion search/get_text/create, Notion 404 → NotFound, Drive search + text export, Drive token-refresh-once + failure → ProviderError, Docs paragraph extraction, no surrogate/token in returned items |
| `tests/test_media.py` | 11 | stub PNG valid + filed, empty prompt / bad size refused, stub TTS WAV, empty/too-long refused, podcast segments + manifest + WAV render, empty section refused, MP3 render refused (not faked), stub EN↔AR, unknown/same language refused, long-text chunking without truncation, glossary |
| `tests/test_meetings.py` | 11 | transcript parsing, decisions vs actions, soft phrases not actions, group owner → Unassigned + ambiguity, open questions, Arabic extraction, no invented due date, model quote/owner validation, model bad-JSON fallback, artifact written + registered, empty inputs refused |
| `tests/test_tools.py` | 7 | 15 tool defs cover all 4 functions, files round-trip via tools, unscoped user refused, notes tools with stub, media tools with stubs, meetings tool end-to-end |

4 failures occurred during development and were fixed with reasons
recorded in code/tests (stub longest-needle matching; share expiry
floor 1s not 0.01 day; group-subject commitments now detected;
decision-vs-group-"we will" precedence). Final run: 50/50, zero failures.

## De-link proof (hardlink scan)

Plain `cp` (no `--link`) of the two Sentinel files:

| File | Source inode | Copy inode | Result |
|---|---|---|---|
| `workspace.py` | 5192278 | 5423303 | DE-LINKED (nlink 1) |
| `vault.py` | 5191725 | 5423304 | DE-LINKED (nlink 1) |

Both copies byte-identical to source (5194 / 4963 bytes). One
intentional change, recorded in `docs/DESIGN.md`: the copied
`sentinel/__init__.py` was replaced with a minimal one (the original
re-exported `gate/grants/approval_channel`, which were not copied and
would have crashed every G4 import). The foundation tree and the
original candidate were never edited.

## Named gaps (do NOT treat as done)

1. **G3a framework absent at build time** — `groups/g3a-connectors/`
   did not exist when G4 was built (~02:50 EET). G4 defines the
   interface in `connectors/base.py`; G3a must adopt/re-export it, not
   invent a second framework. The only expected G4 change on alignment
   is the import path.
2. **No live provider proof** — no live call was made to Google
   Drive/Docs, Notion, any image, audio, or translation provider.
   All provider logic is proven against `StubTransport`/stub providers
   only. Unblocks: owner decision on providers + keys (image/audio:
   Rooya OpenAI-compatible key is the natural candidate, NOT decided
   here); per-user OAuth connect flow (G3a) + a Notion PAT for notes.
3. **Per-user isolation is candidate-only** — G4 relies on the Sentinel
   candidate + the §36 fix; nothing here is live until those deploy.
4. **MP3 podcast merge needs ffmpeg** — segments + manifest are
   produced; a single merged MP3 is refused honestly until ffmpeg (or a
   merge service) is available. WAV render works.
5. **Selena UI not built here** — only the contract
   (`candidate/selena/CONTRACTS.md`); the surface itself is built
   against it elsewhere.
6. **Meeting model extractor has no live model wired** — the
   `complete` callable is injected; wiring it to the Hermes chat model
   is deploy work, and every output still needs human review
   (`needs_review=True`).
7. **Quota metering not implemented** — `wiring.py` records that
   image/audio/translation calls must be metered against the user's
   daily quota, fail-closed; the metering hook is deploy work.

## Research (by meaning, before designing)

- Share links / capability URLs, expiry defaults, presigned per-user
  sharing — sysax.com, medium.com/CloudHike.
- Per-user OAuth refresh-token grant, `$ref` credential resolution,
  LLM never sees the literal — Vectara connector-auth docs;
  Notion PAT vs OAuth — developers.notion.com.
- Meeting summary structure, evidence quotes, no invented owners/dates,
  human-review draft — read.ai, hostinger/OpenClaw, n8n, jeffbullas.com.
- OpenAI-compatible media shapes (`/v1/images/generations`,
  `/v1/audio/speech`) — Future AGI / Apinizer gateway docs.
Full citations in `docs/DESIGN.md`.

## For the reviewer

Entry points: `tests/` (run `python3 -m pytest tests/ -q` from the
group dir), `docs/DESIGN.md`, `docs/CONNECTOR-CONTRACT.md`,
`candidate/hermes/g4/tools.py`. Everything under this group dir is
candidate-only; nothing outside it was touched.

---

# FIX ROUND — response to independent REVIEW.md (CONDITIONAL PASS)

**Date:** 2026-11-11 ~03:00–04:00 EET. **Scope:** this group dir only.
No live writes, no deploys, no restarts, no service stops. Nothing
outside `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`
was touched. **No PASS is claimed here** — an independent delta
reviewer re-checks these fixes; evidence only.

## D1 — canonical interface decision + adaptation (REVIEW §3, condition 1)

**Decision (coordinator, not re-decided here): G3a's `INTERFACE.md` v1
is CANONICAL.** The pre-fix claim ("G3a must adopt G4's interface;
only the import path changes") was FALSE and is withdrawn — see
rewritten `docs/CONNECTOR-CONTRACT.md` for the full per-dimension
adaptation table. G4 was adapted to G3a v1:

- New `candidate/hermes/g4/connectors/g3a_compat.py` — a faithful
  local implementation of the G3a v1 contract (same class names,
  signatures, error codes, transport and guard semantics), because
  G4 may not import across group dirs and G3a's tree was concurrently
  being edited by its own fix round. At integration it is DELETED
  and G4's imports swap to `hermes.tools.connectors.*` (import-only;
  the swap map is in the module docstring). Recorded deviations (3):
  (1) `ALWAYS_ASK_ACTIONS` = G3a's 4 + G4's 7 write actions (merge
  into canonical `guard.py` at integration); (2) Drive multipart
  upload calls `ctx.transport.request` directly (G3a `_request` has
  no raw-body path) with the same one-refresh-on-401 rule;
  (3) `ConnectorError` lives in `g4/errors.py`, re-exported by the
  compat layer.
- `Connectors` now subclass `BaseConnector` / `GoogleApiConnector`;
  `ConnectorContext(user_id, vault, transport, guard=None,
  token_cache={})` — transport lives IN the context; the dead
  `sandbox` flag is REMOVED (D9); user-id refusal set is G3a's full
  set (also aligned in `Library` and `tools._require_user`).
- Transport is the canonical shape: `request(..., body, timeout) ->
  HttpResponse`; HTTP errors are RETURNED, not raised; the stub does
  first-prefix match with REDACTED `Authorization` (D6).
- Errors: single `ConnectorError` with the 7 canonical codes
  (`g4/errors.py`); `Refused` / `NotConnected` / `NotFound` /
  `ProviderError` are thin subclasses fixing the code, so files /
  share / tools call sites work unchanged.
- Vault names are dotted: user `google.refresh_token` +
  `notion.token`; app secrets under `selena-app`
  (`google.client_id` / `google.client_secret`). Google refresh is
  form-encoded via the shared `ctx.token_cache` (60 s skew, one
  refresh + one retry on 401); Docs reuses one `self._drive` (D10g).
- Registry: canonical never-raising JSON `dispatch` + 17
  `TOOL_DEFINITIONS` added; `get_connector` kept as a G4-local
  raising constructor helper (agent surface is `dispatch`).
- Writes are guard-gated: all 7 G4 writes call
  `_require_write_allowed` first; no guard ⇒ denied. `tools.py`
  notes handlers take a `guard` parameter.
- **Fix-round bug caught by the new tests:** the first adaptation
  kept the old `credential_names` attribute while canonical
  `is_connected()` reads `required_vault_names` — Notion's was
  empty, so ANY user looked connected. Renamed in all three
  connectors; now covered by `test_unconnected_user_not_connected`.

**G3a interface md5s adapted to** (recorded at start AND end):

| File | Start of round | End of round |
|---|---|---|
| `g3a/INTERFACE.md` | `6d0f8b6b55d8a97221722db8e87c3817` | `34116afe9454a61bb41e1f5ef200ddcc` |
| `g3a/.../connectors/base.py` | `7323c7b5b5d2f5fe8dd400f2d5cbe065` | unchanged |
| `g3a/.../connectors/http.py` | `f0efaedcf3cad80ab98304a81326a2b8` | unchanged |
| `g3a/.../connectors/registry.py` | `3afdf1dbb4678b8ea68fb06fa56ea355` | `a20a85085d7e3621d22e0a6eb929f439` |
| `g3a/.../connectors/errors.py` | `4e6c33c25bcb417788558f9722d4192f` | unchanged |
| `g3a/.../connectors/guard.py` | `c26f03b911c5c8ce429b1bdd8abc028a` | unchanged |

**The G3a files DID change mid-round** (INTERFACE.md + registry.py
md5s moved between the first measurement and the adaptation read —
that is G3a's own concurrent fix round landing its C3/C4 edits).
Compatibility was re-verified against the CURRENT text at the end:
INTERFACE.md is still v1 with the same sections/signatures;
registry.py still exposes `TOOL_DEFINITIONS` + never-raising
`dispatch(ctx, tool, args)`; base.py still form-encodes the Google
refresh. The interface SHAPE did not change — only review-fix text
(C4 gap note, C3 registrations). If G3a's fix round edits those files
again, the delta reviewer should re-check these two md5s.

## D2 — rename/move collision (condition 2)

`Library.rename` / `move` now REFUSE (``Refused``) when the
destination file exists on disk or another index entry already holds
that (folder, name). Same-name rename / same-folder move is a no-op.
Tests: `test_rename_onto_existing_name_is_refused` (replays the
reviewer's probe: b.txt keeps its own bytes, index keeps exactly one
`b.txt`), `test_move_onto_existing_name_is_refused`,
`test_rename_to_same_name_is_noop`. Independent probe re-run after
the fix: rename refused, `b.txt == b"BBB"`.

## D3 — download-grant HMAC key persistence (condition 3)

`ShareStore` no longer defaults to a fresh random key per instance.
Precedence: explicit `hmac_key` arg > `$SELENA_SHARE_HMAC_KEY`
(hex/base64) > persisted per-owner key file
`library/.shares-hmac-key` (32 bytes hex, 0600, created once with
O_EXCL, re-read on race; a corrupt/unreadable key file fails loudly,
never silently falls back to a fresh key). Defined in `share.py` and
in `wiring.py` step 4 (deploy must back up the key files or set the
env var when wiping workspaces). Tests:
`test_share_grant_verifies_across_instances` (grant minted by
instance 1 verifies in instances 2 and 3; key file exists, 32 bytes,
mode 0600). Independent probe re-run: cross-instance verify OK.

## D4 — Drive `create` with text (condition 4)

`GoogleDriveConnector.create(title, text=...)` now WRITES the text
via Docs `batchUpdate` insertText at index 1 (internal step of the
guarded `google_drive.create` action). `extra["pending_text"]` is
gone. Tests: `test_drive_create_with_text_writes_it` (asserts the
batchUpdate body carries the text and no `pending_text` exists) and
`test_drive_create_without_text_skips_batch_update`. Docs `create`
still writes its text (its own test added,
`test_docs_create_with_text_writes_it`); Docs `create` guards once
as `google_docs.create` and its Drive file creation + text insert
are internal steps (no double-guard, no per-call Drive re-creation).

## D5 — Notion `create` body shape (condition 5)

Fixed to the documented wrapped shape:
`{"title": {"title": [{"text": {"content": title}}]}}`.
Test: `test_notion_create_exact_request_body` asserts the EXACT
request body JSON sent to `/v1/pages` (title + children paragraphs).
Live-provider proof is still owed (named gap 2) — the stub cannot
prove the live API accepts it, only that we now send the documented
shape.

## Minors D6–D10

- **D6:** stub call log redacts `Authorization` (`[redacted]`) —
  test `test_stub_redacts_authorization_header`.
- **D7:** write guard — see D1; tests cover no-guard deny, guard
  without grant deny + `approval_id`, wrong-destination grant deny,
  scoped-grant allow (connectors + tools surface).
- **D8:** the ORIGINAL §Tests table above is NOT rewritten
  (append-only rule) — its errors are corrected HERE: actual
  pre-fix counts were files **10** (not 11), media **13** (not 11),
  tools **6** (not 7); connectors **10** (not 11) and meetings 11
  were right; total 50 was right.
- **D9:** `sandbox` flag removed everywhere (context, tools
  handlers); user-id refusal set aligned to G3a's in `Library`,
  `tools._require_user`, and the context.
- **D10:** (a) `create_podcast` now REALLY writes a partial manifest
  (`"complete": false`, segments-so-far, failed section, error) when
  a section fails, then re-raises — test
  `test_podcast_failure_writes_partial_manifest`; (b) Notion `get`
  docstring no longer claims a `/v1/blocks/{id}` fallback;
  (c) glossary is applied BEFORE chunking in BOTH translators —
  test `test_translate_glossary_wins_over_phrase_table`;
  (d) a decision + named-commitment line records BOTH — test
  `test_decision_and_named_commitment_both_recorded`;
  (e) `_checked_quote` validates the FULL quote verbatim — test
  `test_model_extractor_forged_long_quote_is_stripped`;
  (f) Drive search escapes `\` and `'` in the query — test
  `test_drive_search_escapes_apostrophe`; (g) Docs reuses one
  `self._drive` + the shared `ctx.token_cache` — test
  `test_docs_search_shares_one_token_refresh` (exactly 1 refresh);
  (h) real image/audio clients now speak through the shared
  `HttpTransport` and are tested against `StubTransport` (b64_json,
  URL fallback, error statuses, exact request bodies) — tests
  `test_real_image_client_*`, `test_real_audio_client_*`;
  LibreTranslate takes an optional transport too
  (`test_libretranslate_via_stub_transport`); (i) index/shares JSON
  writes are serialised by an flock (`library/.lock`, same host;
  mutating ops re-read fresh inside the lock) — test
  `test_concurrent_registers_do_not_lose_entries` (10 threads,
  10 entries, none lost).

## Gaps — new coverage added (REVIEW §5 completeness finding)

8. **G3a/G4 interface divergence (D1)** — RESOLVED by adaptation
   above (compat layer + import-swap plan); residual: the swap
   itself + merging G4's 7 write actions into canonical `guard.py`
   at integration.
9. **HMAC-key persistence (D3)** — DEFINED (key file + env +
   explicit arg; see `wiring.py` step 4). Residual: deploy backup
   of the key files.
10. **Provider request-body shapes unverified (D5)** — exact-body
    tests now assert the Notion create shape, the Google
    form-encoded refresh, and the image/audio/TTS/translate request
    bodies. Residual: live-provider proof (gap 2) still owed.
11. **Concurrency/locking (D10i)** — flock on `library/.lock`
    serialises same-host writers; reads rely on atomic `os.replace`.
    Residual: multi-host writers are still out of scope.
12. **Real media clients untested (D10h)** — now tested via
    `StubTransport` (see D10h). Residual: live-provider proof
    (gap 2) still owed.
13. **Approval→grant redemption loop** — inherited from G3a gap G-8
    (recorded in `wiring.py` step 8 + `g3a_compat.py`): no code path
    turns an answered `approval_id` into a `GrantStore` grant, so
    connector writes are deny-only until gateway/Selena work lands.
    Not built here — deploy/gateway work, named honestly.

## Tests re-run (fix round)

```
rm -rf /tmp/g4-fix-fresh && cp -r <group dir> /tmp/g4-fix-fresh
cd /tmp/g4-fix-fresh && python3 -m pytest tests/ -q
78 passed in 1.91s
```

Same 78/78 from the group dir itself (1.63s) and from the fresh
copy; no network, no keys. `py_compile` clean on all candidate +
test files.

| File | Tests (fix round) | What it proves (new in bold) |
|---|---|---|
| `tests/test_files.py` | **15** | original 10 + **rename/move collision refusal, same-name no-op, cross-instance grant verify, key-file 0600, 10-thread concurrent registers** |
| `tests/test_connectors.py` | **23** | original 10 (rewritten to canonical API) + **exact Notion create body, form-encoded refresh, apostrophe escape, Drive/Docs create-with-text, guard deny/allow/wrong-destination, stub redaction, shared token cache, dispatch never-raises, dispatch unconnected** |
| `tests/test_media.py` | **19** | original 13 + **real image client (b64 + URL fallback + error), real audio client (+ error), LibreTranslate via transport, glossary-over-table, podcast partial manifest** |
| `tests/test_meetings.py` | **13** | original 11 + **decision+commitment both recorded, forged long quote stripped** |
| `tests/test_tools.py` | **8** | original 6 + **notes.create guard deny/allow, dispatch defs coverage** |
| **Total** | **78** | **50 original (rewritten where the API changed) + 28 new** |

Pre-fix baseline re-confirmed before editing: 50/50 in 1.51s.
One fix-round bug was caught BY the new tests (see D1:
`credential_names` vs `required_vault_names` — Notion accepted any
user) and fixed before the final run.

## Not fixed / still owed (not claimed)

- Live-provider proof for Drive/Docs/Notion/image/audio/translation
  (gap 2) — no live call was made; the exact-body tests prove what
  we SEND, not what the provider accepts.
- Approval→grant redemption loop (new gap 13, G3a G-8 inherited).
- Multi-host concurrent writers (gap 11 residual).
- `ConnectorItem` (dataclass) is retained instead of G3a's plain
  dicts, and `get_connector` is retained as a raising helper —
  both deliberate, recorded in `docs/CONNECTOR-CONTRACT.md` with
  the integration cost (one `asdict` call; delete the helper).
- G3a's own fix round may edit its files again after this round —
  the delta reviewer should re-check the two md5s above.

---

# FIX ROUND 2 — response to independent REVIEW-DELTA.md (CONDITIONAL PASS)

**Date:** 2026-11-11 ~04:00–05:00 EET. **Scope:** this group dir only —
the two remaining delta-review items (N1, N2) and nothing else.
D1–D5 and D6–D10 are NOT re-litigated (all Verified fixed by the delta
reviewer); gaps 8–13 untouched. No live writes, no deploys, no restarts,
no service stops. Nothing outside
`~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`
was touched. **No PASS is claimed here** — an independent delta
re-reviewer re-checks these two fixes; evidence only.

## N1 — `tools.notes_append` on `google_drive` raised raw `AttributeError` (remaining condition)

`GoogleDriveConnector` has no `update` method (correctly — a Drive
file is not a Google Doc, and dispatch has no `google_drive.update`
entry), but `tools.notes_append` called `conn.update(...)` for ANY
provider, so `notes.append` with `provider='google_drive'` raised a
raw `AttributeError` through the documented 15-tool surface.

**Fix (clean refusal, the delta review's preferred option):**
`candidate/hermes/g4/tools.py` — `notes_append` now checks
`hasattr(conn, "update")` and, when absent, raises
`ConnectorError("invalid_args", "notes.append is not supported for
provider 'google_drive': append works for google_docs and notion
only.")` — before any provider call. No fake append path was added:
there is no defined Drive-append path to map to, and dispatch is
already consistent (no `google_drive.update` entry), so a clean
refusal is the honest fix. `google_docs` and `notion` keep their
real `update` paths, unchanged.

**Test:** `tests/test_tools.py` —
`test_notes_append_drive_refuses_cleanly` (new): with a connected
Google user (`google.refresh_token` in the vault), `notes_append`
with `provider='google_drive'` raises `ConnectorError` with code
`invalid_args` (not `AttributeError`), and the stub transport
recorded zero calls (refused before any provider touch).

## N2 — appended D8 paragraph misstated the pre-fix connectors count (doc nit)

The fix-round D8 paragraph said "connectors 11→(see below)"; the
original §Tests table said connectors **10**, the original review
confirmed 10, and the appended per-file table itself says
23 = 10 original + 13 new. Corrected to "connectors **10** (not 11)".
Meetings 11, files 10, media 13, tools 6 corrections were already
right. Original REPORT sections untouched (append-only).

## Tests re-run (fix round 2)

Fresh copy only (the suite was NOT run against the group dir itself;
`/tmp` was 100% full at run time — 512M tmpfs, 3.5M free — so the
fresh copy went to workspace scratch, removed afterwards):

```
rm -rf ~/workspace/.tmp-g4-fix2 && cp -r <group dir> ~/workspace/.tmp-g4-fix2
cd ~/workspace/.tmp-g4-fix2 && python3 -m pytest tests/ -q
79 passed in 2.12s
```

Same 78 as the delta reviewer's re-run + 1 new test = **79/79**,
no network, no keys. Per-file: connectors 23, files 15, media 19,
meetings 13, tools **9** (was 8). `py_compile` clean on both edited
files.

**Negative control (in the scratch copy only, not the group dir):**
with the `hasattr` guard removed, the new test FAILS with
`AttributeError` — i.e. it reproduces the delta reviewer's probe
and genuinely guards the fix; the group-dir code was not modified
by this control.

## Files changed (fix round 2 only)

| File | Change |
|---|---|
| `candidate/hermes/g4/tools.py` | `notes_append`: clean `ConnectorError("invalid_args")` refusal for providers without `update` |
| `tests/test_tools.py` | +1 test: `test_notes_append_drive_refuses_cleanly` |
| `REPORT.md` | This appended section + the N2 "11" → "10" correction in the fix-round D8 paragraph |

## Not fixed / still owed (not claimed)

- Same as the fix-round list: live-provider proof (gap 2),
  approval→grant redemption loop (gap 13), multi-host writers
  (gap 11 residual), `ConnectorItem` dataclass + raising
  `get_connector` helper (deliberate residuals).
- Nothing else in this round was changed, re-decided, or re-verified.
