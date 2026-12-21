# study_data.py — "بياناتي الدراسية": the student-data tool layer.
#
# STAGING ONLY. Pure Python stdlib, no new dependencies, no network,
# no credentials, no Shiori code (mechanism only, per IDEAS.md §4).
#
# What it is: the tool implementations behind the student-data MCP server.
# It builds ON the staged FSRS store + exam-mode store — it does NOT
# duplicate them. The staged modules are loaded by file path (see
# `load_staged_modules`): card_store / fsrs_scheduler / review_queue from
# the FSRS tree, exam_store / exam_session / weak_topics from the
# exam-mode tree.
#
# §36 per-user isolation: user_id is mandatory on EVERY tool call; every
# read goes through the staged stores' user_id-scoped queries; write
# paths (record_rating) raise unless the card belongs to the caller.
# There is no code path here that reads or returns another user's data.
#
# M-1 NOTE (exam-mode review finding — FIXED in the staged tree DURING
# this build, ~02:58 EET Nov 17, while the server was being written):
# weak_topics.py used the FSRS-v4 curve R = (1 + t/(9*S))^-1 while the
# staged scheduler uses FSRS-4.5 R = (1 + 19/81 * t/S)^-0.5. The fix
# round landed mid-build (weak_topics.py md5 5660fd86…, exam_store.py
# 9f1f7e81…, exam_session.py 37ead549…): the formula is now the 4.5 one,
# the docstring is corrected, and the fix also closed M-2 (save_result
# DELETEs before re-insert) and M-3 (rubric_json persisted +
# regrade_stored_essay with a version guard). Because M-1 is fixed,
# this module IMPORTS weak_topics.py and uses its build_report /
# today_list directly instead of duplicating the aggregation — the
# local `retrievability_45` below is kept only for the per-card R shown
# by list_due_cards, and is cross-checked against
# Scheduler.retrievability() in the tests. Load order matters:
# exam_store.py now does `from exam_session import ...`, so
# exam_session must load BEFORE exam_store (see load_staged_modules).
#
# All datetimes are timezone-aware, Africa/Cairo. User-facing text is
# Arabic-first (Egyptian dialect); users are addressed by name when the
# caller supplies one, never "يا صديقي"; no technical terms on
# user-facing surfaces (no FSRS / stability / retrievability / user_id /
# sqlite in rendered text).

from __future__ import annotations

import importlib.util
import sys
import uuid
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

CAIRO = ZoneInfo("Africa/Cairo")

# Daily cap for new cards in the queue — same rule as FSRS review_queue.
DEFAULT_NEW_PER_DAY = 20

RATING_ARABIC = {1: "تاني (نسيته)", 2: "صعب", 3: "كويس", 4: "سهل"}


# ---------------------------------------------------------------------------
# Loading the staged modules by file path
# ---------------------------------------------------------------------------

def load_staged_module(name: str, path: str | Path):
    """Load a staged module from an explicit file path and register it
    under `name` in sys.modules, so the staged modules' own plain
    imports (`from fsrs_scheduler import ...`, `from card_store import
    ...`) resolve to the same loaded copies. Re-loads when a different
    file is requested under the same name (tests use temp trees)."""
    path = Path(path)
    existing = sys.modules.get(name)
    if existing is not None and getattr(existing, "__file__", None) == str(path):
        return existing
    spec = importlib.util.spec_from_file_location(name, str(path))
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load staged module {name} from {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def load_staged_modules(fsrs_dir: str | Path, exam_dir: str | Path) -> dict:
    """Load the six staged modules in dependency order. Returns a dict
    of module objects. Raises FileNotFoundError when a tree is missing."""
    fsrs_dir = Path(fsrs_dir)
    exam_dir = Path(exam_dir)
    wanted = {
        "fsrs_scheduler": fsrs_dir / "fsrs_scheduler.py",
        "card_store": fsrs_dir / "card_store.py",
        "review_queue": fsrs_dir / "review_queue.py",
        "exam_session": exam_dir / "exam_session.py",
        "exam_store": exam_dir / "exam_store.py",
        "weak_topics": exam_dir / "weak_topics.py",
    }
    for name, path in wanted.items():
        if not path.is_file():
            raise FileNotFoundError(f"staged module missing: {path}")
    mods: dict = {}
    # Order matters: card_store imports fsrs_scheduler; review_queue
    # imports card_store + fsrs_scheduler; exam_store imports
    # exam_session (M-3 fix round). weak_topics is stdlib-only.
    for name in ("fsrs_scheduler", "card_store", "review_queue",
                 "exam_session", "exam_store", "weak_topics"):
        mods[name] = load_staged_module(name, wanted[name])
    return mods


# ---------------------------------------------------------------------------
# Validation (§36: user_id mandatory everywhere; fail closed)
# ---------------------------------------------------------------------------

def require_user_id(user_id) -> str:
    if user_id is None or not str(user_id).strip():
        raise ValueError("لازم تحدد المستخدم — مفيش بيانات من غير مستخدم.")
    return str(user_id)


def _strict_int(value, err_msg: str) -> int:
    """Strict integer validation (F2 fix): only a real int counts.
    bool is an int subclass and must be rejected, and so must floats
    (even integral ones: 3.0 is not an int), strings ("3"), and
    anything else — silently coercing them used to turn 3.9 into Good
    and true into Again."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(err_msg)
    return value


def require_rating(rating) -> int:
    value = _strict_int(rating, "التقييم لازم يكون رقم صحيح من 1 لـ 4.")
    if value not in (1, 2, 3, 4):
        raise ValueError("التقييم لازم يكون 1 أو 2 أو 3 أو 4.")
    return value


def require_duration(duration_min) -> int:
    if duration_min is None:
        return 60
    value = _strict_int(duration_min,
                        "مدة الامتحان لازم تكون رقم صحيح بالدقايق.")
    if not 1 <= value <= 480:
        raise ValueError("مدة الامتحان لازم تكون بين دقيقة و 8 ساعات.")
    return value


def require_limit(limit, default: int | None = None) -> int | None:
    if limit is None:
        return default
    value = _strict_int(limit, "العدد لازم يكون رقم صحيح.")
    if value < 1:
        raise ValueError("العدد لازم يكون 1 على الأقل.")
    return value


# ---------------------------------------------------------------------------
# FSRS-4.5 retrievability — local copy of the staged scheduler's formula.
# R(t, S) = (1 + 19/81 * t/S) ** -0.5 ; t = days since last_review.
# (Same FSRS-4.5 curve weak_topics.py uses since the M-1 fix.)
# ---------------------------------------------------------------------------

def retrievability_45(stability, last_review, now: datetime) -> float | None:
    """FSRS-4.5 retrievability. None for never-reviewed cards."""
    if last_review is None:
        return None
    if not stability or float(stability) <= 0:
        return 0.0
    if isinstance(last_review, str):
        last_review = datetime.fromisoformat(last_review)
    if last_review.tzinfo is None:
        last_review = last_review.replace(tzinfo=CAIRO)
    elapsed_days = max(0.0, (now - last_review).total_seconds() / 86400.0)
    return (1.0 + (19.0 / 81.0) * elapsed_days / float(stability)) ** -0.5


def _coerce_exam_date(value) -> datetime | None:
    """Normalise an exam-date config value: date -> 23:59 Cairo that day;
    datetime -> as-is (must be tz-aware); ISO string -> parsed."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            raise ValueError("exam_date must be timezone-aware (Africa/Cairo)")
        return value
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day, 23, 59, tzinfo=CAIRO)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            raise ValueError(f"exam date not understood: {value!r}")
        if dt.tzinfo is None:
            # A bare date string: end of that day in Cairo.
            if len(text) == 10:
                return dt.replace(hour=23, minute=59, tzinfo=CAIRO)
            dt = dt.replace(tzinfo=CAIRO)
        return dt.astimezone(CAIRO)
    raise ValueError(f"exam date not understood: {value!r}")


# ---------------------------------------------------------------------------
# Weak-topic serialisation (the aggregation itself lives in staged
# weak_topics.py — build_report / today_list — imported, not duplicated)
# ---------------------------------------------------------------------------

def _topic_stats_to_dict(s) -> dict:
    return {
        "topic": s.topic,
        "cards": s.cards,
        "reviewed": s.reviewed,
        "unstarted": s.unstarted,
        "lapses": s.lapses,
        "reps": s.reps,
        "hard_cards": s.hard_cards,
        "mean_retrievability": (
            round(s.mean_retrievability, 4)
            if s.mean_retrievability is not None else None),
        "due_today": s.due_today,
        "exam_score": s.exam_score,
        "exam_attempts": s.exam_attempts,
        "need": round(s.need, 4),
        "again_rate": round(s.again_rate, 4),
        "hard_share": round(s.hard_share, 4),
    }


# ---------------------------------------------------------------------------
# The tool layer
# ---------------------------------------------------------------------------

class StudyData:
    """The seven student-data tools over the staged FSRS + exam stores.

    `fsrs_db` / `exam_db` are explicit paths (no defaults on purpose:
    a default must never point at the proof DBs, because record_rating
    WRITES to the FSRS DB). `exam_dates` maps deck name -> exam date
    (datetime, date, or ISO string); decks containing "lipid" default
    to the staged scheduler's DEFAULT_EXAM_DATE (Lipid cap 2026-11-30
    23:59 Cairo) when not in the mapping.
    """

    def __init__(self, fsrs_dir, exam_dir, fsrs_db, exam_db,
                 exam_dates: dict | None = None, now_fn=None) -> None:
        if not fsrs_db:
            raise ValueError("fsrs_db path is required (no default DB)")
        if not exam_db:
            raise ValueError("exam_db path is required (no default DB)")
        self.fsrs_dir = Path(fsrs_dir)
        self.exam_dir = Path(exam_dir)
        self.fsrs_db = Path(fsrs_db)
        self.exam_db = Path(exam_db)
        self.mods = load_staged_modules(self.fsrs_dir, self.exam_dir)
        self._now_fn = now_fn
        # The staged scheduler's default exam cap (Lipid 2026-11-30 23:59).
        self.default_exam_date = self.mods["fsrs_scheduler"].DEFAULT_EXAM_DATE
        self.exam_dates: dict[str, datetime] = {}
        for deck, value in (exam_dates or {}).items():
            parsed = _coerce_exam_date(value)
            if parsed is not None:
                self.exam_dates[str(deck)] = parsed
        # Stores (CardStore creates the schema if the file is new;
        # exam_store.connect does the same for the exam DB).
        self.store = self.mods["card_store"].CardStore(str(self.fsrs_db))
        self.exam_conn = self.mods["exam_store"].connect(str(self.exam_db))
        # In-memory exam sessions started through start_exam_session:
        # session_id -> {"user_id", "exam_id", "session", "started_at"}.
        # Never persisted; a server restart drops them (staging scope).
        self.sessions: dict[str, dict] = {}

    # -- helpers ------------------------------------------------------------

    def now(self) -> datetime:
        if self._now_fn is not None:
            return self._now_fn()
        return self.mods["fsrs_scheduler"].now_cairo()

    def close(self) -> None:
        try:
            self.store.close()
        except Exception:
            pass
        try:
            self.exam_conn.close()
        except Exception:
            pass

    def exam_date_for_deck(self, deck: str | None) -> datetime | None:
        """Deck -> exam date: exact mapping first, then the Lipid
        default for any deck whose name mentions Lipid, else None
        (no known exam date for that deck)."""
        if deck and deck in self.exam_dates:
            return self.exam_dates[deck]
        if deck and "lipid" in deck.lower():
            return self.default_exam_date
        return None

    def _scheduler_for_deck(self, deck: str | None):
        # F1 fix: when no exam date is known for the deck, pass
        # exam_date=None — no cap. The old fallback to the Lipid
        # default (2026-11-30) capped every unmapped deck at the Lipid
        # exam, and after Nov 30 it set next_due in the past, so those
        # decks' reviews never advanced again. Mapped decks and decks
        # mentioning "lipid" still get their real cap (see
        # exam_date_for_deck).
        exam_date = self.exam_date_for_deck(deck)
        return self.mods["fsrs_scheduler"].Scheduler(exam_date=exam_date)

    def _decks_of_user(self, user_id: str) -> list[str]:
        seen: list[str] = []
        for card in self.store.list_cards(user_id):
            if card.deck not in seen:
                seen.append(card.deck)
        return seen

    # -- read tools ---------------------------------------------------------

    def list_due_cards(self, user_id, deck=None, limit=None) -> dict:
        """Due cards first, then new cards capped at 20/day (same rule
        as FSRS review_queue). Front only — the back (answer) is never
        listed; the student answers first, then rates."""
        user_id = require_user_id(user_id)
        limit = require_limit(limit)
        now = self.now()
        items = self.mods["review_queue"].build_queue(
            self.store, user_id, now, deck=deck)
        total = len(items)
        due_n = sum(1 for it in items if it.kind == "due")
        new_n = total - due_n
        if limit is not None:
            items = items[:limit]
        cards = []
        for it in items:
            card = it.card
            r = retrievability_45(card.fsrs.stability,
                                  card.fsrs.last_review, now)
            cards.append({
                "card_id": card.id,
                "deck": card.deck,
                "topic": card.topic,
                "kind": it.kind,
                "front": card.front,
                "due": (card.fsrs.due.isoformat()
                        if card.fsrs.due is not None else None),
                "stability": card.fsrs.stability,
                "retrievability": round(r, 4) if r is not None else None,
                "state": card.fsrs.state,
                "reps": card.fsrs.reps,
                "lapses": card.fsrs.lapses,
            })
        if not cards:
            text = "مفيش كروت مستحقة النهاردة — كله تمام!"
        else:
            text = (f"عندك {total} كارت: {due_n} مراجعة مستحقة "
                    f"و {new_n} جديدة.")
        return {
            "user_id": user_id,
            "deck": deck,
            "total": total,
            "due_count": due_n,
            "new_count": new_n,
            "returned": len(cards),
            "cards": cards,
            "text": text,
        }

    def get_weak_topics(self, user_id) -> dict:
        """The weak-topic report + 'study what first' ordering + the
        'today' list (due cards, weakest topic first, lowest
        retrievability first). Aggregation is the staged
        weak_topics.build_report / today_list (FSRS-4.5 retrievability
        since the M-1 fix); this method only serialises it and strips
        the answers (today_list carries each card's back — never
        returned here)."""
        user_id = require_user_id(user_id)
        now = self.now()
        weak_topics = self.mods["weak_topics"]
        report = weak_topics.build_report(self.store.conn, self.exam_conn,
                                          user_id, now)
        today = weak_topics.today_list(self.store.conn, self.exam_conn,
                                       user_id, now=now)
        ranked = report["topics"]
        topics = [_topic_stats_to_dict(s) for s in ranked]
        # today_list cards carry the answer ("back") — strip it, and
        # rename "id" to the public "card_id".
        today_cards = [{
            "card_id": c["id"],
            "deck": c["deck"],
            "topic": c["topic"],
            "front": c["front"],
            "retrievability": (round(c["retrievability"], 4)
                               if c.get("retrievability") is not None
                               else None),
            "lapses": c["lapses"],
            "topic_rank": c["topic_rank"],
        } for c in today["cards"]]
        if not ranked:
            text = "لسه مفيش بطاقات — ابدأ بإضافة بطاقات من محاضراتك."
        else:
            weakest = ranked[0]
            text = (f"أكتر موضوع محتاجك دلوقتي: {weakest.topic} "
                    f"— ابدأ بيه.")
        return {
            "user_id": user_id,
            "generated_at": now.isoformat(),
            "total_cards": report["total_cards"],
            "total_due": report["total_due"],
            "topics": topics,
            "weakest": topics[0] if topics else None,
            "strongest": topics[-1] if topics else None,
            "study_first": [s.topic for s in ranked[:3]],
            "today": {
                "due_total": today["due_total"],
                "cards": today_cards,
            },
            "text": text,
        }

    def get_exam_history(self, user_id) -> dict:
        """Past exam sessions + per-topic scores for one user."""
        user_id = require_user_id(user_id)
        exam_store = self.mods["exam_store"]
        sessions = exam_store.get_exam_history(self.exam_conn, user_id)
        topic_scores = exam_store.get_topic_scores(self.exam_conn, user_id)
        sessions_out = []
        for row in sessions:
            total = row.get("total_points") or 0
            earned = row.get("earned_points") or 0
            sessions_out.append({
                "exam_id": row["exam_id"],
                "started_at": row.get("started_at"),
                "submitted_at": row.get("submitted_at"),
                "duration_minutes": row.get("duration_minutes"),
                "timed_out": bool(row.get("timed_out")),
                "mcq_correct": row.get("mcq_correct"),
                "mcq_total": row.get("mcq_total"),
                "earned_points": earned,
                "total_points": total,
                "fraction": round(earned / total, 4) if total else None,
            })
        scores_out = [{
            "exam_id": r["exam_id"],
            "topic": r["topic"],
            "mcq_correct": r.get("mcq_correct"),
            "mcq_total": r.get("mcq_total"),
            "essay_points": r.get("essay_points"),
            "essay_total": r.get("essay_total"),
            "score": r.get("score"),
        } for r in topic_scores]
        if not sessions_out:
            text = "لسه مفيش امتحانات سابقة — اعمل أول امتحان تجريبي وشوف نتيجتك."
        else:
            best = max((s["fraction"] for s in sessions_out
                        if s["fraction"] is not None), default=None)
            text = (f"عملت {len(sessions_out)} امتحان قبل كده"
                    + (f" — أحسن نتيجة {round(best * 100)}٪."
                       if best is not None else "."))
        return {
            "user_id": user_id,
            "count": len(sessions_out),
            "sessions": sessions_out,
            "topic_scores": scores_out,
            "text": text,
        }

    def get_exam_countdown(self, user_id) -> dict:
        """Next exam date per deck + days/hours remaining. Decks come
        from the user's own cards; dates from the deck->exam mapping
        (Lipid decks default to 2026-11-30 23:59 Cairo)."""
        user_id = require_user_id(user_id)
        now = self.now()
        exams = []
        for deck in self._decks_of_user(user_id):
            exam_date = self.exam_date_for_deck(deck)
            if exam_date is None:
                exams.append({
                    "deck": deck,
                    "exam_date": None,
                    "days_remaining": None,
                    "hours_remaining": None,
                    "status": "unknown",
                    "text": f"«{deck}»: لسه مفيش ميعاد امتحان مسجّل.",
                })
                continue
            delta_seconds = (exam_date - now).total_seconds()
            if delta_seconds < 0:
                status = "passed"
                days = hours = 0
                text = f"«{deck}»: الامتحان خلص."
            else:
                days = int(delta_seconds // 86400)
                hours = int((delta_seconds % 86400) // 3600)
                status = "today" if days == 0 else "upcoming"
                if days == 0:
                    text = f"«{deck}»: الامتحان النهاردة — فاضل {hours} ساعة."
                elif days == 1:
                    text = f"«{deck}»: الامتحان بكرة."
                elif days == 2:
                    text = f"«{deck}»: الامتحان بعد يومين."
                else:
                    text = (f"«{deck}»: فاضل على الامتحان {days} يوم "
                            f"و {hours} ساعة.")
            exams.append({
                "deck": deck,
                "exam_date": exam_date.isoformat(),
                "days_remaining": days,
                "hours_remaining": hours,
                "status": status,
                "text": text,
            })
        known = [e for e in exams if e["exam_date"] is not None
                 and e["status"] in ("upcoming", "today")]
        known.sort(key=lambda e: e["exam_date"])
        nearest = known[0] if known else None
        if not exams:
            text = "لسه مفيش مجموعات بطاقات — وبالتالي مفيش امتحانات مسجّلة."
        elif nearest is None:
            text = "مفيش امتحانات جاية مسجّلة دلوقتي."
        else:
            text = nearest["text"]
        return {
            "user_id": user_id,
            "now": now.isoformat(),
            "exams": exams,
            "nearest": nearest,
            "text": text,
        }

    def get_daily_plan(self, user_id) -> dict:
        """The day plan from REAL data: due cards + weakest topic first
        + exam countdown. No generic talk — every line comes from the
        user's own cards, exam history, and exam dates."""
        user_id = require_user_id(user_id)
        now = self.now()
        queue = self.list_due_cards(user_id)
        weak = self.get_weak_topics(user_id)
        countdown = self.get_exam_countdown(user_id)
        study_first = weak["study_first"]
        today_cards = weak["today"]["cards"]
        lines = ["خطتك النهاردة"]
        if queue["total"] == 0:
            lines.append("مفيش كروت مستحقة النهاردة — كله تمام!")
        else:
            lines.append(
                f"عندك {queue['total']} كارت: {queue['due_count']} مراجعة "
                f"مستحقة و {queue['new_count']} جديدة.")
        if study_first:
            lines.append(
                "ذاكر بالترتيب ده — الأضعف الأول: "
                + " ← ".join(study_first) + ".")
        if countdown["nearest"] is not None:
            lines.append(countdown["nearest"]["text"])
        if today_cards:
            first = today_cards[0]
            lines.append(
                f"ابدأ بـ: «{first['front']}» [{first['topic']}].")
        return {
            "user_id": user_id,
            "date": now.date().isoformat(),
            "due_count": queue["due_count"],
            "new_count": queue["new_count"],
            "total_cards": queue["total"],
            "study_first": study_first,
            "today_cards": today_cards,
            "nearest_exam": countdown["nearest"],
            "all_exams": countdown["exams"],
            "weakest_topic": weak["weakest"],
            "text": "\n".join(lines),
        }

    # -- write tools ----------------------------------------------------------

    def record_rating(self, user_id, card_id, rating) -> dict:
        """Rate one card 1-4; updates the FSRS card via the staged
        scheduler (through review_queue.record_rating — the same write
        path the wiring uses). Raises unless the card belongs to the
        caller (§36, fail closed)."""
        user_id = require_user_id(user_id)
        if not card_id or not str(card_id).strip():
            raise ValueError("لازم تحدد الكارت.")
        rating = require_rating(rating)
        now = self.now()
        card = self.store.get_card(user_id, str(card_id))
        if card is None:
            raise ValueError("الكارت ده مش موجود عندك.")
        scheduler = self._scheduler_for_deck(card.deck)
        result = self.mods["review_queue"].record_rating(
            self.store, scheduler, user_id, str(card_id), rating, now)
        front = card.front
        text = self.mods["review_queue"].render_rating_result_arabic(
            result, front)
        return {
            "user_id": user_id,
            "card_id": str(card_id),
            "rating": rating,
            "rating_arabic": RATING_ARABIC[rating],
            "next_due": result.next_due.isoformat(),
            "next_due_arabic": result.next_due_arabic,
            "stability": result.stability,
            "difficulty": result.difficulty,
            "state": result.state,
            "reps": result.reps,
            "lapses": result.lapses,
            "text": text,
        }

    def start_exam_session(self, user_id, deck=None, duration_min=None,
                           seed: int | None = None) -> dict:
        """Create a timed exam session from the quiz bank. Returns the
        session id + MCQ questions + essay prompts. The correct answers
        are NEVER returned (MCQ options only, no correct_index; essay
        prompts only, no rubric keywords) — the student answers first.
        Sessions live in server memory only, scoped to the caller.
        F5 fix: the shuffle seed defaults to a value derived from the
        fresh session id, so every session shuffles differently —
        retakes no longer repeat the same MCQ order. An explicit seed
        is still accepted (in-process use / tests) and is strictly
        validated."""
        from quiz_bank import (LIPID_DECK_MATCHES, LIPID_ESSAY_PROMPTS,
                               LIPID_MCQ_BANK)

        user_id = require_user_id(user_id)
        duration = require_duration(duration_min)
        if seed is not None:
            seed = _strict_int(seed, "seed لازم يكون رقم صحيح.")
        # Bank selection: the only quiz bank staged so far is the Lipid
        # bank. Any other deck has no bank yet -> fail with a plain
        # Arabic message (no invented questions, ever).
        if deck is not None:
            wanted = str(deck)
            if not any(m.lower() in wanted.lower()
                       for m in LIPID_DECK_MATCHES):
                raise ValueError(
                    f"لسه مفيش بنك أسئلة لمجموعة «{wanted}» — "
                    "الامتحان التجريبي متاح دلوقتي لمجموعة الدهون بس.")
        exam_session_mod = self.mods["exam_session"]
        mcqs = [exam_session_mod.MCQ(
            q["id"], q["topic"], q["question"],
            tuple(q["options"]), q["correct_index"],
            q.get("source", "")) for q in LIPID_MCQ_BANK]
        essays = [exam_session_mod.EssayPrompt(
            e["id"], e["topic"], e["prompt"],
            tuple(exam_session_mod.RubricCriterion(
                c["id"], c["description"], tuple(c["keywords"]),
                c["points"]) for c in e["rubric"]),
            e.get("source", "")) for e in LIPID_ESSAY_PROMPTS]
        exam_id = f"exam-{uuid.uuid4().hex[:12]}"
        if seed is None:
            # Fresh random seed per session, derived from the session
            # id itself (8 hex chars -> 32-bit int); uuid is already
            # imported, no new dependency. The seed is reproducible
            # from the session id for debugging, but differs every
            # session, so retakes shuffle differently.
            seed = int(exam_id[5:13], 16)
        session = exam_session_mod.build_exam(
            user_id, exam_id, mcqs, essays,
            duration_minutes=duration, seed=seed)
        self.sessions[exam_id] = {
            "user_id": user_id,
            "exam_id": exam_id,
            "session": session,
            "started_at": self.now().isoformat(),
            "deck": deck,
        }
        if len(self.sessions) > 1000:  # bound memory: drop the oldest
            oldest = next(iter(self.sessions))
            del self.sessions[oldest]
        mcq_public = [{
            "id": q.id,
            "topic": q.topic,
            "question": q.question,
            "options": list(q.options),
        } for q in session.mcqs]
        essay_public = [{
            "id": q.id,
            "topic": q.topic,
            "prompt": q.prompt,
            "total_points": q.total_points,
        } for q in session.essays]
        if duration == 60:
            dur_text = "ساعة"
        elif duration < 60:
            dur_text = f"{duration} دقيقة"
        else:
            dur_text = f"{duration // 60} ساعة و {duration % 60} دقيقة"
        text = (f"امتحانك جاهز — {len(mcq_public)} سؤال اختياري و "
                f"{len(essay_public)} سؤال مقالي، والوقت {dur_text}. "
                "بالتوفيق!")
        return {
            "user_id": user_id,
            "session_id": exam_id,
            "exam_id": exam_id,
            "deck": deck,
            "duration_minutes": duration,
            "remaining": session.remaining_mmss(),
            "mcq_total": len(mcq_public),
            "essay_total": len(essay_public),
            "mcqs": mcq_public,
            "essays": essay_public,
            "text": text,
        }
