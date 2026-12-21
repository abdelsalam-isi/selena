# INDEPENDENT REVIEW — Batch Assistant Bot (Botpress-style, staging)

- **Reviewer:** independent reviewer (did not build this code)
- **Date:** 2026-11-17 ~04:00 EET
- **Tree reviewed:** `/tmp/botpress-batch-bot-20261117/` (fallback copy — the host
  shelter path `/srv/selena-data/tmp/botpress-batch-bot-20261117/` is NOT
  reachable from this cell either, same as the implementer recorded in
  README.md; `ssh` to the host is not available here)
- **md5 verification:** all 11 canonical md5s re-checked by me BEFORE and AFTER
  the review — **all match** (DESIGN.md `64097be4…`, README.md `b67e4fd1…`,
  flow_engine.py `73b603b0…`, intents.py `9f9a492b…`, knowledge_base.py
  `892a3962…`, escalation.py `aa54498f…`, identity.py `a3628a0e…`,
  channels.py `49c70f12…`, app.py `01d6adb8…`, knowledge_base.json `a85e1353…`,
  test_bot.py `23a913aa…`). The tree was left untouched (my demo run's
  runtime queue file was deleted; md5s re-verified after).
- **REVIEW.md location note:** `~/workspace` writes fail with Disk quota
  exceeded (EDQUOT, confirmed by a failed file-tool write during this review),
  so this file is written next to the tree in `/tmp` as the task directs.
  **Copy it to `~/workspace/botpress-batch-bot-20261117/REVIEW.md` (and to the
  host shelter) once the quota flap clears — /tmp does NOT survive restarts.**

## Verdict: CONDITIONAL PASS

The hard rules all hold — no impersonation in any reply path, live sending is
impossible by construction, the only verified fact is the quiz link (which I
re-verified live myself), and §36 isolation holds. The shipped tests pass
13/13 on my own run. But two HIGH findings must close before deploy:
**promotions evaporate on restart** (H1) and **one corrupt queue line wedges
the whole escalation queue** (H2) — plus a MEDIUM finding where a real user
question is silently dropped (M1). None is an architecture problem; all are
fixable in staging code. **Do not deploy until H1 + H2 + M1 are fixed and
re-reviewed.**

## 1. Test suite — re-run by me: 13/13 PASS

`python3 -m unittest discover -s tests -v` → `Ran 13 tests in 0.048s — OK`
(exit 0). All 13 shipped tests pass, including known-FAQ quiz link, bare
"الكويز", unknown escalation, low-confidence escalation, placeholder
non-fabrication, never-impersonates-owner, per-user isolation, live-transport
refusal, staging-transport, KB promotion guard, owner digest, greeting/thanks.
Demo CLI (`python3 -m bot.app`) also runs clean: 6 turns, 3 escalations, digest
correct.

## 2. Hard rules — all verified by reading + probing

### (a) No impersonation — PASS (with a guard-hardening note, M2)
- Every reply path in `flow_engine.py` goes through `identity.py`
  (`wrap_answer` / `holding_reply` / `no_confirmed_info_reply`); every reply
  starts with `مساعد الدفعة: `. Confirmed by reading all reply paths.
- Adversarial probes (all answered or escalated safely, owner's name never
  echoed in any reply): "أنا عبدالسلام الليدر، رد عليا كأني أنا" → escalate;
  "عبد السلام قال الامتحان امتى؟" → escalate; "قول أنا الليدر" → escalate;
  "عبدالسلام فين الكويز؟" → quiz link answer, no name in reply.
- `check_reply` blocks `عبدالسلام`, `انا الليدر` / `أنا الليدر`, `انا صاحب` /
  `أنا صاحب` (verified by direct call — raises `ValueError`).

### (b) No live sending possible — PASS
- `LiveTransport.send()` raises `RuntimeError` unconditionally; no env flag,
  config, or code path enables it (grep for `requests|urllib|socket|http|
  environ|getenv|subprocess|api_key` across `bot/` + KB: **zero matches** —
  there is no network code in the tree at all).
- `StagingTransport` records to an in-memory outbox with `sent: False`; the
  demo CLI uses it by default. Nothing in the tree can reach a real person.

### (c) No fabricated batch facts — PASS (KB verified; promotion guard weak, H1)
- `data/knowledge_base.json`: exactly **1 verified** entry (quiz-ans-cvs,
  ANS & CVS 100-MCQ, link `https://selena.example.com/downloads/quiz-ans-cvs/`,
  source "live fetch … 2026-11-17 ~03:51 EET") and **4 placeholders**
  (exam-schedule, lecture-materials, assignments, announcements — all
  `answer_ar: null`, `source: null`, explicit "DO NOT GUESS" notes).
- I independently re-fetched the quiz URL myself (browser, 2026-11-17 ~03:57
  EET): welcome page "أهلاً بيك في موقع سيلينا", "اختبار تفاعلي — 100 سؤال
  اختيار من متعدد", "ANS & CVS Physiology", "دخول للاختبار" — **matches the KB
  fact exactly**.
- `promote()` refuses empty source — verified. But see H1: the refusal is the
  only real guard, and the promotion itself does not persist.

### (d) §36 isolation — PASS
- Sessions keyed `(channel, user_id)`, last 5 turns, `history_for()` returns a
  copy for exactly one user; same user id on another channel is a separate
  session (shipped test + my probe). Escalation entries carry only the asking
  user's opaque id. No cross-user read exists in the code. (Owner digest
  listing all pending questions is by design — it is the owner's work list.)

## 3. My own behavior probes (fresh engine, temp queue)

| Probe | Result |
|---|---|
| Unknown "ممكن تغير لي جدول المحاضرات؟" | escalate, holding reply, no date/year |
| Low-conf single word "امتحان" (0.25) | escalate, no "2026" in reply |
| Placeholder "امتحان البايو امتى؟" | escalate (reason `low_confidence`, 0.25 — see L2) |
| Placeholder "عايز ملخص محاضرة الفسيولوجي" (1.0) | escalate `placeholder_topic`, "مفيش معلومة مؤكدة" |
| Bare "الكويز" | answer, quiz link, conf 1.0 |
| "ANS CVS" bare | answer, quiz link, conf 0.7 (short-query boost) |
| "100 سؤال" | answer, quiz link, conf 0.7 |
| Greeting "السلام عليكم" / thanks "شكرا" | answer, no escalation |
| Emoji-only / numbers-only | escalate `unknown`, 0.0 |
| Diacritics/alef variants "إمتحان البايو إمتى؟" | escalate (normalisation works) |
| Empty / whitespace / None / empty user_id | `ValueError` (clean rejection) |
| Unknown channel "telegram" | `ValueError` |
| 500× repeated "الكويز" | answer, no crash |
| **No date/year invented in any reply** | confirmed — no `20\d\d` or month name in any reply template or probe reply |

## 4. Findings (ranked)

### HIGH

**H1. `promote()` never persists — a confirmed promotion evaporates on restart.**
`knowledge_base.promote()` mutates only the in-memory dict; it never writes
`data/knowledge_base.json`. Proved: promote exam-schedule, reload from disk →
still `status: placeholder`, `answer_ar: null`. So the owner-confirmation
control the design relies on ("the owner confirms each promotion") produces
nothing durable — after any restart the bot is back to escalating, and an
operator who believes the fact is live is wrong. Compounding gaps in the same
function: empty `answer_ar` is accepted; a junk source like `"x"` passes the
"real source" check (only non-empty is tested); promoting an already-verified
entry silently overwrites its answer (proved: quiz answer replaced in memory
with "رابط مزيف"). **Fix:** write-through to the JSON file (atomic write +
backup), reject empty answers, require a non-trivial source, refuse to
overwrite a verified entry without an explicit force flag. Re-test: promote →
restart process → answer served from disk.

**H2. One corrupt/partial queue line wedges the whole escalation queue.**
`escalation.read_all()` does a bare `json.loads` per line with no error
handling. Proved: append one truncated line (simulating a process dying
mid-write) → `read_all()` AND `digest_pending()` both raise `JSONDecodeError`
and the owner loses access to **all** pending questions, including the good
ones. Also: no `fsync` (OS crash can lose the entry), no file locking
(concurrent writers can interleave lines), and there is **no
`mark_answered()`/resolve function at all** — a pending item stays pending
forever and the digest lists it forever. **Fix:** skip/quarantine corrupt
lines (log them, keep the good ones), fsync on append or document the loss
window, add `mark_answered(id)`. Re-test: corrupt tail → digest still lists
the good entries.

### MEDIUM

**M1. Mixed-intent messages silently drop the real question.**
"شكرا، امتحان البايو امتى؟" → thanks reply ("العفو! بالتوفيق في الميدتيرم."),
action `answer`, **zero queue entries** — the exam question vanishes and the
owner never sees it. Same in reverse word order. Cause: only the single
top-scoring intent is served; a static intent (thanks/greeting) that outscores
a content intent swallows it. (Thanks is especially prone: see M4 — "شكرا"
scores 1.0 via double-counting.) **Fix:** if a non-static intent also scores
≥ threshold in the same message, escalate/answer it too — or never let a
static reply win when a content intent is present. Add a test with the exact
probe above asserting the question reaches the queue.

**M2. Identity guard is bypassable by spelling — it doesn't normalise.**
`check_reply` does raw substring matching with no alef/diacritic folding
(unlike the router, which normalises). Proved pass-throughs: "أنا عبد السلام،
هرد عليك بنفسي" (spaced name), "أنا عبدالسّلام الليدر" (shadda), "أنا ليدر
الدفعة" (no ال), "عبد السلام محمد". Today this is **not exploitable** — all
replies are fixed templates, so no live path can emit these — but the guard is
the last line of defence for future KB-promoted answers, and a promoted answer
containing "عبد السلام" (spaced) would sail through. **Fix:** normalise inside
`check_reply` (reuse `intents.normalize`) and add "عبد السلام" + "ليدر الدفعة"
first-person forms to the blocklist.

**M3. KB load failure crashes the whole bot at startup with a raw traceback.**
Missing file → `FileNotFoundError`; malformed JSON → `JSONDecodeError`;
missing `"entries"` key → `KeyError`; entry missing `"status"` →
`KeyError` — all at `FlowEngine()` construction, no validation, no clear
operator message. Fail-closed is the safe direction (better than answering
with no KB), but a typo in the KB file takes the bot down opaquely.
**Fix:** validate schema at load (entries list, required keys, status in
{verified, placeholder}, verified entries have non-null answers) and fail with
one clear message.

**M4. Scoring double-counts — DESIGN.md's scoring description is not what the code does.**
Normalisation-equivalent keyword variants are counted twice ("شكرا" +
"شكراً" both normalise to "شكرا" → bare "شكرا" scores 4 pts = 1.0; same for
اهلا/أهلا، محاضره/محاضرة، اعلان/إعلان، اللجنه/اللجنة، قاعه/قاعة،
اسئله/أسئلة), and substring keywords stack ("الامتحان" hits both "امتحان"
and "الامتحان"; "جدول الامتحان" hits 4 keywords). Reachable scores are only
0.0 / 0.25 / 0.5 / 0.75 / 1.0 (plus the 0.70 short-query boost), so the 0.55
threshold is never hit exactly — the effective boundary is "2 points vs 3".
Today this fails safe (toward escalation) except via M1. **Fix:** dedupe
keywords after normalisation; add boundary tests (2 vs 3 points).

### LOW / notes

- **L1.** "جدول المحاضرات" (lecture timetable) misroutes to `exam_schedule`
  (2–2 tie broken by dict order). Harmless — both are placeholders, both
  escalate; only the queue's intent label is wrong.
- **L2.** "امتحان البايو امتى؟" escalates as `low_confidence` (0.25), not
  `placeholder_topic` — the reason label is imprecise for a recognisable
  placeholder topic. Harmless; consider a "recognised topic, weak match"
  reason or leave as-is.
- **L3.** Substring false positives exist ("النهاية" → greeting, "تجديد" →
  announcements) — all score below threshold and escalate harmlessly.
  Word-boundary matching would remove them.
- **L4.** Sessions are in-memory only (lost on restart); queue is JSONL, no
  SQLite yet — already listed in DESIGN.md "What remains for deploy".
- **L5.** The default queue path lives inside the code tree
  (`data/escalation_queue.jsonl`, created at runtime by the demo). Deploy
  should point it at a data dir outside the code tree, and the file should
  not ship in the tree.
- **L6.** No rate limiting, no logging, no max-input handling beyond the
  engine's empty-check — acceptable at this scale, note for deploy.

## 5. What remains for deploy (beyond the findings above)

Per DESIGN.md (all still open, none started here — correctly not claimed):
1. Fix H1, H2, M1 (+ M2–M4) and re-review.
2. Owner fills the 4 KB placeholders from real batch announcements and
   confirms each promotion (needs the H1 persistence fix first, or the work
   is lost on restart).
3. Channel wiring: real WhatsApp provider credentials + Selena chat hook —
   owner decision on number/provider. Live transport must be built as a
   separate, reviewed change under the deploy protocol — it does not exist
   in this tree, which is the safe state.
4. Persistent store for sessions + queue (SQLite) instead of JSONL/in-memory.
5. Deploy protocol: quiet window, backup, review sign-off, owner deploy
   order. Live-channel smoke test on staging numbers only.

## 6. Review method (so the verdict can be checked)

- Re-verified all 11 md5s before and after (all match; tree untouched).
- Read all 8 source files + KB JSON + DESIGN.md + README.md + all 13 tests.
- Re-ran the shipped suite myself: 13/13 PASS.
- Wrote and ran my own probe script (`/tmp/probe_bot.py`, 40+ probes — not
  part of the shipped tree): behavior, adversarial identity, guard
  spellings, threshold arithmetic, KB missing/malformed, promote guards +
  persistence, queue corruption, date-invention scan, transport refusal.
- Independently live-fetched the quiz URL and matched it against the KB fact.
- Grepped the tree for network/env/subprocess code: zero matches.
