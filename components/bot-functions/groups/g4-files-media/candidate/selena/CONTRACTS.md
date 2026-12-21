# Selena-side contract for G4 (frontend/interface only)

Selena is frontend/interface ONLY; everything in `candidate/hermes/g4/`
is Hermes backend. This file is the contract the Selena UI (built
elsewhere, e.g. by the surfaces group) calls — it is a spec, not a
live endpoint. No endpoint here exists live until Hermes deploys G4.

## Files (function 17)

| Selena action | Hermes endpoint (candidate) | Response |
|---|---|---|
| List my files | `GET /v1/files?folder=&kind=&tag=` | entries: id, name, kind, size, folder, tags, origin |
| Search files | `GET /v1/files/search?q=` | matching entries |
| Move / rename / tag / delete | `POST /v1/files/{id}/organize {action, ...}` | updated entry / `{deleted}` |
| Create share link | `POST /v1/files/{id}/share {expires_days?, max_downloads?}` | `{share_url: "/s/<token>", expires_at}` |
| Revoke share link | `POST /v1/files/shares/{token}/revoke` | `{revoked: true}` |
| List my shares | `GET /v1/files/shares` | shares with `active`, `download_count` |
| Open a share link | `GET /s/<token>` | 302 to a 5-min signed download grant, or uniform 404 |

Rules the UI must respect: share links are capability URLs — the UI
shows the full token only once at creation; a revoked/expired link
renders as "not found" (never "expired" vs "revoked" — no oracle).
Default expiry shown to the user is 7 days.

## Notes (function 18)

| Selena action | Hermes endpoint (candidate) |
|---|---|
| Search notes | `POST /v1/notes/search {provider, query}` |
| Read a note | `GET /v1/notes/{provider}/{id}` → `{text}` |
| Create a note | `POST /v1/notes {provider, title, text?, parent_id?}` |
| Append to a note | `POST /v1/notes/{provider}/{id}/append {text}` |
| Connect a provider | per-user OAuth connect flow (G3a's flow; G4 consumes the vault) |

Providers: `google_drive`, `google_docs`, `notion`. Unconnected
provider → the UI offers the connect flow; it never shows a raw token.

## Media (function 19)

| Selena action | Hermes endpoint (candidate) |
|---|---|
| Generate image | `POST /v1/media/image {prompt, size?, quality?}` → `{entry_id, model}` |
| Text to speech | `POST /v1/media/speak {text, voice?, format?}` → `{path}` |
| Create podcast | `POST /v1/media/podcast {title, sections[]}` → `{segments, manifest}` |
| Translate | `POST /v1/media/translate {text, source, target, glossary?}` → `{translation}` |

Images/audio land in the user's workspace and appear in their Library
(origin `generated`). Translation languages are ISO 639-1 codes.

## Meetings (function 20)

| Selena action | Hermes endpoint (candidate) |
|---|---|
| Summarise a meeting | `POST /v1/meetings/summarize {title, transcript, date?, attendees?}` → `{path, summary}` |

The summary renders as: Summary → Decisions → Action items table
(Owner | Task | Due | Priority) → Open questions → Needs confirmation.
`needs_review: true` is always set — the UI must show the summary as a
DRAFT needing human approval before sharing or filing anywhere.
