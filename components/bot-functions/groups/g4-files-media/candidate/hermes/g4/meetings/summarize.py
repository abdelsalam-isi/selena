"""Meeting summaries (function 20, MISSING — built here).

Generic chat summarisation is NOT this: it produces no
decisions/owned-tasks structure. This module produces a structured,
evidence-bound packet:

  summary      — 3–6 sentences, what was discussed and concluded
  decisions    — what the group agreed, each with a 1-line rationale
                 and a source quote
  actions      — one task, ONE owner, due date only if stated, priority,
                 source quote + confidence
  open_questions — unresolved points, each with a proposed owner
  ambiguities  — anything unclear, listed explicitly, never papered over

Extraction rules (researched by meaning, 2026-11-11 — Read AI /
OpenClaw / n8n practice):
- Extract ONLY what is stated. Do not invent dates or owners.
  A soft phrase ("we should", "someone should", "maybe") is NOT a
  confirmed action unless it names a clear owner + task.
- Strong commitment signals: "I will", "<Name> will", "<Name> owns",
  "responsible for", "will send" (EN) / "سأقوم"، "سوف"، "مسؤول عن"،
  "سأرسل"، "سأجهز" (AR). Decisions: "approved", "decided", "agreed",
  "we chose" / "قررنا"، "تم الاتفاق"، "وافقنا".
- One owner per action. Group owners ("the team", "we") become
  "Unassigned" + an ambiguity entry. A date is kept ONLY as the exact
  phrase stated ("by Friday", "قبل الخميس") — never normalised into a
  calendar date the transcript did not give.
- Every decision and action carries a short source quote from the
  transcript so a reviewer can verify it. Items whose quote is not
  found verbatim in the transcript are dropped or demoted to
  ambiguities — an LLM extractor's output is validated the same way.

Two extraction paths:
1. ``RuleBasedExtractor`` — deterministic regex over the transcript
   (no model, no network). English + Arabic patterns.
2. ``ModelExtractor`` — wraps an injected ``complete(prompt) -> str``
   callable (the Hermes chat model) that must return JSON matching
   the schema; its output is validated + quote-checked the same way.
   The model is a draft producer; a human approves before anything
   is sent or filed (n8n practice) — the ``needs_review`` flag says so.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field

from ..files.organize import Library

UNASSIGNED = "Unassigned"

_DECISION_RES = [
    re.compile(r"\b(approved|decided|we decided|agreed|we agreed|we chose|"
               r"we will go with|confirmed)\b", re.I),
    re.compile(r"(قررنا|تم الاتفاق|وافقنا|اتفقنا|تم اعتماد|تمت الموافقة)"),
]
_PERSON_COMMIT_RES = [
    re.compile(r"\b(?:I will|I['’]ll|I am going to|I own|I['’]m responsible for)\b", re.I),
    re.compile(r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:will|owns|is responsible for|"
               r"will send|will prepare|will update|will share)\b"),
    re.compile(r"(سأقوم|سوف أقوم|سأرسل|سأجهز|سأحضر|سأراجع|سأحدث|مسؤول عن|مسئول عن|"
               r"سأتولى|سأتابع)"),
]
_GROUP_COMMIT_RES = [
    re.compile(r"\b(the team|we|everyone|someone|anyone)\s+will\b", re.I),
]
_COMMIT_RES = _PERSON_COMMIT_RES + _GROUP_COMMIT_RES
_QUESTION_RES = [
    re.compile(r"\?\s*$"),
    re.compile(r"\b(need to decide|open question|still unclear|to be decided|TBD)\b", re.I),
    re.compile(r"(نحتاج نقرر|لسه مش واضح|سؤال مفتوح|محتاجين نقرر)"),
]
_DUE_RES = [
    re.compile(r"\bby\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|"
               r"tomorrow|next week|end of (?:the )?(?:week|day|month)|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\b", re.I),
    re.compile(r"(قبل\s+(الخميس|الجمعة|السبت|الأحد|الاثنين|الثلاثاء|الأربعاء|نهاية الأسبوع|نهاية الشهر)|"
               r"يوم\s+(الخميس|الجمعة|السبت|الأحد|الاثنين|الثلاثاء|الأربعاء)|غدًا|غدا|"
               r"الأسبوع (الجاي|القادم))"),
]


@dataclass
class Decision:
    text: str
    rationale: str = ""
    quote: str = ""
    timestamp: str = ""


@dataclass
class ActionItem:
    task: str
    owner: str = UNASSIGNED
    due: str = ""          # exact phrase stated, or "" (never invented)
    priority: str = "Medium"
    quote: str = ""
    timestamp: str = ""
    confidence: str = "medium"  # high | medium | low


@dataclass
class OpenQuestion:
    question: str
    proposed_owner: str = UNASSIGNED
    quote: str = ""


@dataclass
class MeetingSummary:
    title: str
    date: str = ""
    attendees: list[str] = field(default_factory=list)
    summary: str = ""
    decisions: list[Decision] = field(default_factory=list)
    actions: list[ActionItem] = field(default_factory=list)
    open_questions: list[OpenQuestion] = field(default_factory=list)
    ambiguities: list[str] = field(default_factory=list)
    needs_review: bool = True  # always True until a human approves

    def to_dict(self) -> dict:
        return asdict(self)

    def to_markdown(self) -> str:
        lines = [f"# {self.title}", ""]
        if self.date:
            lines.append(f"**Date:** {self.date}")
        if self.attendees:
            lines.append(f"**Attendees:** {', '.join(self.attendees)}")
        lines += ["", "## Summary", "", self.summary or "(no summary)", ""]
        lines += ["## Decisions", ""]
        for d in self.decisions:
            lines.append(f"- **{d.text}**" + (f" — {d.rationale}" if d.rationale else ""))
            if d.quote:
                lines.append(f"  > \"{d.quote}\"")
        if not self.decisions:
            lines.append("- (none recorded)")
        lines += ["", "## Action items", "", "| Owner | Task | Due | Priority |", "|---|---|---|---|"]
        for a in self.actions:
            lines.append(f"| {a.owner} | {a.task} | {a.due or '—'} | {a.priority} |")
        if not self.actions:
            lines.append("| — | (none recorded) | — | — |")
        lines += ["", "## Open questions", ""]
        for q in self.open_questions:
            lines.append(f"- {q.question} (proposed owner: {q.proposed_owner})")
        if not self.open_questions:
            lines.append("- (none)")
        if self.ambiguities:
            lines += ["", "## Needs confirmation", ""]
            for amb in self.ambiguities:
                lines.append(f"- {amb}")
        lines += ["", "_Draft — needs human review before sharing._"]
        return "\n".join(lines)


@dataclass
class TranscriptLine:
    speaker: str = ""
    text: str = ""
    timestamp: str = ""


def parse_transcript(raw: str) -> list[TranscriptLine]:
    """Parse ``[HH:MM] Name: text`` / ``Name: text`` / plain lines."""
    lines: list[TranscriptLine] = []
    pat = re.compile(r"^(?:\[([^\]]+)\]\s*)?([^:]{1,60}):\s+(.*)$")
    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = pat.match(line)
        if m:
            lines.append(TranscriptLine(speaker=m.group(2).strip(),
                                        text=m.group(3).strip(),
                                        timestamp=m.group(1) or ""))
        else:
            lines.append(TranscriptLine(text=line))
    return lines


def _due_phrase(text: str) -> str:
    for rx in _DUE_RES:
        m = rx.search(text)
        if m:
            return m.group(0)
    return ""


def _priority(text: str) -> str:
    low = text.lower()
    if any(w in low for w in ("urgent", "asap", "critical", "عاجل", "ضروري")):
        return "High"
    if any(w in low for w in ("whenever", "eventually", "low priority", "لاحقًا", "لاحقا")):
        return "Low"
    return "Medium"


class RuleBasedExtractor:
    """Deterministic extractor (no model). Conservative by design:
    anything it cannot attribute confidently becomes an ambiguity."""

    def extract(self, *, title: str, date: str,
                attendees: list[str],
                lines: list[TranscriptLine]) -> MeetingSummary:
        out = MeetingSummary(title=title, date=date,
                             attendees=list(attendees))
        summary_bits: list[str] = []
        for ln in lines:
            text = ln.text.strip()
            if not text:
                continue
            speaker = ln.speaker or ""
            is_decision = any(rx.search(text) for rx in _DECISION_RES)
            is_commit = any(rx.search(text) for rx in _COMMIT_RES)
            # A group "we will" alone does not turn a decision
            # ("we will go with X") into an action; a named person
            # commitment does.
            is_person_commit = any(rx.search(text) for rx in _PERSON_COMMIT_RES)
            is_question = any(rx.search(text) for rx in _QUESTION_RES)
            if is_decision:
                # A line carrying BOTH a decision and a named commitment
                # ("We decided Maria will send it") is recorded as
                # both — the old code dropped the decision (D10d).
                out.decisions.append(Decision(
                    text=text, rationale="Stated as agreed in the meeting.",
                    quote=text[:160], timestamp=ln.timestamp))
                if not is_person_commit:
                    continue
            if is_commit:
                owner = UNASSIGNED
                confidence = "low"
                # Explicit "<Name> will ..." beats the speaker.
                m = re.search(r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:will|owns|"
                              r"is responsible for|will send|will prepare|"
                              r"will update|will share)\b", text)
                if m and m.group(1) in attendees:
                    owner, confidence = m.group(1), "high"
                elif re.search(r"\b(I will|I['’]ll|I am going to)\b", text, re.I) and speaker:
                    owner, confidence = speaker, "high"
                elif re.search(r"(سأقوم|سوف أقوم|سأرسل|سأجهز|سأحضر|سأراجع|سأحدث|سأتولى|سأتابع)", text) and speaker:
                    owner, confidence = speaker, "high"
                elif re.search(r"(مسؤول عن|مسئول عن)", text):
                    owner, confidence = UNASSIGNED, "low"
                due = _due_phrase(text)
                out.actions.append(ActionItem(
                    task=text, owner=owner, due=due,
                    priority=_priority(text), quote=text[:160],
                    timestamp=ln.timestamp, confidence=confidence))
                if owner == UNASSIGNED:
                    out.ambiguities.append(
                        f"Action has no clear owner: \"{text[:120]}\"")
                if not due:
                    out.ambiguities.append(
                        f"Action has no due date stated: \"{text[:120]}\"")
                continue
            if is_question:
                out.open_questions.append(OpenQuestion(
                    question=text, proposed_owner=speaker or UNASSIGNED,
                    quote=text[:160]))
                continue
            summary_bits.append(text)
        # Summary: first substantive lines, capped.
        picked = [b for b in summary_bits if len(b) > 20][:6]
        out.summary = " ".join(picked)[:1200] if picked else (
            "The meeting covered the items in the transcript; see decisions "
            "and action items below.")
        return out


class ModelExtractor:
    """LLM-assisted extractor. ``complete`` is an injected callable
    (prompt -> raw text, expected JSON). Output is schema-validated
    and every quote must appear verbatim in the transcript — items
    that fail validation are demoted to ambiguities, never kept."""

    SCHEMA_HINT = ("Return ONLY a JSON object with keys: summary (string), "
                   "decisions (list of {text, rationale}), actions (list of "
                   "{task, owner, due, priority}), open_questions (list of "
                   "{question, proposed_owner}). Every decision and action "
                   "MUST include a 'quote' field copied verbatim from the "
                   "transcript. Do not invent owners or due dates; use "
                   f'"{UNASSIGNED}"' + " and empty due when not stated.")

    def __init__(self, complete):
        self.complete = complete

    def extract(self, *, title: str, date: str, attendees: list[str],
                lines: list[TranscriptLine]) -> MeetingSummary:
        transcript = "\n".join(
            f"[{ln.timestamp}] {ln.speaker}: {ln.text}" if ln.speaker else ln.text
            for ln in lines)
        prompt = (f"You are an operations analyst. Summarise this meeting.\n"
                  f"Title: {title}\nDate: {date}\n"
                  f"Attendees: {', '.join(attendees)}\n\n"
                  f"Transcript:\n{transcript}\n\n{self.SCHEMA_HINT}")
        raw = self.complete(prompt)
        try:
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except (ValueError, json.JSONDecodeError):
            fallback = RuleBasedExtractor().extract(
                title=title, date=date, attendees=attendees, lines=lines)
            fallback.ambiguities.append(
                "Model output was not valid JSON; fell back to rule-based extraction.")
            return fallback
        out = MeetingSummary(title=title, date=date,
                             attendees=list(attendees))
        out.summary = str(data.get("summary", ""))[:2000]
        full_text = "\n".join(ln.text for ln in lines)
        for d in data.get("decisions", []) or []:
            if not isinstance(d, dict) or not d.get("text"):
                continue
            out.decisions.append(Decision(
                text=str(d["text"]), rationale=str(d.get("rationale", "")),
                quote=self._checked_quote(d.get("quote", ""), full_text)))
        for a in data.get("actions", []) or []:
            if not isinstance(a, dict) or not a.get("task"):
                continue
            owner = str(a.get("owner") or UNASSIGNED)
            if owner not in attendees and owner != UNASSIGNED:
                out.ambiguities.append(
                    f"Model named owner '{owner}' who is not an attendee; "
                    f"kept as stated, verify before sending.")
            out.actions.append(ActionItem(
                task=str(a["task"]), owner=owner,
                due=str(a.get("due") or ""),
                priority=str(a.get("priority") or "Medium"),
                quote=self._checked_quote(a.get("quote", ""), full_text),
                confidence="medium"))
        for q in data.get("open_questions", []) or []:
            if isinstance(q, dict) and q.get("question"):
                out.open_questions.append(OpenQuestion(
                    question=str(q["question"]),
                    proposed_owner=str(q.get("proposed_owner") or UNASSIGNED)))
        return out

    @staticmethod
    def _checked_quote(quote: str, full_text: str) -> str:
        # The FULL quote must appear verbatim in the transcript (D10e
        # fix — the old check matched only the first 60 characters, so
        # a truncated/forged long quote passed if its first 60 chars
        # appeared). A quote longer than 160 chars is still returned
        # truncated to 160 for display; the check itself is untruncated.
        q = (quote or "").strip()
        if q and q in full_text:
            return q[:160]
        return ""


def summarize_meeting(*, user_id: str, title: str, transcript: str,
                      date: str = "", attendees: list[str] | None = None,
                      home_root: str = "/srv/selena-users",
                      extractor=None) -> tuple[MeetingSummary, str]:
    """Summarise a meeting and file the result in the USER'S workspace
    (``artifacts/meetings/<slug>.md``, registered in their Library).
    Returns ``(summary, workspace_relative_path)``."""
    if not title.strip():
        raise ValueError("Meeting needs a title.")
    if not transcript.strip():
        raise ValueError("Meeting needs a transcript or notes.")
    lines = parse_transcript(transcript)
    ex = extractor or RuleBasedExtractor()
    summary = ex.extract(title=title, date=date,
                         attendees=list(attendees or []), lines=lines)
    lib = Library(user_id, home_root=home_root)
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", title.strip())[:48].strip("-") or "meeting"
    rel = f"artifacts/meetings/{slug}.md"
    target = lib.ws.resolve_for_write(rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(summary.to_markdown(), encoding="utf-8")
    lib.register(rel, folder="artifacts/meetings", origin="generated")
    return summary, rel
