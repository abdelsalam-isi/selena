# INDEPENDENT REVIEW-3 — Batch Assistant Bot, N1 fix re-review (staging)

- **Reviewer:** independent reviewer (did not write the fix; did not write the original build)
- **Date:** 2026-11-17 ~04:30 EET
- **Tree reviewed:** `/srv/selena-data/tmp/botpress-batch-bot-20261117/` (canonical host path, reached via SSH)
- **Previous review:** `REVIEW-2.md` (md5 `95d33db19988d197f6131d2e89d44fc8`, re-verified unchanged)
- **Implementer claim under test:** N1 fixed, 41/41 tests pass
- **md5 verification:** all 14 md5s re-checked by me BEFORE and AFTER this review — **all match the implementer reported values exactly** (DESIGN.md `6b955e67…`, README.md `275abd2f…`, app.py `a846999c…`, channels.py `49c70f12…`, escalation.py `789eec64…`, flow_engine.py `d2b0ffd1…`, identity.py `3d97762d…`, `__init__.py` `af6dbbb9…`, intents.py `6437dbef…`, knowledge_base.py `63dad401…`, knowledge_base.json `a85e1353…` (unchanged), test_bot.py `14bf46fa…`, REVIEW.md `2c87397c…`, REVIEW-2.md `95d33db1…`). The shipped tree was left untouched by my probes: all destructive probes ran on throwaway copies under host `/tmp/review3_unrj2o05/`; no queue file, `.bak`, `.lock` or `.tmp` was left in the shipped tree (verified by `find` + `ls` after the review).
- **This file** is written on the host tree as the task directs (local workspace writes are EDQUOT-blocked tonight).

## Verdict: PASS

**N1 is closed and the round is complete.** I re-ran the suite myself (**41/41 PASS**), re-proved the N1 fix with my own probes across 9 poison variants plus a `force=True` bypass attempt, and confirmed a legit promotion still persists and is served. The change is N1-only (only `knowledge_base.py` and `test_bot.py` differ from REVIEW-2). **Nothing blocks deploy on this track anymore; what remains is the deploy list in section 7.**

## 1. Test suite — re-run by me: 41/41 PASS

`python3 -m unittest discover -s tests -v` on the host → `Ran 41 tests in 0.059s — OK` (exit 0). The one new test is `test_promote_refuses_answer_containing_owner_name` (plain name + shadda variant, byte-identical disk check, no-`.bak` assertion). The other 40 tests keep their names and behaviour; `grep -c "def test"` = 41.

## 2. N1 — re-proved by my own probes: PASS

My probe (piped to host `python3`, throwaway KB copy under `/tmp/review3_unrj2o05/`, never the shipped KB): **24/25 checks pass on the first run; the single FAIL was my probe phrasing, re-proved separately below.**

- **9 poison variants refused**, each with a clear `ValueError` naming the identity guard:
  - plain name: `عبدالسلام قال الامتحان يوم الأحد`
  - spaced name (the exact REVIEW-2 poison case): `عبد السلام قال الامتحان يوم الأحد`
  - shadda variant: `عبدالسّلام قال الامتحان يوم الأحد`
  - first-person owner: `أنا عبدالسلام، هرد عليك بنفسي`
  - first-person spaced: `أنا عبد السلام، الامتحان يوم الأحد`
  - tatweel name: `عبدالسـلام قال الامتحان يوم الأحد`
  - leader claim: `أنا ليدر الدفعة، الامتحان يوم الأحد`
  - tatweel leader: `انا الليـدر قال الامتحان يوم الأحد`
  - owner claim: `الامتحان يوم الأحد — أنا صاحب الدفعة`
  - Error text in every case: `promotion refused: answer trips the identity guard (identity violation: reply contains …) — the bot answers as مساعد الدفعة, never as the owner`.
- **`force=True` does NOT bypass the guard:** a poisoned promotion with `force=True` is refused with the same `ValueError`.
- **Refusal happens BEFORE any disk write:** I read `promote()` in full — the guard call is the first check after the empty-answer check, ahead of the source check, the entry lookup, any mutation, and `_save()`. Behaviour confirms it: after all 10 refusals the copy was byte-identical (md5 `a85e1353…` before = after), no `.bak` created, no `.tmp` left, the entry still `placeholder` on disk, and `verified_for_intent("exam_schedule")` still `None` in memory.
- **Legit promotion still persists and is served:** promoting `exam-schedule` with `الامتحان يوم الأحد 9 صباحا` and a valid source returns a verified entry; a **fresh-process** reload sees `verified` + the same answer; `.bak` is created only by this legit write; no `.tmp` left. At engine level, `امتحان ميدتيرم امتى` → intent `exam_schedule`, confidence 0.75, action `answer`, reply `مساعد الدفعة: الامتحان يوم الأحد 9 صباحا`. Two further phrasings also serve (0.75 and 1.0).
- **Poisoned force-overwrite of a verified entry refused:** after the legit promotion, a poisoned `force=True` promotion is refused and the legit answer is intact on disk.
- **Probe-phrasing note (not a code failure):** my first serve attempt used `امتحان البايو امتى؟`, which scores 0.25 and escalates as `low_confidence` — correct M4 behaviour, intent still `exam_schedule`. It does not indicate a failure of the promotion. I re-ran with serving phrasings (above) and the answer is served.

## 3. Shipped KB unchanged — PASS

`data/knowledge_base.json` md5 still `a85e13532a88329c086bddee6d7d17c1` before and after the suite + all my probes. Counted programmatically: exactly **1 verified** (quiz-ans-cvs) + **4 placeholders**. No `.bak` / `.tmp` / `.lock` / queue files in the tree (`find` returns none).

## 4. Hard rules — all PASS

- **No live sending possible:** `LiveTransport.send()` called by me raises `RuntimeError` (`LIVE messaging is disabled in staging…`).
- **No network/env/subprocess code added by this change:** grep across `bot/` + `tests/` for `requests|urllib|socket|http|environ|getenv|subprocess|api_key|os.system|eval|exec` returns only benign literals — a URL-shape regex in `knowledge_base.py` (pre-existing H1 source validator, no network call), the docstring phrase "no environment flag" in `channels.py`, and the quiz URL string constant in `tests/test_bot.py`. No network, env, or subprocess code exists in the tree. (The `.pyc` binary matches are compiled copies of the same source.)
- **Bot answers as "مساعد الدفعة", never as owner:** every served reply in my probes starts with `مساعد الدفعة:`; no reply contained the owner name or a first-person leader claim.

## 5. Change is N1-only — PASS

Diff by md5 against the values recorded in REVIEW-2: 11 files identical (DESIGN.md `6b955e67…`, README.md `275abd2f…`, app.py `a846999c…`, channels.py `49c70f12…`, escalation.py `789eec64…`, flow_engine.py `d2b0ffd1…`, identity.py `3d97762d…`, `__init__.py` `af6dbbb9…`, intents.py `6437dbef…`, REVIEW.md `2c87397c…`, REVIEW-2.md `95d33db1…`). Only `knowledge_base.py` (`63dad401c55230b7cc242c637d929e3a`) and `test_bot.py` (`14bf46fabdcb01f79e65b103661f2def`) differ — exactly the two files the N1 fix touches. I read `knowledge_base.py` in full: the only behavioural change versus REVIEW-2 is the identity-guard call at the top of `promote()` plus the docstring note; the H1/M3 code is as reviewed in REVIEW-2. The test change is the single new N1 test named in section 1.

## 6. New findings: none

No new finding in this round. The N2 observation from REVIEW-2 (the "real source" check is a loose heuristic) is unchanged and still non-blocking; it was not re-probed, as it is out of scope for N1.

## 7. What remains for deploy

Item 1 from REVIEW-2 section 7 is now done (this review). The rest is unchanged:

1. ~~Fix N1 and re-verify~~ — **DONE.**
2. Owner fills the 4 KB placeholders from real batch announcements and confirms each promotion (now safe to do — H1 persistence works and N1 closes the poisoning path).
3. Channel wiring: real WhatsApp provider credentials + Selena chat hook — owner decision on number/provider. Live transport must be built as a separate, reviewed change; it does not exist in this tree, which is the safe state.
4. Persistent store for sessions + queue (SQLite) instead of JSONL/in-memory.
5. Deploy protocol: quiet window, backup, review sign-off, owner deploy order. Live-channel smoke test on staging numbers only.

## 8. Review method (so the verdict can be checked)

- Re-verified all 14 md5s before and after (all match implementer claims; tree untouched, verified by md5 sweep + `find` + `ls` after).
- Read `bot/knowledge_base.py` and `bot/identity.py` in full + the new N1 test in `tests/test_bot.py`.
- Re-ran the shipped suite myself on the host: 41/41 PASS.
- Wrote and ran my own probe (piped to host `python3`, 25 checks on a throwaway KB copy under `/tmp/review3_unrj2o05/`): 9 poison variants + `force=True` bypass, byte-identity + no-`.bak`/`.tmp` after refusals, legit persist + fresh-process reload + engine serve (3 phrasings), poisoned force-overwrite of a verified entry, `LiveTransport` refusal.
- Grepped the tree for network/env/subprocess code; counted KB entries programmatically.
