"""INDEPENDENT re-review probes for student-data MCP fix round (idea #4).
Written fresh by the independent reviewer; does NOT import or reuse
fix_probes.py / review_probes.py logic. Covers F1-F7 + §36 + scope.
Run: python3 probes.py   (exit 0 iff all checks pass)
"""
import json, os, re, subprocess, sys, tempfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path("/srv/selena-data/tmp/student-mcp-20261117")
FSRS_DIR = "/srv/selena-data/tmp/fsrs-20261117"
EXAM_DIR = "/srv/selena-data/tmp/exam-mode-20261117"
sys.path.insert(0, str(ROOT))
from study_data import StudyData, load_staged_modules, _strict_int, require_rating, require_duration, require_limit  # noqa
from student_mcp_server import _sanitize_wire_payload, _WIRE_BLOCKED_KEYS, SERVER_VERSION  # noqa

CAIRO = ZoneInfo("Africa/Cairo")
NOW = datetime(2026, 11, 17, 12, 0, tzinfo=CAIRO)
LIPID = "Biochemistry I \u2013 Lecture 1 \u2014 Lipid Chemistry: Simple Lipids"
ORGANIC = "Organic Chemistry"
QUANTUM = "Quantum Physics"

passed, failed = [], []
def check(name, cond, extra=""):
    (passed if cond else failed).append(name)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" :: {extra}" if extra and not cond else ""))

mods = load_staged_modules(FSRS_DIR, EXAM_DIR)
tmp = tempfile.TemporaryDirectory()
fsrs_db = str(Path(tmp.name) / "c.db"); exam_db = str(Path(tmp.name) / "e.db")
store = mods["card_store"].CardStore(fsrs_db)
Card, CardState = mods["card_store"].Card, mods["fsrs_scheduler"].CardState
def add(uid, cid, deck, topic, S=None, due=None, state="new", reps=0, lapses=0, last=None):
    store.add_card(Card(id=cid, user_id=uid, deck=deck, topic=topic,
        front=f"Q {cid}", back=f"A {cid}",
        fsrs=CardState(stability=S, difficulty=7.0, due=due, reps=reps,
                       lapses=lapses, state=state, step=0, last_review=last),
        created_at=NOW - timedelta(days=30)))
add("alice", "a-s100", QUANTUM, "quanta", S=100.0, due=NOW - timedelta(days=1),
    state="review", reps=5, lapses=0, last=NOW - timedelta(days=10))
add("alice", "a-org-1", ORGANIC, "alkanes", S=50.0, due=NOW - timedelta(days=1),
    state="review", reps=3, lapses=1, last=NOW - timedelta(days=5))
add("alice", "a-lip-1", LIPID, "fats", S=50.0, due=NOW - timedelta(days=1),
    state="review", reps=3, lapses=0, last=NOW - timedelta(days=5))
add("bob", "b-1", QUANTUM, "secret", S=10.0, due=NOW - timedelta(days=1),
    state="review", reps=1, lapses=0, last=NOW - timedelta(days=2))
store.close()
mods["exam_store"].connect(exam_db).close()

data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR, fsrs_db=fsrs_db,
                 exam_db=exam_db, exam_dates={ORGANIC: "2026-12-15"},
                 now_fn=lambda: NOW)

# ---- F1: unknown deck -> no cap; mapped decks keep real caps ----
s_q = data._scheduler_for_deck(QUANTUM)
s_free = mods["fsrs_scheduler"].Scheduler(exam_date=None)
check("F1 unknown deck scheduler has no exam cap",
      getattr(s_q, "exam_date", "MISSING") is None, f"exam_date={getattr(s_q,'exam_date','?')}")
check("F1 unknown deck == cap-free scheduler",
      getattr(s_q, "exam_date", None) == getattr(s_free, "exam_date", None))
s_o = data._scheduler_for_deck(ORGANIC)
check("F1 Organic cap 2026-12-15 23:59",
      str(getattr(s_o, "exam_date", "")) .startswith("2026-12-15 23:59"), f"{getattr(s_o,'exam_date','?')}")
s_l = data._scheduler_for_deck(LIPID)
check("F1 Lipid cap 2026-11-30 23:59",
      str(getattr(s_l, "exam_date", "")).startswith("2026-11-30 23:59"), f"{getattr(s_l,'exam_date','?')}")
# behavioural: rating Easy on S=100 unknown-deck card must NOT land on 2026-11-30
res = data.record_rating("alice", "a-s100", 4)
due = res["next_due"] if isinstance(res, dict) else res
check("F1 S=100 unknown deck Easy due != Lipid cap 2026-11-30",
      "2026-11-30" not in str(due), f"due={due}")
# and must equal what a cap-free scheduler produces for the same card
free_sched = mods["fsrs_scheduler"].Scheduler(exam_date=None)
# cross-check via a second StudyData-free path: recompute with review() if available
try:
    st = CardState(stability=100.0, difficulty=7.0, due=NOW - timedelta(days=1),
                   reps=5, lapses=0, state="review", step=0, last_review=NOW - timedelta(days=10))
    out = free_sched.review(st, 4, NOW)
    free_due = out.due if hasattr(out, "due") else out.get("due")
    check("F1 due equals cap-free scheduler due", str(due).startswith(str(free_due)[:10]), f"due={due} free={free_due}")
except Exception as e:
    check("F1 cap-free cross-check (review API)", False, repr(e))

# ---- F2: strict ints ----
for fn, bad, label in [
    (require_rating, 3.9, "rating 3.9"), (require_rating, True, "rating True"),
    (require_rating, "3", "rating '3'"), (require_rating, 3.0, "rating 3.0"),
    (require_limit, 2.5, "limit 2.5"), (require_limit, "5", "limit '5'"),
    (require_duration, 60.0, "duration 60.0"), (require_duration, False, "duration False"),
]:
    try:
        fn(bad); check(f"F2 rejects {label}", False, "no error raised")
    except ValueError:
        check(f"F2 rejects {label}", True)
    except Exception as e:
        check(f"F2 rejects {label}", False, f"wrong exc {type(e).__name__}")
check("F2 valid int 3 accepted", require_rating(3) == 3)
try:
    _strict_int(None, "x"); check("F2 _strict_int rejects None", False)
except ValueError:
    check("F2 _strict_int rejects None", True)
try:
    data.start_exam_session("alice", seed=3.9); check("F2 seed 3.9 rejected", False)
except ValueError:
    check("F2 seed 3.9 rejected", True)
try:
    data.start_exam_session("alice", seed="7"); check("F2 seed '7' rejected", False)
except ValueError:
    check("F2 seed '7' rejected", True)

# ---- F5: session seed (in-process, before wire tests) ----
o1 = [q["id"] for q in data.start_exam_session("alice")["mcqs"]]
o2 = [q["id"] for q in data.start_exam_session("alice")["mcqs"]]
o3 = [q["id"] for q in data.start_exam_session("alice")["mcqs"]]
check("F5 three fresh sessions shuffle differently", len({tuple(o1), tuple(o2), tuple(o3)}) == 3,
      f"{o1} vs {o2} vs {o3}")
p1 = [q["id"] for q in data.start_exam_session("alice", seed=42)["mcqs"]]
p2 = [q["id"] for q in data.start_exam_session("alice", seed=42)["mcqs"]]
check("F5 explicit seed pins order", p1 == p2, f"{p1} vs {p2}")

# ---- F6: stale comment ----
src = (ROOT / "study_data.py").read_text()
check("F6 stale v4-curve comment gone", "NOT the FSRS-v4 curve" not in src)
check("F6 4.5 curve referenced", "FSRS-4.5" in src or "4.5" in src)

# ---- F4 unit: sanitizer strips all 11 keys recursively ----
blocked = {"user_id","stability","retrievability","mean_retrievability","difficulty",
           "state","reps","lapses","need","again_rate","hard_share"}
check("F4 blocked set is exactly the 11 keys", set(_WIRE_BLOCKED_KEYS) == blocked,
      f"{sorted(set(_WIRE_BLOCKED_KEYS) ^ blocked)}")
nested = {"user_id": "alice", "cards": [{"card_id": "x", "stability": 3.1, "front": "q",
          "meta": {"need": 2, "again_rate": 0.5, "keep": 1}}],
          "weak": {"mean_retrievability": 0.8, "hard_share": 0.2, "topic": "t"}}
san = _sanitize_wire_payload(nested)
flat = json.dumps(san)
check("F4 sanitizer drops all blocked keys nested",
      not any(f'"{k}"' in flat for k in blocked) and san["cards"][0]["meta"]["keep"] == 1, flat[:200])
check("F4 sanitizer keeps allowed keys", san["cards"][0]["card_id"] == "x" and san["weak"]["topic"] == "t")

# ---- Wire: real server subprocess ----
env = dict(os.environ, STUDENT_MCP_FSRS_DIR=FSRS_DIR, STUDENT_MCP_EXAM_DIR=EXAM_DIR,
           STUDENT_MCP_FSRS_DB=fsrs_db, STUDENT_MCP_EXAM_DB=exam_db)
proc = subprocess.Popen([sys.executable, str(ROOT / "student_mcp_server.py")],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE, text=True, env=env)
def send(o):
    proc.stdin.write(json.dumps(o, ensure_ascii=False) + "\n"); proc.stdin.flush()
def recv():
    return json.loads(proc.stdout.readline())
send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
r = recv()
check("wire initialize version 0.1.1-staging",
      r["result"]["serverInfo"]["version"] == "0.1.1-staging" and SERVER_VERSION == "0.1.1-staging")
send({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
names = [t["name"] for t in recv()["result"]["tools"]]
check("wire exactly 7 tools, no new tools",
      names == ["list_due_cards","get_weak_topics","get_exam_history","get_exam_countdown",
                "get_daily_plan","record_rating","start_exam_session"], str(names))
def call(i, name, args):
    send({"jsonrpc": "2.0", "id": i, "method": "tools/call",
          "params": {"name": name, "arguments": args}})
    return recv()["result"]
# F3
r = call(3, "list_due_cards", {"user_id": "alice", "bogus_field": 1, "zzz": 2})
check("F3 unknown fields -> isError naming them",
      r["isError"] and "bogus_field" in r["content"][0]["text"] and "zzz" in r["content"][0]["text"],
      r["content"][0]["text"][:160])
r = call(4, "record_rating", {"user_id": "alice", "card_id": "a-org-1"})
check("F3 missing required -> isError naming it",
      r["isError"] and "rating" in r["content"][0]["text"], r["content"][0]["text"][:160])
r = call(5, "record_rating", {"card_id": "a-org-1", "rating": 3})
check("F3 missing user_id -> isError naming it",
      r["isError"] and "user_id" in r["content"][0]["text"], r["content"][0]["text"][:160])
check("F3 old misleading message gone",
      "البيانات اللي اتبعتت مش كاملة" not in (ROOT / "student_mcp_server.py").read_text())
# F2 over the wire
r = call(6, "record_rating", {"user_id": "alice", "card_id": "a-org-1", "rating": 3.9})
check("F2 wire rating 3.9 -> isError", r["isError"], str(r)[:160])
r = call(7, "record_rating", {"user_id": "alice", "card_id": "a-org-1", "rating": True})
check("F2 wire rating true -> isError", r["isError"])
r = call(8, "record_rating", {"user_id": "alice", "card_id": "a-org-1", "rating": "3"})
check("F2 wire rating '3' -> isError", r["isError"])
r = call(9, "list_due_cards", {"user_id": "alice", "limit": 2.5})
check("F2 wire limit 2.5 -> isError", r["isError"])
# F4 over the wire
r = call(10, "list_due_cards", {"user_id": "alice"})
check("F4 wire list_due_cards ok", not r["isError"])
wire = json.dumps(r, ensure_ascii=False)
check("F4 wire payload has none of the 11 blocked keys",
      not any(f'"{k}"' in wire for k in blocked), [k for k in blocked if f'"{k}"' in wire])
cards = r["structuredContent"]["cards"]
check("F4 wire cards carry only public fields",
      all(set(c) <= {"card_id","deck","due","front","kind","topic"} for c in cards),
      str([sorted(c) for c in cards])[:200])
# internal dicts still carry full numbers (by design, not a leak)
check("F4 internal dict still full (by design)", "stability" in data.list_due_cards("alice")["cards"][0])
r = call(11, "get_weak_topics", {"user_id": "alice"})
wire2 = json.dumps(r, ensure_ascii=False)
check("F4 wire weak topics has no blocked keys",
      not any(f'"{k}"' in wire2 for k in blocked), [k for k in blocked if f'"{k}"' in wire2])
# F5 over the wire
r1 = call(12, "start_exam_session", {"user_id": "alice"})
r2 = call(13, "start_exam_session", {"user_id": "alice"})
q1 = [q["id"] for q in r1["structuredContent"]["mcqs"]]
q2 = [q["id"] for q in r2["structuredContent"]["mcqs"]]
check("F5 wire two sessions differ", q1 != q2, f"{q1} vs {q2}")
r3 = call(14, "start_exam_session", {"user_id": "alice", "seed": 7})
r4 = call(15, "start_exam_session", {"user_id": "alice", "seed": 7})
# NOTE (finding O1): seed is NOT in the advertised start_exam_session
# schema, so F3 rejects it over the wire. Explicit-seed pinning is
# in-process only (as FIX-REPORT discloses); wire clients cannot pin order.
check("F5 wire seed rejected as unknown field (F3 x F5 interaction)",
      r3["isError"] and "seed" in r3["content"][0]["text"] and
      r4["isError"] and "seed" in r4["content"][0]["text"],
      json.dumps(r3)[:200])
# §36 over the wire
r = call(16, "list_due_cards", {"user_id": "bob"})
check("S36 bob sees only his own card",
      r["structuredContent"]["total"] == 1 and r["structuredContent"]["cards"][0]["card_id"] == "b-1",
      json.dumps(r["structuredContent"])[:200])
r = call(17, "record_rating", {"user_id": "bob", "card_id": "a-org-1", "rating": 3})
check("S36 bob cannot rate alice's card", r["isError"])
check("S36 no 'back' answer leaks on wire list",
      '"back"' not in json.dumps(call(18, "list_due_cards", {"user_id": "alice"}), ensure_ascii=False))
proc.stdin.close(); proc.wait(timeout=10)

# ---- F7: DESIGN.md ----
d = (ROOT / "DESIGN.md").read_text()
check("F7 DESIGN alerts non-goal", "alert" in d.lower() and ("non-goal" in d.lower() or "not a goal" in d.lower() or "غير هدف" in d or "non-goal" in d))
check("F7 DESIGN no answer/submit tools", "NO answer/submit tools" in d or "no answer/submit" in d.lower())
check("F7 DESIGN in-memory sessions", "in-memory" in d.lower() or "in memory" in d.lower())
check("F7 DESIGN one quiz bank", "ONLY quiz bank" in d or "only quiz bank" in d.lower() or "The ONLY quiz bank" in d)
check("F7 DESIGN no calendar feed", "calendar" in d.lower() and ("no calendar" in d.lower() or "There is no calendar" in d))

# ---- Scope creep ----
code = (ROOT / "student_mcp_server.py").read_text() + (ROOT / "study_data.py").read_text()
check("scope no subprocess/os.system/popen", "subprocess" not in code and "os.system" not in code and "popen" not in code.lower())
check("scope no credentials/token/password", not re.search(r"password|api_key|token\s*=", code))
check("scope no يا صديقي in shipped code", "يا صديقي" not in code.replace('never "يا صديقي"', ""), "only the never-address comment allowed")
check("scope no live paths", not re.search(r"/srv/selena-data/(?!tmp/)|/home/|/root/|selena\.ddnsking", code))
check("scope no Shiori import",
      not re.search(r"^\s*(import|from)\s+shiori\b", code, re.M | re.I))
import ast as _ast
_imported = set()
for _f in (ROOT / "student_mcp_server.py", ROOT / "study_data.py"):
    for _n in _ast.walk(_ast.parse(_f.read_text())):
        if isinstance(_n, _ast.Import):
            _imported.update(a.name.split(".")[0] for a in _n.names)
        elif isinstance(_n, _ast.ImportFrom):
            _imported.add((_n.module or "").split(".")[0])
_allowed = {"__future__", "argparse", "json", "os", "sys", "traceback", "pathlib",
            "importlib", "uuid", "datetime", "zoneinfo", "study_data", "quiz_bank"}
check("scope stdlib-only imports (AST)", _imported <= _allowed, f"imports={sorted(_imported)}")

print(f"\nINDEP-PROBES: {len(passed)} PASS, {len(failed)} FAIL")
if failed:
    print("FAILED:", failed)
sys.exit(1 if failed else 0)
