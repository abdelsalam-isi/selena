"""Function 21 — clinician-visit review flow (health-review skill).

Builds a short, shareable one-page summary for a clinician visit from
the user's stored clinical records + wearable trends. Hard rules:

- Report ONLY values the records contain, with source, dates, units
  and reference range. Never fill a gap with a plausible value.
- A missing test is NOT a normal result. A diagnosis is separate from
  a symptom or an interpretation; provenance is labelled on every line
  (``record`` / ``user report`` / ``interpretation``).
- Gaps (condition without its monitoring test, medication without a
  recorded condition, key test > 1 year old) are raised as QUESTIONS
  for the clinician, never as conclusions. (An earlier draft of this
  docstring also promised "condition without its usual medication" —
  that gap is NOT implemented: naming a usual medication for a
  condition would be a clinical claim this code must not invent.)
- NEVER suggest starting, stopping or changing a medicine — put that
  question in the summary instead. One abnormal flag or a consumer
  device estimate is not a diagnosis.
- Urgent symptoms (chest pain, fainting, severe breathlessness):
  advise timely care FIRST, do not delay it to assemble a history.
- Clinical details stay in the user's own store unless the user asks
  to keep/share them; the summary scope is exactly what was requested.
"""
from __future__ import annotations

import re
import uuid
from datetime import date

from .store import HealthStore, require_user

URGENT_PATTERNS = [
    (re.compile(r"\bchest pain\b", re.I), "Chest pain"),
    (re.compile(r"\bfaint(ed|ing)?\b", re.I), "Fainting"),
    (re.compile(r"\bsevere (shortness of breath|breathlessness)\b", re.I),
     "Severe breathlessness"),
    (re.compile(r"\bcoughing (up )?blood\b", re.I), "Coughing up blood"),
]

# (condition keyword, usual monitoring test keyword) — gap = question.
MONITORING = [
    ("diabetes", "hba1c"),
    ("hypertension", "blood pressure"),
    ("high cholesterol", "lipid"),
    ("hypothyroid", "tsh"),
    ("asthma", "spirometry"),
]


def check_urgent(concern: str) -> list[str]:
    return [label for pat, label in URGENT_PATTERNS if pat.search(concern or "")]


def find_gaps(records, today=None):
    """Return clinician questions (not conclusions) for record gaps."""
    today = today or date.today()
    if isinstance(today, str):
        today = date.fromisoformat(today)
    titles = " ".join((r.get("title") or "") for r in records).lower()
    kinds = {r["kind"] for r in records}
    questions = []
    for condition_kw, test_kw in MONITORING:
        if condition_kw in titles and test_kw not in titles:
            questions.append(
                f"Recorded '{condition_kw}' has no '{test_kw}' result in the "
                f"records checked — is that test due?")
    # Stale key tests: any lab with a result date > 1 year old.
    for r in records:
        if r["kind"] == "lab" and r.get("result_date"):
            try:
                d = date.fromisoformat(str(r["result_date"])[:10])
            except ValueError:
                continue
            if (today - d).days > 365:
                questions.append(
                    f"'{r['title']}' was last recorded {r['result_date']} "
                    f"(over a year ago) — should it be repeated?")
    # Medication without a recorded condition is a question, not an error.
    meds = [r for r in records if r["kind"] == "medication"]
    conds = [r for r in records if r["kind"] == "condition"]
    if meds and not conds:
        questions.append(
            "Medications are recorded without a linked condition in the "
            "records checked — confirm what each medication is for.")
    return questions


def build_visit_summary(store: HealthStore, user_id: str, concern: str,
                        period_start: str | None = None,
                        period_end: str | None = None,
                        include_kinds=None) -> dict:
    """Assemble + persist a visit summary. Returns dict with markdown."""
    require_user(user_id)
    if not concern or not concern.strip():
        raise ValueError("concern is required: a visit summary starts from what bothers the user")
    urgent = check_urgent(concern)
    records = store.clinical_records(user_id)
    if include_kinds:
        records = [r for r in records if r["kind"] in include_kinds]
    if period_start and period_end:
        records = [r for r in records
                   if not r.get("result_date")
                   or (period_start <= str(r["result_date"])[:10] <= period_end)]
    gaps = find_gaps(records)
    summary_id = uuid.uuid4().hex[:12]
    lines = [f"# Visit summary — {concern.strip()}",
             "",
             f"Prepared for a clinician visit. Scope: records held for this "
             f"user only; every value below names its source.",
             ""]
    if urgent:
        lines += ["## ⚠ Seek timely care first",
                  "",
                  f"The concern mentions {', '.join(urgent)}. Do not wait to "
                  f"assemble a full history — seek care promptly, then bring "
                  f"this summary.",
                  ""]
    lines += ["## Current concern (user report)",
              "", f"- {concern.strip()}", "",
              "## Timeline (from records)", ""]
    if records:
        for r in sorted(records, key=lambda x: (str(x.get("result_date") or ""), x["title"])):
            when = r.get("result_date") or r.get("collected_date") or "date not recorded"
            val = f": {r['value_text']} {r.get('unit') or ''}".strip() if r.get("value_text") else ""
            ref = f" (reference: {r['reference_range']})" if r.get("reference_range") else ""
            lines.append(f"- [{when}] [{r['kind']}] {r['title']}{val}{ref} — "
                         f"source: {r['source']} [record]")
    else:
        lines.append("- No clinical records held for this user in the scope checked. "
                     "A missing test is not a normal result.")
    lines += ["", "## Questions for the clinician", ""]
    qs = list(gaps)
    qs.append("What should be monitored next, and how often?")
    if urgent:
        qs.insert(0, f"The concern mentions {', '.join(urgent)} — what should be checked first?")
    for i, q in enumerate(qs, 1):
        lines.append(f"{i}. {q} [interpretation — question, not a conclusion]")
    lines += ["",
              "## Notes",
              "",
              "- One abnormal flag or a consumer-device estimate is not a diagnosis.",
              "- No medication change is suggested here; any start/stop/change "
              "is a question for the clinician.",
              "- Provenance: [record] = from a stored record, [user report] = "
              "the user's own words, [interpretation] = a question or pattern "
              "note, never a diagnosis."]
    markdown = "\n".join(lines)
    data = {"concern": concern.strip(), "urgent_flags": urgent,
            "record_count": len(records), "gap_questions": gaps,
            "period": {"start": period_start, "end": period_end}}
    from datetime import datetime, timezone
    store.save_visit_summary(user_id, summary_id,
                             datetime.now(timezone.utc).isoformat(),
                             concern.strip(), markdown, data)
    return {"user_id": user_id, "summary_id": summary_id,
            "markdown": markdown, "urgent_flags": urgent,
            "record_count": len(records), "gap_questions": gaps}
