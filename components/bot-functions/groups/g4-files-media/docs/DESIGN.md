# G4 design notes (files, media, knowledge — candidate)

## Research that shaped the design (web search by meaning, 2026-11-11)

1. **Share links** — the capability-URL pattern: a link is a bearer
   token (long random string, never sequential); it grants exactly one
   file, download-only; the server checks the share record on EVERY hit
   and hands out a fresh short-lived download grant (5 min), so
   revoking takes effect on the next click and a leaked grant dies on
   its own. Expiry *default* does the governing (most users never change
   it) → default 7 days, max 90. Sources: sysax.com (secure links &
   expiry), medium.com CloudHike (presigned per-user file sharing).
2. **Connectors** — per-user OAuth refresh-token grant with credentials
   resolved by symbolic reference at call time; the LLM never sees the
   literal value (Vectara connector-auth docs); Notion PAT vs OAuth
   (developers.notion.com); one graph/record per customer, never trust a
   customer-supplied id (littlebigbrain integrations guide).
3. **Meeting summaries** — a summary is not a transcript: decisions +
   action items with ONE owner + due date each; soft phrases ("we
   should") are not confirmed actions; every item carries a source
   quote; the AI draft is reviewed by a human before sending/filing;
   never invent dates or owners (read.ai, hostinger/OpenClaw, n8n,
   jeffbullas.com).
4. **Media** — OpenAI-compatible shapes are the de-facto gateway
   standard: `POST /v1/images/generations` (b64_json preferred),
   `POST /v1/audio/speech` (raw audio bytes back), translation as a
   text endpoint (Future AGI / Apinizer gateway docs). All media calls
   go through a backend proxy — never from the frontend with a key.

## What lives where

```
candidate/hermes/sentinel/   de-linked copies: workspace.py, vault.py
                             (only these two; __init__ trimmed — see note)
candidate/hermes/g4/
  errors.py                  ConnectorError (7 canonical codes) + named
                             subclasses (Refused/NotConnected/NotFound/…)
  connectors/                G3a-v1 interface (g3a_compat.py) + Drive /
                             Docs / Notion + registry.dispatch
  files/organize.py          per-user Library index (folders/tags/dedupe)
  files/share.py             capability-URL shares + HMAC download grants
                             (key persisted per owner, 0600 key file)
  media/images.py            image generation (OpenAI-compatible)
  media/audio.py             TTS + podcast (segments + manifest, WAV render)
  media/translate.py         translation (chunking, glossary, stub + LibreTranslate)
  meetings/summarize.py      structured meeting summarizer (rule + model paths)
  tools.py                   15 Hermes tools for the front agent
  wiring.py                  deploy-time wiring notes + G4Config
candidate/selena/CONTRACTS.md  Selena-side endpoint contract (frontend only)

Connector interface: G3a's INTERFACE.md v1 is canonical (coordinator
decision, fix round 2026-11-11). G4 adapts to it via
``connectors/g3a_compat.py`` (local implementation of the G3a v1
contract; deleted at integration when imports swap to
``hermes.tools.connectors.*``). The old G4-defined interface is gone;
the per-dimension mapping is in ``docs/CONNECTOR-CONTRACT.md``.
```

## Deliberate non-builds (in scope, explicitly excluded)

- Per-user isolation itself: reused, not rebuilt (Sentinel candidate).
- Transcription: G1 owns the speech engine.
- Video generation: live via video-forge; not rebuilt.
- The Selena UI: Selena is frontend-only; G4 ships the Hermes backend
  + a contract the Selena surface is built against (`candidate/selena/`).
  No `.tsx` is shipped here.

## Sentinel `__init__` trim (recorded, not hidden)

The copied `sentinel/__init__.py` originally re-exported
`gate/grants/approval_channel`, which were NOT copied (G4 only depends
on `workspace` + `vault`). Importing it would have crashed every G4
import. The file was replaced with a minimal `__init__` that re-exports
only `Vault/Workspace/safe_dirname`. The two copied modules are
byte-identical to the source (sizes 5194 / 4963, distinct inodes —
see REPORT.md). The full Sentinel package stays in its own candidate.

## Honest limitations (also in REPORT.md named gaps)

- No live provider call has been made from this candidate (no keys, no
  network in tests). Live-provider proof is a NAMED GAP for image,
  audio, translation, and all three notes providers. Provider request
  bodies ARE now asserted exactly against `StubTransport` (Notion
  create shape, Google form-encoded refresh, image/audio/TTS/translate
  shapes), but a stub cannot prove the live provider accepts them.
- Stub outputs are labelled: stub images are a valid 1×1 PNG; stub
  audio is silence; stub translations are marked `[stub: untranslated]`
  outside a 5-phrase table. None of them can be mistaken for real output.
- MP3 podcast segments cannot be merged into one file without ffmpeg;
  `render_wav_episode` refuses MP3 explicitly. WAV concat requires
  matching encoding across segments. A failed podcast section now
  writes a partial manifest (`"complete": false`) instead of none.
- The meeting rule-based extractor is conservative: soft commitments
  become ambiguities, not actions. The model extractor validates JSON
  + quotes (full-quote verbatim check) and falls back to rule-based
  on bad output.
- Rename/move refuse on destination collision (never silently
  overwrite). Share download grants verify across processes via the
  persisted per-owner HMAC key file.
- Library index / shares JSON writes are serialised by an flock
  (`library/.lock`) on the same host; multi-host concurrent writers
  are still out of scope.
- Write guard: connector writes need a guard + scoped grant. No code
  path turns an answered `approval_id` into a grant yet (G3a gap G-8,
  inherited) — writes are deny-only until the gateway/Selena side
  builds the approval→grant redemption loop.
