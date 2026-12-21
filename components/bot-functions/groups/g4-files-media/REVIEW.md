# G4 — Files, media, knowledge — INDEPENDENT REVIEW

**Reviewer:** independent reviewer (did not build this). **Date:** 2026-11-11 ~03:00 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g4-files-media/`, candidate only.
**Verdict: CONDITIONAL PASS** — core build is real and tested (50/50 re-run by reviewer),
but five material defects must be fixed before this can be integrated or deployed
(D1 interface divergence with G3a, D2 silent overwrite data loss, D3 download grants
unverifiable across processes, D4 Drive create drops text, D5 Notion create body shape
likely wrong). No live deploy is claimed or implied by this verdict.

## 1. Test re-run (reviewer, fresh copy)

```
cp -r <group dir> /tmp/g4-review-fresh && cd /tmp/g4-review-fresh
python3 -m pytest tests/ -q
50 passed in 2.25s
```

**Verified.** Same 50/50 result as REPORT.md, from a fresh copy, no network, no keys.

Per-file counts — REPORT.md's table is wrong in 3 rows (minor defect D8), though the
total is right:

| File | REPORT says | Actual `def test_` count |
|---|---|---|
| `tests/test_files.py` | 11 | **10** |
| `tests/test_connectors.py` | 10 | 10 ✓ |
| `tests/test_media.py` | 11 | **13** |
| `tests/test_meetings.py` | 11 | 11 ✓ |
| `tests/test_tools.py` | 7 | **6** |
| **Total** | **50** | **50** ✓ |

I read all five test files in full. They test what REPORT.md says they test, with two
caveats: (a) the StubTransport routes return canned 200s regardless of request-body
shape, so a malformed provider request body can never fail a test (this is exactly
how D5 escapes detection); (b) no test covers Drive `create` with text (D4) or
rename/move onto an existing name (D2).

## 2. Per-claim verdicts

Levels: **Verified** (reviewer reproduced/read the code) / **Partially Verified** /
**Inferred** / **Unknown**.

### Files — organize.py (`candidate/hermes/g4/files/organize.py`)

| Claim | Verdict | Evidence |
|---|---|---|
| Library index register/list/search (folder/kind/tag), rename/move/delete, tag | Verified | Code read; `test_register_list_search_tag`, `test_move_rename_delete` pass |
| sha256 dedupe (`duplicates()` groups by hash; entry id is `sha[:16]-name`) | Verified | Code read; `test_duplicates_by_hash` passes |
| Traversal/`..`/absolute escapes refused as not-found | Verified | `register("../outside.txt")` / `"/etc/passwd"` → `NotFound` (test passes); `Workspace._resolve_inside` realpath check read. Reviewer probe: `move(folder="../escape")` raises `Refused` (explicit write refusal, not NotFound — acceptable, matches `workspace.py` semantics). No directory was created outside the root by the probe |
| Unscoped user refused | Verified | `Library("")/"unknown"/"local"` → `Refused`; test passes. Note: `"anonymous"`/`"null"`/`"none"` are **accepted** here but denied by G3a — see D1 |
| Atomic index writes | Verified | `_save()` writes temp file + `os.replace` (same in `share.py`) |
| Other-user isolation | Verified | `bob.get(alice_entry)` → `NotFound`; `bob.list()` empty; test passes |

### Files — share.py

| Claim | Verdict | Evidence |
|---|---|---|
| 32-byte random token (`secrets.token_urlsafe(32)`), exactly one file, download-only | Verified | Code read; token length asserted in test |
| Default 7-day expiry, max 90, expiry floor 1 s | Verified | `create()` clamps to `[1/86400, 90]` days; test sleeps past a ~1 s share |
| Revoke, download counting, max-downloads | Verified | `revoke()` / `record_download()`; tests pass |
| Uniform not-found for unknown/expired/revoked | Verified | `resolve()` raises identical `NotFound` in all three cases; test passes |
| HMAC-signed 5-minute download grants, verified without DB hit | Partially Verified | Mint/verify/tamper logic correct in-code and tested — **but** the HMAC key defaults to a fresh random key per `ShareStore` instance, so a grant minted by one instance cannot be verified by another (reviewer probe: cross-instance verify → `NotFound`, same-instance → OK). See D3 — as wired, the `/s/<token>` route cannot work across requests unless deploy injects a persistent key, and `wiring.py` step 4 never says so |

### Connectors — base.py / registry.py / transports.py / Drive / Docs / Notion

| Claim | Verdict | Evidence |
|---|---|---|
| `ConnectorContext` / `Connector` ABC / `HttpTransport` protocol / `ConnectorItem` defined | Verified | Code read |
| Fail-closed registry (unknown → `Refused`, unconnected → `NotConnected`) | Verified | Code read; tests pass |
| `UrllibTransport` stdlib-only, never logs bodies/headers | Verified | Code read (no logging calls; HTTPError → status-only `ProviderError`) |
| `StubTransport` longest-needle route match + call log | Verified | Code read; tests pass |
| Drive v3 search/list/get/get_text (Docs export + text/* download)/create/upload_bytes/delete | Partially Verified | Code read; stub tests cover search, get_text export, token-refresh-once, refresh-failure. **But** `create(title, text=...)` stores the text in `extra["pending_text"]` and never writes it — see D4. `upload_bytes`/`delete`/`list` have no direct test |
| Docs API v1 get/get_text (paragraph extraction)/create/update via batchUpdate insertText; search via Drive | Verified (stub-level) | Code read; paragraph-extraction test passes. `create` with text calls `update`, so Docs create-with-text works (unlike Drive) |
| Notion 2022-06-28 search/list/get/get_text/create/update, PAT/OAuth Bearer at boundary | Partially Verified | Code read; stub tests pass. **But** the `create` request body shape is likely wrong for the live API — see D5. `get()` docstring claims fallback to `/v1/blocks/{id}`; the code has no such fallback (minor doc error) |
| No surrogate/token in returned items | Verified | Tests pass; `ConnectorItem` carries no credential fields. **However** `StubTransport.calls` records full request headers **including the real `Authorization: Bearer` token**, unredacted — G3a's stub explicitly redacts it. Test-only exposure, but the pattern contradicts the "never logged" rule — see D9 |

### Media — images.py / audio.py / translate.py

| Claim | Verdict | Evidence |
|---|---|---|
| Images: OpenAI-compatible `POST /v1/images/generations`, b64_json preferred, URL fallback | Partially Verified | Code read; shape matches the OpenAI-compatible pattern. **Zero tests** for the real client (no `urlopen` mock); only the stub path is tested. Live behaviour Unknown (named gap) |
| Stub = valid 1×1 PNG, filed to `artifacts/images/` + Library entry (origin `generated`) | Verified | PNG magic asserted in test; `generate_image` writes + registers; test passes |
| Audio: TTS `POST /v1/audio/speech`; stub synthesises silent WAV | Partially Verified | Same as images: real client untested; stub path tested |
| Podcast per-section synth + manifest JSON; `render_wav_episode()` concat | Verified | Code read; test passes. Note: `create_podcast` docstring says a section failure leaves "the successful segments still on disk and listed in the (partial) manifest" — false: the raise happens inside the loop and **no manifest is ever written** on failure (D10, doc defect) |
| MP3 render refused honestly (no ffmpeg) | Verified | `render_wav_episode` raises `ValueError` for non-wav; test passes |
| Translate: `Translator` interface, 5-phrase EN↔AR stub, `[stub: untranslated]` marker, LibreTranslate-compatible client, sentence-boundary chunking (max 4000), glossary, ISO 639-1 validation | Verified | Code read; tests pass (stub EN↔AR, unknown/same-language refusal, ~10k-char chunking without truncation, glossary). Minor: in `StubTranslator` the glossary is only applied to chunks that miss the phrase table; in `LibreTranslateTranslator` it is applied before chunking — inconsistent ordering, no test distinguishes (D10) |

### Meetings — summarize.py

| Claim | Verdict | Evidence |
|---|---|---|
| Structured packet: summary, decisions (rationale+quote), actions (single owner, due-only-if-stated, priority, quote, confidence), open questions, ambiguities, `needs_review=True` | Verified | Dataclasses + `to_markdown` read; tests pass |
| Rule-based extractor EN+AR conservative; soft phrases aren't actions; group owners → `Unassigned` + ambiguity | Verified | Code read; tests pass (`test_soft_phrases_are_not_confirmed_actions`, `test_group_owner_becomes_unassigned_with_ambiguity`, Arabic test) |
| Decision-vs-group-"we will" precedence | Verified | `is_decision and not is_person_commit` → decision branch; test passes. Edge (not tested): a line carrying both a decision and a named commitment (e.g. "We decided Maria will send it") is recorded as an action only and the decision is dropped (D10) |
| Model extractor: injected `complete` callable, JSON + verbatim-quote validation, bad-JSON fallback | Verified | Code read; tests pass (fabricated quote stripped, non-attendee owner flagged, bad JSON → rule-based fallback + ambiguity). Note the quote check is a 60-char-prefix substring match, not a full-quote match — a truncated/forged long quote could pass if its first 60 chars appear (D10) |
| Artifact filed to `artifacts/meetings/` + Library entry | Verified | `summarize_meeting` writes + registers; test passes |

### Tools + wiring + Selena contract

| Claim | Verdict | Evidence |
|---|---|---|
| 15 Hermes tools (files ×6, notes ×4, media ×4, meetings ×1) | Verified | Counted `TOOL_DEFS` (import probe: 15); breakdown matches |
| Per-call user scoping; unscoped refused | Verified | `_require_user` in every handler; test passes |
| `G4Config`: all providers default stub/offline | Verified | `image/audio/translate_base_url` default `None`; `image_live` etc. are `False` by default |
| Selena contract `candidate/selena/CONTRACTS.md` (frontend only, no `.tsx`) | Verified | File read; no `.tsx`/`.ts` anywhere in the group dir; endpoints match the tools |
| No transcription built (G1's job); no video rebuilt (live video-forge) | Verified | Grep finds no transcription engine and no video generation code — only docstring mentions stating the exclusion, plus the MP3/ffmpeg named gap |

### De-link proof (§3 of task)

| Claim | Verdict | Evidence |
|---|---|---|
| `workspace.py` / `vault.py` are plain `cp` copies, inodes differ from sources 5192278 / 5191725, byte-identical | Partially Verified | G4 copies: inodes **5423303 / 5423304**, nlink=1, sizes 5194 / 4963 — exactly as REPORT.md states, and distinct from each other and from every other copy in the program tree. **But the claimed source files (inodes 5192278/5191725) do not exist anywhere under `~/workspace/selena-bot-functions-20261111/`** (searched); the Sentinel foundation tree is not present in this program, so the source inode numbers could not be re-checked. Corroboration instead: G4 `vault.py` md5 is `e9b99161f3cd7f14a3aa6d175f05c673` — identical to the independent G3a/G5a/G5b copies and exactly the md5 G3a's INTERFACE.md cites for the verbatim W23 vault; `workspace.py` md5 `488c5b15…` likewise matches the independent G5b copy. De-linked (nlink=1, distinct inodes) and byte-identical to the known-good copies: confirmed |
| Trimmed `sentinel/__init__.py` re-exports only Vault/Workspace and doesn't break imports | Verified | File read; reviewer import probe: `from hermes.sentinel import Vault, Workspace, safe_dirname` + `hermes.g4.tools` + `get_connector` all import cleanly; full test suite passes against it |

### Other checks

| Check | Result |
|---|---|
| `py_compile` clean | Verified — all `.py` under `candidate/` + `tests/` compile (run by reviewer; `__pycache__` created by the check was removed afterwards) |
| No plaintext credentials | Verified — grep for key/token/password patterns finds nothing except test fixtures (`secret_notion_token_123`, `tok_notion`, `refresh_abc`, `test-key-32-bytes-long…`) and vault-name strings. No real key, password, or Bearer token in code/docs/tests |
| No live writes / deploys / restarts | Verified as far as inspectable — everything built lives under the group dir; no deploy script, no service file, no `.tsx`, no path outside the group dir is referenced except the production default `home_root="/srv/selena-users"` (a default, not a write). Tests run in `tmp_path` only. (A negative cannot be proven from inside the repo; nothing in the tree contradicts the claim) |
| Hermes-side only | Verified — all code is `candidate/hermes/` + a Selena contract spec; no Selena UI code shipped |
| 4 development failures fixed | Partially Verified — all four fixes are present in the code as described (longest-needle match in `transports.py`; expiry floor `1/86400` day in `share.py`; group-subject commitments via `_GROUP_COMMIT_RES` in `summarize.py`; decision-vs-group-"we will" precedence in `RuleBasedExtractor`). **No failure log, diff, or dated record of the failures themselves exists in the group dir**, so "4 failures occurred and were fixed" is taken on the implementer's word as to the count/history; the end state is verified |

## 3. INTERFACE DIVERGENCE CHECK — G4 vs G3a (material)

**Finding: the two interfaces are NOT compatible. G4's connectors cannot plug into
G3a's framework without changes, and vice versa.** This is not an import-path
difference, as REPORT.md gap 1 and `docs/CONNECTOR-CONTRACT.md` claim
("the only expected G4 change on alignment is the import path"). G3a's framework
(`groups/g3a-connectors/candidate/hermes/tools/connectors/`, INTERFACE.md v1)
already exists with a different design in every load-bearing dimension:

| Dimension | G4 (`candidate/hermes/g4/connectors/`) | G3a (`candidate/hermes/tools/connectors/`) |
|---|---|---|
| Base class | `Connector` (ABC) with generic ops `search/list/get/get_text/create/update/delete` | `BaseConnector` (concrete) with **no** generic ops; each connector defines service-specific methods (`search_messages`, `list_events`, `create_issue`…) |
| Connector ctor | `Connector(ctx, transport)` — transport is a separate argument | `BaseConnector(ctx)` — transport lives **in** the context |
| Context shape | `ConnectorContext(user_id, vault, sandbox=False)`; validation only via `require_user()` method, not enforced on construction | `ConnectorContext(user_id, vault, transport, guard=None, token_cache={})`; `__post_init__` runs `validate_user_id()` (also rejects `"anonymous"`, `"null"`, `"none"`, non-`str`, >128 chars) |
| Transport protocol | `request(method, url, *, headers, json_body, data, timeout_s) -> (status, payload)` tuple | `request(method, url, *, headers, body, timeout) -> HttpResponse` object (`.status`, `.json()`, `.text()`); keyword is `body`, not `json_body`/`data` |
| Stub transport | `StubTransport(routes dict, add(method, needle, status, payload))`, longest-needle match, `.calls` with **unredacted** headers | `StubTransport(add(method, prefix, response))`, first-prefix match, `.recorded` with **redacted** `Authorization` |
| Real transport errors | `UrllibTransport` **raises** `ProviderError` on HTTP errors | `UrllibTransport` **returns** an `HttpResponse` with the error status; the connector decides |
| Error model | 4 exception classes: `Refused` / `NotConnected` / `NotFound` / `ProviderError` | Single `ConnectorError(code, message, status, retryable, approval_id)` with 7 stable codes (`not_connected`, `denied`, `invalid_args`, `provider_error`, `rate_limited`, `auth_expired`, `not_found`); includes `rate_limited` and `auth_expired`, which G4 has no equivalent for |
| Registry / dispatch | `get_connector(name, ctx, transport)` returns a client object; **raises** on failure; tool surface is plain Python functions in `g4/tools.py` with `TOOL_DEFS` of shape `{name, args: [strings], desc}` | `dispatch(ctx, tool, args)` returns a JSON string `{"ok": …}` and **never raises**; `TOOL_DEFINITIONS` are `{name, description, parameters: JSON-schema}` |
| Vault credential names | `google_refresh_token`, `google_oauth_client_id`, `google_oauth_client_secret` (client id/secret stored **per user**), `notion_token` | `google.refresh_token` (dotted names); client id/secret owned by user **`selena-app`**, not the end user; `github.token` |
| Google token flow | Per-connector-instance cache, 30 s early expiry; `GoogleDocsConnector` creates a **new** `GoogleDriveConnector` (fresh cache) on every `search()`/`create()` call, so token refreshes repeat | Shared `refresh_google_access_token(ctx)` + `ctx.token_cache`, 60 s skew, one refresh + one retry on 401 |
| Write guard | **None.** `notes.create/update` and Drive `delete` go straight through with no approval step | Writes require `guard.decide()` (`_require_write_allowed`); no guard ⇒ write denied; `ALWAYS_ASK_ACTIONS` |
| Result shape | `ConnectorItem` dataclasses | Plain JSON-safe dicts (run through `vault.redact`) |
| Surrogate safety | No check against sending an unresolved surrogate in a body/URL | `_request()` refuses if a `{{vault:…}}` surrogate appears in a body/URL (`SURROGATE_RE`); error text redacted via `_safe_text` |
| `sandbox` flag | Declared on the context; **no provider reads it** (dead config) | No sandbox flag on the context |

**Consequence.** Merging the two without a decision means shipping two connector
frameworks in Hermes — the exact outcome both INTERFACE.md files forbid ("do not
invent a second framework"). One side must be adapted: either G4's three connectors
are rewritten onto G3a's `BaseConnector` + `HttpTransport` + `ConnectorError` +
`dispatch` shape (including the vault-name change, which also changes the connect
flow), or G3a adopts G4's shape (rewriting Gmail/Calendar/GitHub + guard + oauth),
or an adapter layer is built and owned. The registry, transport, error, and
credential-name differences are all load-bearing; no single re-export fixes them.
This is recorded as **D1 (material)**. It is an integration risk, not solely a
G4 defect — but G4's gap 1 as written ("G3a must adopt/re-export it… only the
import path changes") is now false and must be corrected in the report.

## 4. Defects

### Material

- **D1 — Connector interface diverges from G3a v1 in every load-bearing dimension
  (see §3).** G4 connectors cannot plug into G3a's framework and vice versa without
  code changes on at least one side. Also: REPORT gap 1's prescription is now
  false. **Fix:** owner/coordinator decision on the canonical interface, then adapt
  one side (or build and own an adapter); correct gap 1 in REPORT.md.
- **D2 — Rename/move silently overwrite an existing file (data loss).**
  `organize.py`: `rename()` and `move()` use `os.replace(src, dest)` with no
  existence check. Reviewer probe: renaming `a.txt` → `b.txt` destroyed `b.txt`'s
  bytes (file now holds `a.txt`'s content) and left **two** index entries both
  named `b.txt`; moving `a.txt` into `sub/` likewise destroyed `sub/a.txt`.
  **Fix:** refuse (or auto-rename) when the destination already exists.
- **D3 — Download grants are unverifiable across `ShareStore` instances.**
  `share.py`: the HMAC key defaults to `secrets.token_bytes(32)` fresh per
  instance. Reviewer probe: a grant minted by one instance fails verification
  (`NotFound`) in a second instance over the same workspace. Any natural deploy
  wiring (new `ShareStore` per request) makes every grant fail; `wiring.py` step 4
  never mentions key persistence. **Fix:** persist/inject one HMAC key per
  deployment (or per owner) and document it, or drop the grant layer.
- **D4 — Drive `create` with text silently drops the text.**
  `google_drive.py`: `create(title, text=...)` stores the text only as
  `item.extra["pending_text"]` and never writes it to the document; the tool
  `notes.create` with `provider=google_drive` therefore returns success for an
  empty document. (The Docs connector's `create` does write text via `update`.)
  **Fix:** write the text (via Docs `batchUpdate`, as the comment promises) or
  refuse `text` for Drive.
- **D5 — Notion `create` request body is likely malformed for the live API.**
  `notion.py` sends `"properties": {"title": [{"text": {"content": title}}]}`;
  the Notion API's documented shape is
  `"properties": {"title": {"title": [{"text": {"content": …}}]}}` (inner
  `{"title": …}` wrapper required). Verified against web sources (Notion API
  documentation; the SDK/DeepWiki examples agree); one secondary source shows
  the flat form, so this is "likely wrong", not certain. It is undetectable by
  the test suite because `StubTransport` returns canned 200s regardless of body
  shape. Live proof is still owed either way (named gap 2), but the shape should
  be fixed/verified before any live attempt. **Fix:** use the documented wrapped
  shape and add a test asserting the exact request body.

### Minor

- **D6 — `StubTransport.calls` records the real `Authorization` header.**
  `transports.py` stores `dict(headers)` unredacted, so the resolved Bearer token
  sits in the test call log. G3a's stub redacts it. **Fix:** redact `Authorization`
  in recorded calls.
- **D7 — G4 has no write guard on connector writes** (part of D1's table, listed
  separately because it is independently fixable): `notes.create/update` and Drive
  `delete` bypass any approval step, while G3a requires a guard decision for every
  write. **Fix:** add a guard hook (or record the exemption explicitly at deploy).
- **D8 — REPORT.md test-count table is wrong in 3 rows** (files 11→10, media 11→13,
  tools 7→6; total 50 is correct). **Fix:** correct the table.
- **D9 — `ConnectorContext.sandbox` is dead config** (declared, never read by any
  provider) and G4's user-id refusal set (`"", "unknown", "local"`) is narrower
  than G3a's (also `"anonymous"`, `"null"`, `"none"`, non-string, >128 chars).
  **Fix:** either use the flag or remove it; align the refusal set.
- **D10 — Small correctness/doc issues (each verified in code):**
  (a) `create_podcast` docstring promises a partial manifest on section failure,
  but no manifest is written when the loop raises; (b) `NotionConnector.get`
  docstring claims a `/v1/blocks/{id}` fallback that does not exist in code;
  (c) `StubTranslator` applies the glossary only to chunks missing from the phrase
  table, while `LibreTranslateTranslator` applies it before chunking;
  (d) a transcript line carrying both a decision and a named commitment is recorded
  as an action only — the decision is dropped; (e) `ModelExtractor._checked_quote`
  validates only the first 60 characters of a quote against the transcript;
  (f) Drive search interpolates the raw query into `name contains '…'` (an
  apostrophe in the query breaks the query string); (g) `GoogleDocsConnector`
  creates a fresh `GoogleDriveConnector` (fresh token cache) per `search()`/`create()`
  call, so Google token refreshes repeat; (h) the real image/audio provider clients
  use raw `urllib` instead of the shared `HttpTransport` and have zero tests even
  against a mocked `urlopen`; (i) index/shares JSON writes have no locking — a
  single-process assumption that is never stated.

## 5. Named gaps — are they real and complete?

| Gap (REPORT.md) | Real? | Note |
|---|---|---|
| 1. G3a framework absent at build time | Real as history, **but its prescription is now false** | G3a now exists and diverges (D1). The gap must be rewritten: it is no longer "import path only". |
| 2. No live provider proof | Real | Correctly states "NOT decided here" for the Rooya-key suggestion — the "Rooya OpenAI-compatible key is the natural candidate" line is explicitly hedged as a **suggestion, not a decision**, in REPORT.md, `images.py`, and `wiring.py`. No overreach found; it remains an owner decision. |
| 3. Per-user isolation candidate-only | Real | — |
| 4. MP3 podcast merge needs ffmpeg | Real | Refusal verified in code + test. |
| 5. Selena UI not built here | Real | Contract only; verified. |
| 6. Meeting model extractor has no live model wired | Real | — |
| 7. Quota metering not implemented | Real | Wiring records it as deploy work, fail-closed. |

**Gaps the report does not cover (completeness finding):**
- **G-a.** The G3a/G4 interface divergence itself (D1) — gap 1 asserts it away.
- **G-b.** HMAC-key persistence for share grants (D3) — no deploy story exists for it.
- **G-c.** Provider request-body shapes are unverified against the live APIs
  (D5 is the concrete instance); gap 2 covers "no live call" but not "stub tests
  cannot catch a malformed body".
- **G-d.** No concurrency/locking story for the index and shares JSON files (D10i).
- **G-e.** The real image/audio clients bypass the shared transport and are
  untested even offline (D10h).

## 6. Conditions for lifting CONDITIONAL PASS

1. **D1:** a recorded decision on the canonical connector interface + a plan
   (adapt one side or own an adapter); REPORT gap 1 corrected.
2. **D2:** rename/move refuse or auto-rename on destination collision (with a test).
3. **D3:** HMAC key persistence defined in `wiring.py` (or grants removed); cross-instance
   grant test added.
4. **D4:** Drive `create` writes the text or refuses it (with a test).
5. **D5:** Notion `create` body fixed to the documented shape, with a test asserting
   the exact request body (or a live-probe record showing the flat shape works).

Minor defects D6–D10 should be fixed or explicitly accepted in the same pass;
none of them alone blocks integration.

## 7. What was verified end-to-end by the reviewer

- Fresh-copy `pytest`: **50 passed in 2.25s** (matches REPORT.md).
- All 5 test files read in full; they test what REPORT.md claims (modulo the
  per-file count errors in D8 and the body-shape blind spot in §1).
- All 14 candidate code files listed in the task read in full
  (`organize.py`, `share.py`, `base.py`, `registry.py`, `transports.py`,
  `google_drive.py`, `google_docs.py`, `notion.py`, `images.py`, `audio.py`,
  `translate.py`, `summarize.py`, `tools.py`, `wiring.py`) plus `errors.py`,
  the `__init__` files, `docs/DESIGN.md`, `docs/CONNECTOR-CONTRACT.md`,
  `candidate/selena/CONTRACTS.md`, and G3a's `INTERFACE.md` + `base.py` +
  `http.py` + `registry.py` + `errors.py` for the divergence check.
- Import probe: sentinel trim + all G4 imports work; 15 tools, 3 providers.
- Targeted probes: move-traversal refusal (no escape, no stray dirs),
  rename/move overwrite (data loss confirmed), cross-instance grant failure
  (confirmed), Drive create text drop (confirmed in code).
- `py_compile` clean; no plaintext credentials; no `.tsx`; no transcription
  engine; no video generation; no evidence of any write outside the group dir.
