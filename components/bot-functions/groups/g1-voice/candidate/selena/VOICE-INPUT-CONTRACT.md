# Voice input — Selena frontend contract (SPEC ONLY, candidate G1)

> Selena is frontend/interface ONLY. This document specifies the
> minimal Selena-side change; the implementation lives in the Selena
> web tree and is NOT part of this candidate (no web-tree code was
> written here). The Hermes side (transcription + turn wiring) is
> `candidate/hermes/stt/`. Live Mode / Gemini Live is untouched.

## What the user gets

1. **Mic button in the chat compose box** (next to the existing send
   button; button positions never move — shape/style only). Tap and
   hold (or tap to toggle) to record. The existing file-attach chips
   stay inside the compose box; the transcript chip joins them there.
2. While recording: a live recording indicator (elapsed time, cancel).
   On release the audio is sent; the transcript appears as a chip
   **inside the compose box** ("what I said"), editable/deletable
   before sending — the user sees what the machine heard before it
   becomes a turn. Tapping send submits it as a normal text turn.
   (Auto-send on release is NOT the default: a wrong transcript
   must never become a turn the user cannot correct.)
3. **Empty/silence**: if Hermes answers `status: "empty"`, show the
   Arabic message from the response (`لم أسمع شيئًا، جرّب التحدث
   مجددًا.`) inline under the compose box. No turn is created.
4. **File transcription**: an uploaded audio file (`.wav/.mp3/.m4a/
   .ogg/.opus/.webm/.flac`, ≤ 25 MB) gets a "transcribe" action in
   the attachment menu; the transcript opens as a readable view
   with copy + "chat about this transcript" (which starts a normal
   text turn with the transcript attached).

## Endpoints (Hermes; gateway route to be added at deploy time)

### `POST /v1/stt/voice-turn`

Request: `multipart/form-data`, field `audio` (the recorded blob),
optional field `language` (`ar`, `ar-EG`, `en`, or omitted for
auto-detect). The browser records with `MediaRecorder`, which
produces `audio/webm` (Opus) in Chrome/Android and `audio/mp4` in
Safari — both are accepted by the engine.

Response `200`:

```json
{
  "status": "ok",
  "transcript": {"text": "...", "segments": [{"start": 0.0, "end": 1.2, "text": "..."}], "language": "ar"},
  "turn": { "...gateway turn result..." },
  "user_message": null
}
```

`status: "empty"` → `turn: null`, `user_message` = Arabic string to
display. `4xx` validation errors (`empty audio`, `too large`,
`too long`) → show the message inline; `5xx` provider errors →
show the generic send-error text and keep the recording available
for retry (never silently drop the user's voice note).

The gateway route is a thin adapter: authenticate the user
(§36 owner scope from the session ticket), call
`hermes.stt.handle_voice_turn(user_id, audio_bytes, turn_runner=...)`,
return the dict. The recorder-to-route audio is **not** stored.

### `POST /v1/stt/transcribe-file`

Request: `multipart/form-data`, field `file` (audio file), optional
`language`. Response `200` = the transcript record
(`id`, `filename`, `title`, `text`, `segments`, `language`,
`audio_seconds`, `provider`, `model`, `transcript_path`,
`created_at`). Files over ~5 minutes SHOULD be run as a background
task (task store, function 6) with the record id returned
immediately; the client polls the record endpoint until `text` is
present. That async variant is a gateway decision, not an engine
change — the handler already returns the same record shape.

## Behaviour rules (binding on the frontend build)

- Transcript chips sit **inside** the compose box (owner rule,
  2026-11-01). Never render the transcript as a separate bubble
  above the box.
- Never auto-send a transcript the user has not confirmed.
- Never show provider/model names, timings, or error internals on
  any user-facing surface. Errors are one plain sentence.
- Voice is additive: text input, Live Mode, and file attach keep
  working exactly as they do today.
- The mic button honours the existing quota UI: a voice turn debits
  exactly like the text turn it becomes (the 300,000 / 300,000
  counter moves on the turn, not on the recording).

## Out of scope for this contract

- Live Mode / Gemini Live (live, untouched); realtime streaming
  transcription (the engine is request/response; streaming is a
  future phase if the 2 s bar demands it).
- Speaker diarization in the UI (the Gemini backend can produce it
  for files, but no UI is specified until a need is shown).
