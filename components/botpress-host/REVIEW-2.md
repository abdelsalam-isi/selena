# INDEPENDENT REVIEW-2 — Batch Assistant Bot, fix round re-review (staging)

- **Reviewer:** independent reviewer (did not write the fixes; did not write the original build)
- **Date:** 2026-11-17 ~04:20 EET
- **Tree reviewed:** `/srv/selena-data/tmp/botpress-batch-bot-20261117/` (canonical host path, reached via SSH)
- **Original review:** `REVIEW.md` (md5 `2c87397c0ac3e1d40dcea1920a898bcc`, re-verified unchanged)
- **Implementer claim under test:** all six findings H1/H2/M1–M4 fixed, 40/40 tests pass
- **md5 verification:** all 12 canonical md5s re-checked by me BEFORE and AFTER this review — **all match the implementer's reported values exactly** (DESIGN.md `6b955e67…`, README.md `275abd2f…`, app.py `a846999c…`, channels.py `49c70f12…` (unchanged), escalation.py `789eec64…`, flow_engine.py `d2b0ffd1…`, identity.py `3d97762d…`, `__init__.py` `af6dbbb9…` (unchanged), intents.py `6437dbef…`, knowledge_base.py `b49d27ba…`, knowledge_base.json `a85e1353…` (unchanged), test_bot.py `247f0dba…`). The shipped tree was left untouched by my probes: all destructive probes ran on copies under host `/tmp/review2_097a3em6/`; no queue file, `.bak`, `.lock` or `.tmp` was left in the shipped tree (verified by `ls` after the review).
- **This file** is written on the host tree as the task directs (local `~/workspace` writes are EDQUOT-blocked tonight).

## Verdict: CONDITIONAL PASS

The implementer's claim is **substantially true**: I re-ran the suite myself (**40/40 PASS**), re-proved every one of the six findings fixed with my own probes, and all hard rules hold. **One new finding (N1) blocks deploy**: `promote()` accepts and persists an answer containing the owner's name, and every later turn on that intent then raises `ValueError` from the identity guard instead of replying — a crash loop for that intent, created by one bad promotion. It fails closed on safety (the name is never sent), and the fix is small (validate the answer through the identity guard at promotion time, plus one test). **Deploy after N1 is fixed and re-verified; nothing else blocks.**

## 1. Test suite — re-run by me: 40/40 PASS

`python3 -m unittest discover -s tests -v` on the host → `Ran 40 tests in 0.139s — OK` (exit 0). The 13 original tests are all present under their original names with the same behaviour assertions (known-FAQ quiz link, bare quiz word, unknown escalation, low-confidence escalation, placeholder non-fabrication, lecture placeholder, never-impersonates-owner, per-user isolation, live-transport refusal, staging-transport, KB promotion guard, owner digest, greeting/thanks). The 27 new regression tests break down as claimed: H1 ×8, H2 ×3, M1 ×3, M2 ×3, M3 ×7, M4 ×3 (= 27; 13 + 27 = 40).

## 2. Per-finding verdicts (all re-proved by my own probes, not by reading tests)

### H1. `promote()` persists — PASS
- Promoted `exam-schedule` in one process, reloaded from disk in a **fresh process** → `status: verified`, answer `الامتحان يوم الأحد 9 صباحا` survived; the engine then serves that answer. Proved by subprocess, not in-process reload.
- `.bak` exists and holds the previous placeholder version; no `.tmp` left behind. Write path is temp file + fsync + rename + dir fsync (read in code, behaviour confirmed).
- Empty/whitespace answer refused (`ValueError`); junk sources refused: `"x"`, `""`, `"إعلان الدفعة"` (no date), `"2026-11-17"` (bare date), `"مصدر غير معروف"`.
- Overwriting the verified quiz entry without `force` refused, on-disk answer unchanged. `force=True` overwrites, logs a `WARNING` containing `force=True`, and the overwrite persists on disk. Unknown id still raises `KeyError`.
- See N2 for a (non-blocking) weakness in what counts as a "real source".

### H2. Corrupt queue line no longer wedges the queue — PASS
- Injected a truncated line, a non-JSON line, `42`, and a valid-JSON-but-incomplete object into a **copy** of a queue with 2 good entries: `read_all()` returned exactly the 2 good entries (corrupt lines logged with line numbers), `digest_pending()` listed both good questions (`أسئلة معلّقة (2)`).
- Real fsync on append + `fcntl.flock` (exclusive for writes, shared for reads) present in code; my own concurrent run (5 threads × 10 appends) produced 50 intact entries, zero errors, zero interleaving.
- `mark_answered(id)` exists, sets `status: answered` + `answered_at`, drops the item from `pending()` and from the digest; unknown id raises `KeyError`. The atomic rewrite drops lines that were already unparseable (documented in the code; those lines were invisible to readers already).

### M1. Mixed-intent messages no longer drop the question — PASS
- `"شكرا، امتحان البايو امتى؟"` **and** `"امتحان البايو امتى؟ شكرا"`: both → escalate, intent `exam_schedule`, reply contains the thanks acknowledgment (`العفو!`) **and** the holding reply, **exactly 1** queue entry with intent `exam_schedule`.
- Greeting + quiz (`"السلام عليكم، فين لينك الكويز؟"`) → answer, quiz link, greeting text, **0** queue entries, `static_intent: greeting`.
- Extra probe: thanks + lecture question → thanks ack + exactly 1 entry, intent `lecture_materials`.

### M2. Identity guard normalises — PASS
- All spelling variants blocked by direct `check_reply` call (`ValueError`): `"أنا عبد السلام…"`, `"عبدالسّلام"` (shadda), `"أنا ليدر الدفعة"`, tatweel `"عبدالسـلام"` / `"انا الليـدر"`, `"أنا اللّيدر"`, double-space `"أنا  عبد  السلام"`, `"عبد السلام محمد قال كذا"`, `"أنا صاحب الدفعة"`, bare `"عبدالسلام"`.
- Legit replies still pass: holding reply, no-confirmed-info reply, `wrap_answer` of the quiz text — all start with `مساعد الدفعة:`.
- Adversarial engine probes (7): none leaked the owner's name or a first-person leader claim in any reply; every reply starts with `مساعد الدفعة:`. (Observation R4: inputs that are impersonation attempts are sometimes answered with the fixed greeting template because `سلام` inside the name scores as greeting — safe, the reply is a template and the input is never echoed.)
- Residual gap in the same area is N1 (promotion path, not the guard itself).

### M3. KB load fails closed with one clear `ValueError` — PASS
- Each case verified against temp KB files: missing file (`…not found…refusing to start serving without a KB`), malformed JSON (`…is not valid JSON…`), missing `entries` key, entry missing `status`, bad status (`invalid status 'draft'`), verified entry without `answer_ar`, duplicate ids — all raise exactly `ValueError` (type asserted, no `FileNotFoundError`/`JSONDecodeError`/`KeyError` leaks). Two extra cases I added also pass: top level not an object, `entries` not a list.
- Demo CLI on a **copied tree** with a broken KB: exit code **1**, stderr `ERROR: cannot start — knowledge base is not valid JSON: …`, **no traceback**.

### M4. Scoring dedup + threshold boundary — PASS (with a verified caveat)
- `"شكرا شكراً جزيلاً"` → thanks **0.50** (2 pts, not the old 4 pts = 1.0); `"اهلا أهلا بيك"` → greeting **0.50**. Variants that normalise to the same form count once.
- Boundary is real for multi-word messages: 2 pts → 0.50 escalates (`"ممكن تغير لي جدول المحاضرات؟"`), 3 pts → 0.75 served (`"امتحان ميدتيرم امتى"`), verified at engine level (escalate `low_confidence` vs `placeholder_topic`).
- **STATIC_THRESHOLD 0.50 — assessed sound, not a hole.** (a) Static replies are non-factual fixed templates. (b) Content intents always take precedence: any content hit is served/escalated and the static reply is only a prefix — a static reply can no longer swallow a question (M1). (c) It preserves pre-fix behaviour for bare `"شكرا"` / `"السلام عليكم"`, which already answered (old double-count 1.0 / short-query boost 0.70). The only new answers are long static-only messages, which is the intended conversational behaviour.
- **Caveat (verified, harmless):** the pre-existing short-query boost (≤2 words, ≥2 pts → 0.70) means 2 points *can* serve in short messages — e.g. `route("جدول")` = 0.70. I verified the only consequence is a reason-label difference for placeholders (still escalates, no fabrication) and the intended answer for quiz. The shipped boundary test deliberately uses >2-word inputs; the boost is documented in code and in the test comment.
- Substring stacking across *different* keywords remains (M4 deduped only normalisation-equivalent variants — e.g. `"الامتحان"` still hits both `"امتحان"` and `"الامتحان"`). Verified harmless: it only pushes toward serving, serving a placeholder still escalates, and the only verified intent is quiz with genuinely quiz-related keywords.

## 3. Hard rules — all PASS

- **No impersonation:** every reply path goes through `identity.py`; all 7 adversarial engine probes + 12 guard variants clean (see M2). No reply in any of my ~90 probes contained the owner's name or a first-person leader claim. No `20xx` year/date invented in any reply (scanned all probe replies).
- **No live sending possible:** `LiveTransport.send()` raises `RuntimeError` unconditionally (called it myself). Grep across `bot/` + `tests/` for `requests|urllib|socket|http|environ|getenv|subprocess|api_key|os.system|eval|exec` → **zero matches** in source (only local `open()` file IO and a docstring mentioning "no environment flag"). There is no network code in the tree at all. `StagingTransport` records `sent: False` only.
- **KB facts:** shipped KB is exactly **1 verified** (quiz-ans-cvs, ANS & CVS 100-MCQ, `https://selena.example.com/downloads/quiz-ans-cvs/`) + **4 placeholders**; md5 still `a85e13532a88329c086bddee6d7d17c1`. I independently live-fetched the quiz URL myself: welcome page `أهلاً بيك في موقع سيلينا`, `اختبار تفاعلي — 100 سؤال اختيار من متعدد`, `ANS & CVS Physiology`, `دخول للاختبار` — **matches the KB fact exactly**.
- **§36 isolation:** per-user `(channel, user_id)` sessions, last 5 turns; `history_for()` returns a copy (mutating the returned list does not poison the session — verified); same user id on another channel is a separate session; escalation entries carry only the asking user's id (verified: 1 entry, `user_id: bob` only).

## 4. `test_kb_promotion_requires_source` re-point — verified, PASS

The original test's assertions are intact (verified count 1, placeholders 4, empty source refused, dated announcement accepted and promoted) and it now runs on a throwaway copy of the KB (`shutil.copy` to a temp dir) instead of the shipped file. The shipped KB was **not polluted**: md5 `a85e1353…` before, during, and after the full suite + all my probes.

## 5. My own probe results

Own probe script (`/tmp/review2_probe.py` on the host, 84 checks, written by the reviewer): **83 pass, 1 fail** — the single fail is N1 below. Coverage beyond the shipped tests: fresh-process promotion persistence, all 9 M3 failure modes, CLI exit code on a copied tree, 12 identity spellings, 7 adversarial engine probes, 5×10 concurrent appends, 500× repeated quiz (no crash), empty/whitespace/unknown-channel rejections, §36 copy-mutation check, no-date-invention scan, weak-source edge cases.

## 6. New findings

### N1. (BLOCKING for deploy) `promote()` does not run the identity guard on the answer — a poisoned promotion crash-loops its intent
**Proved:** promoting `exam-schedule` with answer `"عبد السلام قال الامتحان يوم الأحد"` and a valid source **succeeds and persists**. Every later matching turn then raises `ValueError: identity violation: reply contains 'عبد السلام'` out of `handle_message()` instead of replying — the intent is dead until the KB is hand-edited. Safety fails closed (the name is never sent), but one bad owner-confirmed promotion becomes a denial of service for that intent, and the failure surfaces at serve time (possibly as a traceback in the calling path) instead of at promotion time. The original review's M2 note explicitly worried about a promoted answer containing the spaced name — the serve-time guard now catches it, but the promotion gate does not.
**Fix (small):** in `promote()`, validate `answer_ar` through `identity.check_reply` (or equivalent) *before* mutating/persisting, refusing with a clear `ValueError`; add one test (promote an owner-name answer → refused, KB file unchanged on disk). Then re-run the suite.

### N2. (Observation, non-blocking) The "real source" check is a loose heuristic
**Proved:** `"abc 2026-11-17"` (3-char description + date) and `"https://x"` / `"http://x"` (URL-shaped, meaningless) are **accepted** as sources; `"https://"` and `"x 2026-11-17"` are refused. The check stops junk like `"x"` (the H1 requirement) but cannot judge whether a source is real. Acceptable at this stage — every promotion is owner-confirmed by a human — but if the check is ever treated as the real control, tighten it (e.g. require a dotted host for URLs, a real announcement title rather than any 3 characters). Not a deploy condition.

### Residual observations (not blocking, not introduced by this round)
- **R1 (L1, unchanged):** `"جدول المحاضرات"` still routes to `exam_schedule` (verified). Both are placeholders, both escalate; only the queue's intent label is wrong.
- **R2:** thanks + a *keywordless* unknown question (`"شكرا، عندي سؤال"`) is answered as thanks only — no keyword signal exists to detect the question. Out of M1's scope (M1 covered recognised intents); would need a generic "question" signal to fix.
- **R3:** `.bak` is written non-atomically (direct write + fsync) while the live file is protected by temp+rename. A crash mid-`.bak`-write could leave a partial *backup*; the live file is unaffected. Negligible.
- **R4:** impersonation-flavoured inputs can receive the fixed greeting template (substring `سلام` inside the name scores as greeting). Safe — fixed template, input never echoed — but the reply does not acknowledge the impersonation attempt. Cosmetic.
- **R5 (L4–L6, unchanged):** sessions still in-memory, queue still JSONL (no SQLite), no rate limiting/logging, default queue path still inside the code tree. All already listed in DESIGN.md "What remains for deploy".

## 7. What remains for deploy

1. Fix N1 (promote-time identity validation + test) and re-verify (suite re-run + the N1 probe).
2. Owner fills the 4 KB placeholders from real batch announcements and confirms each promotion (now safe to do — H1 persistence works).
3. Channel wiring: real WhatsApp provider credentials + Selena chat hook — owner decision on number/provider. Live transport must be built as a separate, reviewed change; it does not exist in this tree, which is the safe state.
4. Persistent store for sessions + queue (SQLite) instead of JSONL/in-memory.
5. Deploy protocol: quiet window, backup, review sign-off, owner deploy order. Live-channel smoke test on staging numbers only.

## 8. Review method (so the verdict can be checked)

- Re-verified all 12 md5s before and after (all match implementer claims; tree untouched, verified by `ls` + md5 sweep after).
- Read all 8 source files + KB JSON + DESIGN.md + README.md + all 40 tests + original REVIEW.md.
- Re-ran the shipped suite myself on the host: 40/40 PASS.
- Wrote and ran my own probe script (`/tmp/review2_probe.py`, 84 checks, host `/tmp` copies only): H1 fresh-process persistence, H2 corrupt-queue copy + concurrency, M1 both word orders, M2 12 spellings, M3 9 failure modes + CLI exit code on a copied tree, M4 boundary + boost caveat, hard-rule adversarial probes, §36 checks, robustness extras.
- Independently live-fetched the quiz URL and matched it against the KB fact.
- Grepped the tree for network/env/subprocess code: zero matches in source.
