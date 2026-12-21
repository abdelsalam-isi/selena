"""Tests: meeting summaries (function 20) — rule-based + model paths."""
import json

import pytest

from hermes.g4.meetings.summarize import (
    ModelExtractor, RuleBasedExtractor, parse_transcript,
    summarize_meeting)

EN_TRANSCRIPT = """[00:01] Maria: We approved the new onboarding flow today.
[00:03] Maria: I will update the onboarding checklist by Friday.
[00:05] Alex: I will send the budget draft tomorrow.
[00:07] Priya: We should look into the vendor pricing at some point.
[00:09] Alex: What about the launch date? We still need to decide that.
[00:11] Maria: The team will follow up on marketing.
"""

AR_TRANSCRIPT = """[00:01] أحمد: قررنا نبدأ المراجعة يوم الخميس.
[00:02] أحمد: سأرسل ملخص المحاضرة قبل الخميس.
[00:03] منى: محتاجين نقرر مكان الاجتماع الجاي.
"""


@pytest.fixture()
def home(tmp_path):
    return str(tmp_path)


def test_parse_transcript_shapes():
    lines = parse_transcript(EN_TRANSCRIPT)
    assert len(lines) == 6
    assert lines[0].speaker == "Maria" and lines[0].timestamp == "00:01"
    assert parse_transcript("plain line")[0].speaker == ""


def test_rule_based_decisions_vs_actions():
    ex = RuleBasedExtractor()
    lines = parse_transcript(EN_TRANSCRIPT)
    s = ex.extract(title="Sync", date="2026-11-11",
                   attendees=["Maria", "Alex", "Priya"], lines=lines)
    assert len(s.decisions) == 1
    assert "onboarding flow" in s.decisions[0].text
    assert s.decisions[0].quote  # every decision carries evidence
    owners = {a.owner for a in s.actions}
    # Maria + Alex (named commitments) + Unassigned (the group "The team
    # will follow up" line — a commitment with no single owner).
    assert owners == {"Maria", "Alex", "Unassigned"}
    assert any("no clear owner" in a for a in s.ambiguities)
    maria = [a for a in s.actions if a.owner == "Maria"][0]
    assert maria.due == "by Friday"  # exact phrase, not a calendar date
    assert maria.confidence == "high"
    assert all(a.quote for a in s.actions)


def test_soft_phrases_are_not_confirmed_actions():
    ex = RuleBasedExtractor()
    s = ex.extract(title="Sync", date="", attendees=["Priya"],
                   lines=parse_transcript(
                       "[00:01] Priya: We should look into the vendor pricing."))
    assert s.actions == []
    assert s.ambiguities or s.summary  # nothing silently invented


def test_group_owner_becomes_unassigned_with_ambiguity():
    ex = RuleBasedExtractor()
    s = ex.extract(title="Sync", date="", attendees=["Maria"],
                   lines=parse_transcript(
                       "[00:01] Maria: The team will follow up on marketing."))
    assert s.actions[0].owner == "Unassigned"
    assert any("no clear owner" in a for a in s.ambiguities)


def test_open_questions_captured():
    ex = RuleBasedExtractor()
    s = ex.extract(title="Sync", date="", attendees=["Maria", "Alex"],
                   lines=parse_transcript(EN_TRANSCRIPT))
    assert len(s.open_questions) == 1
    assert "launch date" in s.open_questions[0].question


def test_arabic_extraction():
    ex = RuleBasedExtractor()
    s = ex.extract(title="اجتماع", date="",
                   attendees=["أحمد", "منى"],
                   lines=parse_transcript(AR_TRANSCRIPT))
    assert len(s.decisions) == 1
    assert len(s.actions) == 1
    assert s.actions[0].owner == "أحمد"
    assert "قبل الخميس" in s.actions[0].due
    assert len(s.open_questions) == 1


def test_no_invented_due_date():
    ex = RuleBasedExtractor()
    s = ex.extract(title="Sync", date="", attendees=["Maria"],
                   lines=parse_transcript(
                       "[00:01] Maria: I will update the checklist."))
    assert s.actions[0].due == ""
    assert any("no due date" in a for a in s.ambiguities)


def test_decision_and_named_commitment_both_recorded():
    """D10d: a line carrying both a decision and a named commitment
    ('We decided Maria will send it') is recorded as a decision AND
    an action — the old code dropped the decision."""
    ex = RuleBasedExtractor()
    s = ex.extract(title="Sync", date="", attendees=["Maria"],
                   lines=parse_transcript(
                       "[00:01] Maria: We decided Maria will send the notes by Friday."))
    assert len(s.decisions) == 1
    assert "decided" in s.decisions[0].text
    assert len(s.actions) == 1
    assert s.actions[0].owner == "Maria"
    assert s.actions[0].due == "by Friday"


def test_model_extractor_validates_quotes_and_owners():
    def complete(prompt):
        assert "Transcript:" in prompt
        return json.dumps({
            "summary": "Team agreed on onboarding.",
            "decisions": [{"text": "Approved onboarding flow",
                           "rationale": "Discussed and agreed",
                           "quote": "We approved the new onboarding flow today."}],
            "actions": [{"task": "Update the onboarding checklist",
                         "owner": "Maria", "due": "by Friday",
                         "priority": "High",
                         "quote": "I will update the onboarding checklist by Friday."},
                        {"task": "Do something vague",
                         "owner": "Nobody", "due": "",
                         "priority": "Low",
                         "quote": "a quote that is nowhere in the transcript"}],
            "open_questions": [{"question": "Launch date?",
                                "proposed_owner": "Alex"}]})
    ex = ModelExtractor(complete)
    s = ex.extract(title="Sync", date="", attendees=["Maria", "Alex"],
                   lines=parse_transcript(EN_TRANSCRIPT))
    assert s.summary.startswith("Team agreed")
    assert s.decisions[0].quote.startswith("We approved")
    # The fabricated quote is stripped (evidence check), and the
    # non-attendee owner is flagged, not silently trusted.
    assert s.actions[1].quote == ""
    assert any("not an attendee" in a for a in s.ambiguities)


def test_model_extractor_forged_long_quote_is_stripped():
    """D10e: a long quote whose first 60 chars appear in the transcript
    but whose tail is invented must be stripped — the old check
    matched only the first 60 characters, so this forgery passed."""
    real = ("I will update the onboarding checklist by Friday and also "
            "review the vendor pricing with the team next week.")
    forged = real + " And then we launch the rocket to Mars tomorrow."
    assert len(real) > 60  # the forgery's first 60 chars are verbatim

    def complete(prompt):
        return json.dumps({
            "summary": "S.",
            "decisions": [],
            "actions": [{"task": "Update the checklist", "owner": "Maria",
                         "due": "by Friday", "priority": "High",
                         "quote": forged}],
            "open_questions": []})
    ex = ModelExtractor(complete)
    s = ex.extract(title="Sync", date="", attendees=["Maria"],
                   lines=parse_transcript(f"[00:01] Maria: {real}"))
    assert s.actions[0].quote == ""


def test_model_extractor_bad_json_falls_back():
    ex = ModelExtractor(lambda prompt: "this is not json{{{")
    s = ex.extract(title="Sync", date="", attendees=["Maria"],
                   lines=parse_transcript(EN_TRANSCRIPT))
    assert s.decisions  # rule-based fallback still produced structure
    assert any("not valid JSON" in a for a in s.ambiguities)


def test_summarize_meeting_writes_user_artifact(home):
    summary, rel = summarize_meeting(
        user_id="alice", title="Weekly sync", transcript=EN_TRANSCRIPT,
        date="2026-11-11", attendees=["Maria", "Alex", "Priya"],
        home_root=home)
    assert rel.endswith(".md")
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    text = lib.ws.resolve_for_read(rel).read_text(encoding="utf-8")
    assert "## Decisions" in text and "## Action items" in text
    assert summary.needs_review is True
    # The file is registered in the owner's library.
    assert any(e.rel_path == rel for e in lib.list())


def test_summarize_meeting_empty_inputs_refused(home):
    with pytest.raises(ValueError):
        summarize_meeting(user_id="alice", title=" ", transcript="x",
                          home_root=home)
    with pytest.raises(ValueError):
        summarize_meeting(user_id="alice", title="T", transcript=" ",
                          home_root=home)
