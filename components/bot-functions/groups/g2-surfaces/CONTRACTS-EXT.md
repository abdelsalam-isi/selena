# G2 — Surfaces contract extension (v1.1 additions, CANDIDATE SPEC)

**Status:** CANDIDATE. Extends W39 `CONTRACTS.md` (`surfaces/v1`); it does
not replace it. Everything in W39 §1–§8 still stands: same transport
(`platform.call`, `service: "surfaces"`), same envelope, same error
codes, same §36 isolation rule, same per-user workspace layout. New
endpoints below are additive; no W39 field changed shape.

**Owner order 2026-11-11 ~02:36 EET** ("build the full Muse functions
list") answers the W39 open question (whether to build the surfaces at
all). This extension is therefore built, not merely proposed — but it
is still CANDIDATE-ONLY: the deploy ban stands (no intelligence deploy
before benchmark attempt 4) and the §36 gate still holds for any live
install.

## §9 — Goals (Function 11, NEW)

### 9.1 Shapes

```jsonc
// Goal (list item == detail item; progress/pace are Hermes-computed)
{
  "id": "goal_…", "title": "مراجعة الكيمياء الحيوية",
  "category": "study",            // health|study|career|finance|personal|family|other
  "status": "active",             // active|paused|done|abandoned
  "target_date": "2026-11-20T00:00:00Z",   // nullable
  "created_at": "…", "updated_at": "…",
  "milestones": [
    { "id": "ms_…", "title": "الفصل 1", "due": null,
      "weight": 3, "done": true, "done_at": "…" }
  ],
  "check_ins": [
    { "id": "ci_…", "at": "…", "note": "أنهيت الفصل 1",
      "milestone_id": "ms_…" }   // nullable
  ],
  "progress": 0.75,               // milestone-weighted, [0,1]
  "pace": "behind",               // on_track|at_risk|behind|unknown
  "milestones_done": 1, "milestones_total": 2
}
```

Progress = Σ weight(done milestones) / Σ weight(all); no milestones →
0 unless status is `done` (then 1). Pace vs `target_date`:
expected = elapsed/total; `on_track` if progress ≥ expected − 0.10,
`at_risk` if ≥ expected − 0.25, else `behind`; no target / closed goal
→ `unknown`.

### 9.2 Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/v1/surfaces/goals?limit=&cursor=` | — | list envelope, `created_at` desc |
| POST | `/v1/surfaces/goals` | `{title, category?, target_date?, milestones?[{title, due?, weight?}]}` | `201`, the goal |
| PATCH | `/v1/surfaces/goals/{id}` | `{title?, category?, status?, target_date?}` | `200`, the goal |
| DELETE | `/v1/surfaces/goals/{id}` | — | `200 {"ok": true}` |
| POST | `/v1/surfaces/goals/{id}/check-in` | `{note?, milestone_id?}` | `200`, the goal |

Validation failures → `400 bad_request` with a plain Arabic message.
Unknown id / cross-user id → `404 not_found` (§36, same shape).
A check-in on a closed goal → `400`. A check-in naming an unknown
milestone → `404`. Titles ≤ 200 chars, notes ≤ 1000 chars, weights
clamped to 1–10.

## §10 — Library (Function 12, NEW)

The Library is a per-user collection INDEX, not a file store: Hermes
scans the caller's own `artifacts/`, `uploads/`, `media/` dirs plus the
goals/ideas collections (as `kind: "note"` entries). Files are never
moved, copied, or re-served by this endpoint; `content_url` stays null
until the serving layer fills it for an already-Hermes-served path.

```jsonc
{
  "id": "lib_uploads_…", "title": "lecture-notes.pdf",
  "kind": "document",   // document|image|audio|video|file|artifact|note
  "source": "uploads", "mime": "application/pdf",
  "size_bytes": 40960, "created_at": "…",
  "tags": ["lecture", "notes"],   // from filename + parent dir
  "content_url": null, "origin": "uploads"
}
```

| Method | Path | Response |
|---|---|---|
| GET | `/v1/surfaces/library?limit=&cursor=&q=&kind=` | list envelope, `created_at` desc; `q` = substring over title/tags; `kind` filters |

Max 500 entries. Symlink escape out of the caller workspace is refused
(entry skipped, never followed). Unknown entry id → `404 not_found`.

## §11 — Feed writer (Function 9, completing W39)

W39 §2.3 (list) is unchanged. Additions:

| Method | Path | Response |
|---|---|---|
| POST | `/v1/surfaces/feed/{id}/read` | `200`, the item (`{read: true|false}`) |
| POST | `/v1/surfaces/feed/run-slot` | `200 {"ok": true, "item": …, "created": bool}` — scheduler entry, NOT a user button |

Generation (Hermes `feed_writer.run_slot`, called by the function-6
scheduler — no new daemon, no polling):
- Slots: `morning` → digest 06:00, `evening` → summary 18:00,
  `weekly` → digest Monday 06:00 (UTC). Cron lines in the module.
- **Deterministic first:** signals come only from the caller's own
  workspace (goals due/overdue, milestones due ≤ 2 days, newest
  artifacts, proposed ideas). The digest is always producible with no
  LLM. An LLM curation pass is a replaceable port (`curate(signals)`)
  defaulting to identity; it may only rank/trim/summarise, never
  invent items.
- **Idempotent:** slot key = kind + UTC date; a second run for the same
  slot returns the existing item (`created: false`), never a duplicate.
- Empty day → the slot-titled item with a "no news today" summary.
- Wire shape is exactly W39 §2.3; writer bookkeeping fields
  (`slot_key`, `slot`, `signal_count`) are stripped from list output
  and from the run-slot response alike (the scheduler's internal
  `run_slot()` return keeps them; only the wire response is stripped).

## §12 — Ideas build (Function 10, completing W39)

W39 §5 reserved `POST /v1/surfaces/ideas/{id}/build` as spec. It is
now BUILT (candidate):

| Method | Path | Response |
|---|---|---|
| POST | `/v1/surfaces/ideas/{id}/build` | `202 {"ok": true, "status": "building", "artifact_id": null}` while building; `200 {"ok": true, "status": "done", "artifact_id": "art_…"}` when done |
| POST | `/v1/surfaces/ideas/{id}/accept` | `200`, the idea (`proposed → accepted`) |
| POST | `/v1/surfaces/ideas/{id}/re-propose` | `200`, the idea (`declined → proposed`) |
| POST | `/v1/surfaces/ideas/{id}/decline` | `200`, the idea |
| POST | `/v1/surfaces/ideas` | `201`, the idea (agent normally proposes; create exists so the build path is testable) |

State machine: `proposed → accepted → building → done`;
`proposed/accepted → declined`; `declined → proposed` (re-propose
only). `done` is terminal. All transitions are enforced by the
`TRANSITIONS` table in `ideas_build.py` — any other move answers
`400 bad_request` (e.g. accepting an already-accepted idea, or
re-proposing a proposed idea). Re-POST on `building`/`done` replays the
current state (idempotent — never a second build or second artifact).
A declined idea → `400` on build (re-propose first). Unknown/cross-user
id → `404 not_found`.

**Approval gate (fail-closed):** a build spends agent work, so it goes
through an approval hook. The candidate default DENIES
(`403 approval_required`, plain Arabic in the client) until the
Sentinel approval channel (W23) is wired in. The client offers the
button; Hermes decides. A failed build resets the idea to `accepted`
(never stranded in `building`).

**Builder port:** `DeterministicBuilder` (default, testable) writes a
markdown plan artifact into the caller's artifacts collection, linked
via `built_artifact_id` — renderable by the existing W39 artifact
view. `FrontAgentBuilder` is the interface for a live-agent build
(function 5); it raises `NotImplementedError` here rather than faking
a live spawn — live builds need §36 re-proof + Sentinel + hiring.

## §13 — Versioning

Contract version: `surfaces/v1` + this G2 extension (v1.1 additions).
No W39 field changed; a client that only knows W39 keeps working.
Breaking changes still ship as `v2` per W39 §7.
