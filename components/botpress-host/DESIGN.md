# Batch Assistant Bot — Design (sweep-2 idea #3, Botpress-style)

Owner order: 03:49 EET 17 Nov 2026 ("صلح كل حاجة"). STAGING ONLY — nothing
deployed, no live messaging, no real contacts touched, no live files changed.

## Problem
Abdelsalam Mohamed, Delta University pharmacy student and class leader of his
batch, is drowning in repeated batch questions during midterms (started Fri
13 Nov 2026; subjects include Biochemistry, Physiology, Psychology). Same
questions — exam schedules, lecture materials, assignments, announcements —
arrive constantly by call and message. Value target: ≥ half of daily
coordination messages answered automatically without reaching him.

## Approach: Botpress SEMANTICS, Selena/Hermes-native engine
We steal Botpress's mechanism (intent routing + flow nodes + knowledge base +
human handoff), not its runtime. No Botpress server is run: the evidence does
not require it — the flow is a small deterministic router over a curated KB,
which is cheaper, auditable, and keeps all state inside our own staging store.
A full Botpress server would add a Node service, a database, and an admin
panel for zero extra capability at this scale. If the KB grows past ~50
entries or needs non-technical editing by the owner, re-evaluate a Botpress
(or equivalent) server then — that decision is recorded, not taken now.

## Architecture
```
batchmate ──► channel adapter (WhatsApp / Selena chat, STAGING transports)
                  │  (channel, user_id) — per-user session, §36 isolation
                  ▼
           flow engine ──► intent router (keyword scoring, threshold 0.55)
                  │  confidence ≥ threshold AND KB entry status=verified
                  ├─► answer from KB (templated, as "مساعد الدفعة")
                  └─► otherwise ESCALATE: queue for owner, tell user owner
                      will answer. Reasons: low_confidence | unknown |
                      placeholder_topic (KB has no verified fact yet)
                  ▼
           escalation queue (JSONL, staging) ──► owner digest
```

## Flow engine
- Normalisation: Arabic alef/teh-marbuta/alef-maqsura unification, diacritic
  stripping, Latin lower-casing — so "إمتحان" and "امتحان" match alike.
- Scoring: each keyword has a weight (strong=2, normal=1); phrases weight 2.
  `score = min(1.0, points / 4)`. Short-message rule: ≤2 words with ≥1
  strong keyword scores 0.70 (a bare "الكويز" is unambiguous).
- Threshold: 0.55. Below it → escalate, never guess.
- Intents: `quiz`, `exam_schedule`, `lecture_materials`, `assignments`,
  `announcements`, `greeting`, `thanks`, `unknown`.

## Knowledge base (`data/knowledge_base.json`)
- Every entry carries `status`: `verified` or `placeholder`, plus `source`.
- VERIFIED facts only (re-verified live 2026-11-17 ~03:51 EET by fetching the
  page): the ANS & CVS 100-MCQ quiz is live at
  https://selena.example.com/downloads/quiz-ans-cvs/ — 100 multiple-choice
  questions, ANS & CVS Physiology, welcome page first, then "دخول للاختبار".
- EVERYTHING else (exam dates/times, lecture links, assignments,
  announcements) is `placeholder`: the bot NEVER answers it as fact. On a
  high-confidence match to a placeholder topic it replies that there is no
  confirmed information yet and escalates to the owner. Fabrication of a
  batch fact is a design violation, not a fallback.
- Filling placeholders requires real batch announcements from the owner;
  the KB loader refuses to promote a placeholder without `source` + owner
  confirmation (see `bot/knowledge_base.py:promote`).

## Escalation queue (`data/escalation_queue.jsonl`, created at runtime)
One JSON object per line: `id`, `created_at` (UTC ISO), `channel`,
`user_id` (opaque id supplied by the channel — never a real name/phone
unless the channel itself supplies it), `question` (verbatim),
`intent`, `confidence`, `reason`, `status` (`pending`/`answered`).
Owner digest: `escalation.digest_pending()` renders the pending list for
the owner to work through. Nothing is auto-sent to the batchmate beyond
the "owner will answer" holding reply.

## Identity (hard rule)
- The bot answers as "مساعد الدفعة" (batch assistant), NEVER as the owner,
  never in the owner's voice, never signing his name. Every direct answer
  is templated through `bot/identity.py`, which asserts the reply contains
  no owner-impersonation phrase (blocklist includes the owner's name in any
  first-person claim). A failing assertion raises instead of replying.
- The holding reply on escalation is: "تمام، سجّلت سؤالك وحوّلته لليدر،
  وهيرد عليك أول ما يكون متاح." — it never promises a time.

## Channels
- WhatsApp + Selena chat, designed as adapters over one `handle_message()`.
- STAGING ONLY: `bot/channels.py` ships a `StagingTransport` (records to an
  in-memory outbox, sends nothing) and a `LiveTransport` whose `send()`
  raises `RuntimeError` unconditionally. There is no env flag that enables
  live sending — enabling it requires a code change + deploy protocol +
  separate owner deploy order.

## §36 per-user isolation
- Sessions are keyed `(channel, user_id)`; history is per-user (last 5
  turns); the router is stateless across users. No cross-user read exists
  in the code. Tests prove: user A's context never appears in user B's
  replies, and an escalation entry carries only its own asker's id.

## What remains for deploy (NOT done here)
1. Owner fills KB placeholders from real batch announcements (exam table,
   lecture links, assignments) and confirms each promotion.
2. Channel wiring: real WhatsApp provider credentials + Selena chat hook —
   needs owner decision on the WhatsApp number / provider.
3. Persistent store for sessions + queue (SQLite) instead of JSONL/in-memory.
4. Deploy protocol: quiet window, backup, review sign-off, owner deploy order.
5. Live-browser / live-channel smoke test on staging numbers only.

## Fix round 2026-11-17 (review findings H1, H2, M1-M4)
- H1: promote() persists atomically (temp file + fsync + rename, .bak of
  the previous version kept), validates a non-empty answer and a real
  source (a URL, or a named batch announcement with a date), and refuses
  to overwrite a verified entry without force=True (explicit owner
  confirmation, logged).
- H2: read_all() skips and logs corrupt queue lines instead of raising;
  enqueue() fsyncs on append and takes an exclusive flock; mark_answered()
  resolves a pending item so it stops listing in the owner digest.
- M1: multi-intent messages serve the static reply AND the substantive
  question (a greeting or thanks never swallows a question in the same
  message); both word orders work.
- M2: the identity guard normalises before checking (tatweel, diacritics
  including shadda stripped; alef forms unified; whitespace collapsed)
  and the blocklist is stored normalised.
- M3: KB load validates the schema and fails closed with one clear
  ValueError (missing file, malformed JSON, missing keys, bad status,
  verified entry without an answer, duplicate ids).
- M4: keywords are deduplicated after normalisation, so equivalent
  variants count once. Static intents answer at 0.50 (one strong
  keyword); content intents need 0.55 (3 points = 0.75). Reachable
  scores: 0.25 / 0.50 / 0.70 (short-query boost) / 0.75 / 1.0.
- Tests: 40 (13 original + 27 regression), all passing on the host.
