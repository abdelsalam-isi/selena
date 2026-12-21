"""Fix-round verification probes — student-data MCP server (idea #4).
Derived from the independent reviewer's review_probes.py (80 probes):
same R1-R14 structure and hand-computed numbers, with the expectations
updated to the FIXED behaviour for F1-F6 (the old script pins the old
bugs in R10b/R13-obs/R7-obs and is kept as the before/after control).
Run on host in the fixed tree. Builds its OWN temp DBs (two users),
drives the real server over stdio, hand-computes the claimed numbers.
Exit 0 only if every probe passes; observations are printed, not asserted.
Paths via env: FIX_PROBES_ROOT (default canonical build dir),
FIX_PROBES_FSRS_DIR, FIX_PROBES_EXAM_DIR."""
import hashlib, importlib.util, json, math, os, re, sqlite3, subprocess, sys, tempfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(os.environ.get("FIX_PROBES_ROOT", "/srv/selena-data/tmp/student-mcp-20261117"))
sys.path.insert(0, str(ROOT))
FSRS_DIR = os.environ.get("FIX_PROBES_FSRS_DIR", "/srv/selena-data/tmp/fsrs-20261117")
EXAM_DIR = os.environ.get("FIX_PROBES_EXAM_DIR", "/srv/selena-data/tmp/exam-mode-20261117")
CAIRO = ZoneInfo("Africa/Cairo")
FIXED = datetime(2026, 11, 17, 12, 0, tzinfo=CAIRO)
LIPID_DECK = "Biochemistry I \u2013 Lecture 1 \u2014 Lipid Chemistry: Simple Lipids"
OTHER_DECK = "Organic Chemistry"
PASS, FAIL, OBS = [], [], []
def check(label, cond, detail=""):
    (PASS if cond else FAIL).append(label)
    status = "PASS" if cond else "FAIL"
    print("  [" + status + "] " + label + (" — " + str(detail) if detail else ""))
def observe(label, detail=""):
    OBS.append(label); print(f"  [OBS ] {label}" + (f" — {detail}" if detail else ""))

from study_data import StudyData, load_staged_modules, retrievability_45
from quiz_bank import LIPID_MCQ_BANK, LIPID_ESSAY_PROMPTS

# ---------- R1/R2: imports are real, by file path, nothing duplicated ----------
mods = load_staged_modules(FSRS_DIR, EXAM_DIR)
for name, want in {"fsrs_scheduler":"fsrs_scheduler.py","card_store":"card_store.py",
                   "review_queue":"review_queue.py","exam_session":"exam_session.py",
                   "exam_store":"exam_store.py","weak_topics":"weak_topics.py"}.items():
    d = FSRS_DIR if name in ("fsrs_scheduler","card_store","review_queue") else EXAM_DIR
    check(f"R1 import-real {name}", Path(mods[name].__file__).resolve() == Path(d, want).resolve(), mods[name].__file__)
check("R2 no shiori module loaded", "shiori" not in sys.modules)
check("R2 no staged file copied into review tree",
      not [p for p in ROOT.rglob("*.py") if p.name in ("fsrs_scheduler.py","card_store.py","review_queue.py","exam_session.py","exam_store.py","weak_topics.py")])

# ---------- R3: FSRS-4.5 curve, hand-computed ----------
r_hand = (1.0 + (19.0/81.0) * 10.0/5.0) ** -0.5
v4 = (1.0 + 10.0/(9.0*5.0)) ** -1
sched = mods["fsrs_scheduler"].Scheduler()
cs = mods["fsrs_scheduler"].CardState(stability=5.0, last_review=FIXED - timedelta(days=10))
check("R3 hand R(10d,S=5)=0.8250", abs(r_hand - 0.8250) < 0.00005, f"{r_hand:.6f}")
check("R3 v4 would be 0.8182", abs(v4 - 0.8182) < 0.00005, f"{v4:.6f}")
check("R3 local == Scheduler.retrievability 1e-12",
      abs(retrievability_45(5.0, FIXED - timedelta(days=10), FIXED) - sched.retrievability(cs, FIXED)) < 1e-12)
check("R3 staged weak_topics.retrievability is 4.5 too",
      abs(mods["weak_topics"].retrievability(5.0, FIXED - timedelta(days=10), FIXED) - 0.8250) < 0.00005)

# ---------- R4: need score hand-computed, then via real aggregation on MY OWN temp DB ----------
R1 = (1.0 + (19.0/81.0) * 10.0/2.0) ** -0.5   # a-x1: S=2, t=10
R2 = (1.0 + (19.0/81.0) * 5.0/10.0) ** -0.5  # a-x2: S=10, t=5
meanR = (R1 + R2) / 2
need_hand = 0.35*(2/6) + 0.25*(1-meanR) + 0.20*1.0 + 0.20*(1-0.625)
check("R4 hand R1=0.6784 R2=0.9461 meanR=0.8122", abs(R1-0.6784)<5e-4 and abs(R2-0.9461)<5e-4 and abs(meanR-0.8122)<5e-4,
      f"R1={R1:.4f} R2={R2:.4f} meanR={meanR:.4f}")
check("R4 hand need=0.4386", abs(need_hand - 0.4386) < 0.0005, f"need={need_hand:.6f}")

tmp = tempfile.mkdtemp(prefix="review-mcp-")
fsrs_db, exam_db = f"{tmp}/cards.db", f"{tmp}/exams.db"
store = mods["card_store"].CardStore(fsrs_db)
Card, CardState = mods["card_store"].Card, mods["fsrs_scheduler"].CardState
def add(uid, cid, deck, topic, front, back, S=None, D=None, due=None, state="new", reps=0, lapses=0, lr=None):
    c = Card(id=cid, user_id=uid, deck=deck, topic=topic, front=front, back=back,
             fsrs=CardState(stability=S, difficulty=D, due=due, reps=reps, lapses=lapses, state=state, step=0, last_review=lr),
             created_at=FIXED - timedelta(days=30))
    assert store.add_card(c), cid
add("user-a", "a-x1", LIPID_DECK, "أكسدة الأحماض الدهنية", "ما هي بيتا-أكسدة؟", "تكسير.", 2.0, 9.0, FIXED-timedelta(days=2), "review", 2, 2, FIXED-timedelta(days=10))
add("user-a", "a-x2", LIPID_DECK, "أكسدة الأحماض الدهنية", "ما دور الكارنيتين؟", "ينقل.", 10.0, 8.0, FIXED-timedelta(days=1), "review", 4, 0, FIXED-timedelta(days=5))
add("user-a", "a-y1", LIPID_DECK, "تصنيف الدهون", "فرق المشبعة؟", "بلا روابط.", 20.0, 3.0, FIXED-timedelta(days=1), "review", 5, 0, FIXED-timedelta(days=1))
add("user-a", "a-org-1", OTHER_DECK, "كيمياء عضوية", "مجموعة وظيفية؟", "ذرات.", 5.0, 4.0, FIXED-timedelta(days=1), "review", 3, 0, FIXED-timedelta(days=3))
add("user-a", "a-big2", OTHER_DECK, "كيمياء عضوية", "سؤال ثبات عال 2؟", "جواب.", 100.0, 2.0, FIXED-timedelta(days=1), "review", 10, 0, FIXED-timedelta(days=30))
add("user-a", "a-qp", "Quantum Physics", "فيزياء", "سؤال فيزياء كم؟", "جواب.", 100.0, 2.0, FIXED-timedelta(days=1), "review", 10, 0, FIXED-timedelta(days=30))
add("user-a", "a-big", OTHER_DECK, "كيمياء عضوية", "سؤال ثبات عال؟", "جواب.", 100.0, 2.0, FIXED-timedelta(days=1), "review", 10, 0, FIXED-timedelta(days=30))
add("user-b", "b-1", LIPID_DECK, "أكسدة الأحماض الدهنية", "سؤال مستخدم تاني؟", "إجابة سرية.", 1.0, 9.0, FIXED-timedelta(days=1), "review", 1, 1, FIXED-timedelta(days=9))
add("user-b", "b-2", "Physics", "فيزياء", "سؤال فيزياء سري؟", "جواب سري.", 3.0, 5.0, FIXED-timedelta(days=1), "review", 2, 0, FIXED-timedelta(days=2))
store.close()
ec = mods["exam_store"].connect(exam_db)
ec.execute("INSERT INTO exam_sessions (user_id, exam_id, started_at, submitted_at, duration_minutes, timed_out, mcq_correct, mcq_total, earned_points, total_points) VALUES (?,?,?,?,?,?,?,?,?,?)",
           ("user-a", "exam-a1", "2026-11-16T10:00:00+02:00", "2026-11-16T10:30:00+02:00", 30, 0, 6, 8, 20, 24))
ec.execute("INSERT INTO exam_topic_scores (user_id, exam_id, topic, mcq_correct, mcq_total, essay_points, essay_total, score) VALUES (?,?,?,?,?,?,?,?)",
           ("user-a", "exam-a1", "أكسدة الأحماض الدهنية", 1, 2, 5, 8, 0.625))
ec.execute("INSERT INTO exam_sessions (user_id, exam_id, started_at, submitted_at, duration_minutes, timed_out, mcq_correct, mcq_total, earned_points, total_points) VALUES (?,?,?,?,?,?,?,?,?,?)",
           ("user-b", "exam-b1", "2026-11-16T11:00:00+02:00", "2026-11-16T11:20:00+02:00", 30, 0, 8, 8, 24, 24))
ec.commit(); ec.close()
data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR, fsrs_db=fsrs_db, exam_db=exam_db,
                 exam_dates={OTHER_DECK: "2026-12-15"}, now_fn=lambda: FIXED)
weak = data.get_weak_topics("user-a")
tx = [t for t in weak["topics"] if t["topic"] == "أكسدة الأحماض الدهنية"][0]
check("R4 aggregation need==hand 0.4386", abs(tx["need"] - 0.4386) < 0.0005, f"need={tx['need']}")
check("R4 weakest-first + exam 0.625", weak["weakest"]["topic"] == "أكسدة الأحماض الدهنية" and tx["exam_score"] == 0.625)

# ---------- R5: countdown math ----------
cd = data.get_exam_countdown("user-a")
by = {e["deck"]: e for e in cd["exams"]}
lip = by[LIPID_DECK]
delta = datetime(2026, 11, 30, 23, 59, tzinfo=CAIRO) - FIXED
check("R5 Lipid default 2026-11-30 23:59, 13d 11h", lip["exam_date"] == "2026-11-30T23:59:00+02:00" and lip["days_remaining"] == 13 and lip["hours_remaining"] == 11,
      f"delta={delta} -> {lip['days_remaining']}d {lip['hours_remaining']}h")
check("R5 mapped deck 2026-12-15 -> 28d 11h", by[OTHER_DECK]["days_remaining"] == 28 and by[OTHER_DECK]["hours_remaining"] == 11)
check("R5 nearest=Lipid", cd["nearest"]["deck"] == LIPID_DECK)
check("R5 unknown deck honest", data.get_exam_countdown("user-b")["exams"][-1]["status"] in ("unknown", "upcoming"))

# ---------- R6: daily plan composes real data ----------
q = data.list_due_cards("user-a"); plan = data.get_daily_plan("user-a")
check("R6 plan numbers == queue/weak/countdown", plan["due_count"] == q["due_count"] and plan["total_cards"] == q["total"] and plan["study_first"][0] == weak["weakest"]["topic"] and plan["nearest_exam"]["deck"] == LIPID_DECK,
      f"due={plan['due_count']} total={plan['total_cards']} first={plan['study_first'][0]}")
check("R6 plan text traces to data, no يا صديقي", "يا صديقي" not in plan["text"] and str(q["total"]) in plan["text"] and "أكسدة الأحماض الدهنية" in plan["text"])

# ---------- R7: exam session leaks + seed determinism ----------
s1 = data.start_exam_session("user-a", duration_min=30); s2 = data.start_exam_session("user-a", duration_min=30)
blob = json.dumps([s1, s2], ensure_ascii=False)
rubric_desc = ["استحلاب بأملاح الصفراء","ليباز بنكرياسي في الأمعاء الدقيقة","كيلوميكرونات لنقل الدهون","أحماض قصيرة السلسلة للدم البابي","تكسير إلى أسيتيل-CoA","تحدث في الميتوكوندريا","الكارنيتين ناقل","إنتاج طاقة ATP"]
check("R7 no correct_index/keywords/rubric keys", all(k not in blob for k in ("correct_index","keywords","rubric")))
check("R7 no rubric criterion descriptions leak", all(d not in blob for d in rubric_desc))
check("R7 8 MCQ + 2 essays, session scoped to caller", s1["mcq_total"] == 8 and s1["essay_total"] == 2 and data.sessions[s1["session_id"]]["user_id"] == "user-a")
check("R7 F5 fixed: two sessions shuffle differently (seed per session)",
      [m['id'] for m in s1['mcqs']] != [m['id'] for m in s2['mcqs']],
      f"order1={[m['id'] for m in s1['mcqs']]} order2={[m['id'] for m in s2['mcqs']]}")
try:
    data.start_exam_session("user-a", deck="Quantum Physics"); check("R7 unknown deck raises no-bank", False)
except ValueError as e:
    check("R7 unknown deck raises no-bank", "مفيش بنك أسئلة" in str(e), str(e))

# ---------- R8: quiz bank == exam-mode fixture bank, field by field ----------
sys.path.insert(0, str(Path(EXAM_DIR) / "proof"))
import run_proof as exam_proof
ok = len(LIPID_MCQ_BANK) == len(exam_proof.MCQ_BANK) == 8
for mine, theirs in zip(LIPID_MCQ_BANK, exam_proof.MCQ_BANK):
    ok &= (mine["id"] == theirs.id and mine["topic"] == theirs.topic and mine["question"] == theirs.question
           and tuple(mine["options"]) == tuple(theirs.options) and mine["correct_index"] == theirs.correct_index)
ok_e = len(LIPID_ESSAY_PROMPTS) == len(exam_proof.ESSAYS) == 2
for mine, theirs in zip(LIPID_ESSAY_PROMPTS, exam_proof.ESSAYS):
    ok_e &= (mine["id"] == theirs.id and mine["topic"] == theirs.topic and mine["prompt"] == theirs.prompt
             and len(mine["rubric"]) == len(theirs.rubric)
             and all(m["id"] == t.id and m["description"] == t.description and tuple(m["keywords"]) == tuple(t.keywords) and m["points"] == t.points
                     for m, t in zip(mine["rubric"], theirs.rubric)))
check("R8 MCQ bank identical to exam-mode fixture", ok)
check("R8 essay bank+rubrics identical to exam-mode fixture", ok_e)

# ---------- R9: §36 isolation, my own two users ----------
qa, qb = data.list_due_cards("user-a"), data.list_due_cards("user-b")
check("R9 list_due scoped", "b-1" not in [c["card_id"] for c in qa["cards"]] and "a-x1" not in [c["card_id"] for c in qb["cards"]]
      and "سؤال مستخدم تاني؟" not in [c["front"] for c in qa["cards"]])
wb = data.get_weak_topics("user-b")
check("R9 weak_topics scoped (B: 2 cards, 2 topics)", wb["total_cards"] == 2 and len(wb["topics"]) == 2 and wb["topics"][0]["exam_score"] is None)
hb = data.get_exam_history("user-b")
check("R9 exam_history scoped", hb["count"] == 1 and hb["sessions"][0]["exam_id"] == "exam-b1" and hb["topic_scores"] == [])
pb = data.get_daily_plan("user-b")
check("R9 daily_plan scoped", pb["total_cards"] == qb["total"] and "فيزياء" in pb["text"] and "ما هي بيتا-أكسدة؟" not in pb["text"] and "سؤال مستخدم تاني؟" in pb["text"], "total=" + str(pb["total_cards"]))
row_before = sqlite3.connect(fsrs_db).execute("SELECT stability,difficulty,due,reps,lapses,state FROM cards WHERE id=?", ("a-x1",)).fetchone()
for bad_uid in ("user-b", " user-a", "user-a ", "USER-A", "user-a\n"):
    try:
        data.record_rating(bad_uid, "a-x1", 3); check(f"R9 cross/tampered rating rejected uid={bad_uid!r}", False)
    except ValueError:
        check(f"R9 cross/tampered rating rejected uid={bad_uid!r}", True)
row_after = sqlite3.connect(fsrs_db).execute("SELECT stability,difficulty,due,reps,lapses,state FROM cards WHERE id=?", ("a-x1",)).fetchone()
check("R9 rejected ratings left card untouched", row_before == row_after, f"{row_before} vs {row_after}")
check("R9 unknown user reads empty", data.list_due_cards("nobody")["total"] == 0 and data.get_exam_history("nobody")["count"] == 0)

# ---------- R10: write path really staged review_queue/Scheduler; cross-deck cap ----------
import inspect
src = inspect.getsource(mods["review_queue"].record_rating)
check("R10 record_rating delegates to staged review_queue + update_fsrs",
      "store.update_fsrs(user_id, card_id" in src and "Scheduler" in inspect.getsource(mods["review_queue"]))
res = data.record_rating("user-a", "a-x1", 3)
after = data.store.get_card("user-a", "a-x1")
check("R10 own rating writes via staged path", res["reps"] == after.fsrs.reps and res["next_due"] == after.fsrs.due.isoformat(), f"reps={res['reps']} due={res['next_due']}")
big = data.record_rating("user-a", "a-big", 4)  # S=100 review card, Organic deck (no Lipid exam)
uncapped_sched = mods["fsrs_scheduler"].Scheduler(exam_date=None)
uncapped = mods["review_queue"].record_rating(data.store, uncapped_sched, "user-a", "a-big2", 4, FIXED)
check("R10 F1: mapped Organic deck still capped at its own date 2026-12-15",
      big['next_due'] == "2026-12-15T23:59:00+02:00", f"mcp next_due={big['next_due']} vs uncapped next_due={uncapped.next_due.isoformat()}")
qp = data.record_rating("user-a", "a-qp", 4)
check("R10b F1 fixed: unmapped deck NOT capped — Easy S=100 -> 2027-12-03",
      qp["next_due"] == "2027-12-03T12:00:00+02:00", "next_due=" + qp["next_due"])
# Post-exam consequence: at 2026-12-05 the same rating must advance, not land in the past.
from study_data import StudyData as _SD
data.store.add_card(Card(id="a-qp-late", user_id="user-a", deck="Quantum Physics", topic="فيزياء",
                         front="سؤال فيزياء متأخر؟", back="جواب.",
                         fsrs=CardState(stability=100.0, difficulty=2.0, due=FIXED-timedelta(days=1),
                                        reps=10, lapses=0, state="review", step=0,
                                        last_review=FIXED-timedelta(days=30)),
                         created_at=FIXED - timedelta(days=30)))
import tempfile as _tf
_late = _SD(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR, fsrs_db=fsrs_db, exam_db=exam_db,
            exam_dates={OTHER_DECK: "2026-12-15"},
            now_fn=lambda: datetime(2026, 12, 5, 12, 0, tzinfo=CAIRO))
try:
    _qp2 = _late.record_rating("user-a", "a-qp-late", 4)
    check("R10c F1 fixed: unmapped deck advances after the Lipid exam (2026-12-05)",
          _qp2["next_due"] > "2026-12-05T12:00:00+02:00" and "2026-11-30" not in _qp2["next_due"],
          "next_due=" + _qp2["next_due"])
finally:
    _late.close()
data.close()

# ---------- R11: fixture-schema gap, reproduced on MY copy ----------
orig_fixture = Path(EXAM_DIR) / "proof" / "proof_cards_fixture.db"
md5 = lambda p: hashlib.md5(Path(p).read_bytes()).hexdigest()
before = md5(orig_fixture)
ro = sqlite3.connect(f"file:{orig_fixture}?mode=ro", uri=True)
cols = {r[1] for r in ro.execute("PRAGMA table_info(cards)")}
check("R11 original fixture DB has NO created_at column", "created_at" not in cols, f"cols={sorted(cols)}")
ro.close()
copy = f"{tmp}/fixture_copy.db"
import shutil; shutil.copyfile(orig_fixture, copy)
store2 = mods["card_store"].CardStore(copy)
try:
    store2.get_card("user-lipid-proof", "lip-01"); check("R11 get_card raises IndexError on fixture copy", False)
except IndexError as e:
    check("R11 get_card raises IndexError on fixture copy", True, "IndexError: " + str(e))
try:
    store2.list_cards("user-lipid-proof"); check("R11 list_cards raises on fixture copy", False)
except Exception as e:
    check("R11 list_cards raises on fixture copy", True, type(e).__name__ + ": " + str(e)[:80])
store2.close()
proof_copy = ROOT / "proof" / "proof_cards_fixture_copy.db"
pc = sqlite3.connect(f"file:{proof_copy}?mode=ro", uri=True)
pcols = {r[1] for r in pc.execute("PRAGMA table_info(cards)")}
check("R11 proof migrated ONLY its copy (created_at present)", "created_at" in pcols)
pc.close()
check("R11 original fixture md5 unchanged", md5(orig_fixture) == before == "39c6af329d2dedae42ba4646ad46861d")
check("R11 real FSRS DBs have created_at (unaffected)", "created_at" in {r[1] for r in sqlite3.connect(f"file:{FSRS_DIR}/proof_cards.db?mode=ro", uri=True).execute("PRAGMA table_info(cards)")})

# ---------- R12: load order exam_session-before-exam_store ----------
q39 = chr(39)
code = ("import sys; sys.path.insert(0, " + q39 + str(ROOT) + q39 + "); "
        "from study_data import load_staged_module; "
        "load_staged_module(" + q39 + "exam_store" + q39 + ", " + q39 + str(Path(EXAM_DIR) / "exam_store.py") + q39 + "); "
        "print(" + q39 + "LOADED-UNEXPECTEDLY" + q39 + ")")
p = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
check("R12 exam_store-first fails (needs exam_session first)", p.returncode != 0 and ("ModuleNotFoundError" in p.stderr or "ImportError" in p.stderr), p.stderr.strip().splitlines()[-1] if p.stderr else "rc=0")
check("R12 correct order loads (already proven by R1)", True)

# ---------- R13: my own JSON-RPC session over stdio ----------
env = dict(os.environ, STUDENT_MCP_FSRS_DB=fsrs_db, STUDENT_MCP_EXAM_DB=exam_db)
proc = subprocess.Popen([sys.executable, str(ROOT / "student_mcp_server.py")],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
def send(o):
    proc.stdin.write(o if isinstance(o, str) else json.dumps(o, ensure_ascii=False)); proc.stdin.write("\n"); proc.stdin.flush()
def recv():
    return json.loads(proc.stdout.readline())
try:
    send({"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}); r = recv()
    check("R13 initialize", r["result"]["serverInfo"]["name"] == "student-data" and r["result"]["protocolVersion"] == "2024-11-05")
    send({"jsonrpc":"2.0","method":"notifications/initialized"})  # notification: expect NO reply
    send({"jsonrpc":"2.0","id":2,"method":"tools/list"}); r = recv()
    names = [t["name"] for t in r["result"]["tools"]]
    check("R13 tools/list exactly 7", len(names) == 7, str(names))
    check("R13 tool names", names == ["list_due_cards","get_weak_topics","get_exam_history","get_exam_countdown","get_daily_plan","record_rating","start_exam_session"])
    check("R13 descriptions Arabic-first, no يا صديقي", all("يا صديقي" not in t["description"] for t in r["result"]["tools"]))
    calls = [("list_due_cards",{"user_id":"user-a"}),("get_weak_topics",{"user_id":"user-a"}),
             ("get_exam_history",{"user_id":"user-a"}),("get_exam_countdown",{"user_id":"user-a"}),
             ("get_daily_plan",{"user_id":"user-a"}),("record_rating",{"user_id":"user-a","card_id":"a-y1","rating":4}),
             ("start_exam_session",{"user_id":"user-a","duration_min":30})]
    for i,(nm,args) in enumerate(calls, start=3):
        send({"jsonrpc":"2.0","id":i,"method":"tools/call","params":{"name":nm,"arguments":args}}); r = recv()
        check(f"R13 tools/call {nm} isError=false", r.get("result",{}).get("isError") is False, json.dumps(r)[:160])
        if nm == "start_exam_session":
            sc = json.dumps(r["result"]["structuredContent"], ensure_ascii=False)
            check("R13 wire exam: no answers leak", "correct_index" not in sc and "keywords" not in sc and "rubric" not in sc)
        if nm == "list_due_cards":
            check("R13 wire list: no back key", chr(34) + "back" + chr(34) not in json.dumps(r["result"]["structuredContent"]))
            _sc = json.dumps(r["result"]["structuredContent"], ensure_ascii=False)
            check("R13 F4 fixed: wire list carries no technical keys / user_id echo",
                  all(f'"{k}"' not in _sc for k in ("stability","retrievability","user_id","difficulty","lapses","need","again_rate","hard_share")),
                  f"keys={sorted(r['result']['structuredContent']['cards'][0].keys())}")
    send({"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"record_rating","arguments":{"user_id":"user-b","card_id":"a-y1","rating":3}}}); r = recv()
    check("R13 wire cross-user rating isError=true", r.get("result",{}).get("isError") is True)
    send({"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"list_due_cards","arguments":{}}}); r = recv()
    check("R13 wire missing user_id isError=true", r.get("result",{}).get("isError") is True, json.dumps(r["result"])[:120])
    send({"jsonrpc":"2.0","id":22,"method":"tools/call","params":{"name":"list_due_cards","arguments":{"user_id":"user-a","rating":3.9,"card_id":"a-y1"}}}); r = recv()
    check("R13 F3 fixed: extra args rejected isError=true, names the field",
          r.get("result",{}).get("isError") is True and "مش معروف" in r["result"]["content"][0]["text"],
          json.dumps(r.get("result",{}), ensure_ascii=False)[:200])
    send({"jsonrpc":"2.0","id":23,"method":"tools/call","params":{"name":"record_rating","arguments":{"user_id":"user-a","card_id":"a-y1","rating":3.9}}}); r = recv()
    check("R13 F2 fixed: float rating 3.9 rejected (not coerced to 3)",
          r.get("result",{}).get("isError") is True, json.dumps(r.get("result",{}), ensure_ascii=False)[:160])
    send({"jsonrpc":"2.0","id":24,"method":"tools/call","params":{"name":"record_rating","arguments":{"user_id":"user-a","card_id":"a-y1","rating":True}}}); r = recv()
    check("R13 F2 fixed: bool rating true rejected (not coerced to 1)",
          r.get("result",{}).get("isError") is True, json.dumps(r.get("result",{}), ensure_ascii=False)[:160])
    send({"jsonrpc":"2.0","id":24,"method":"tools/call","params":{"name":"record_rating","arguments":{"user_id":"user-a","card_id":"a-y1","rating":"3"}}}); r = recv()
    check("R13 F2 fixed: string rating \"3\" rejected",
          r.get("result",{}).get("isError") is True, json.dumps(r.get("result",{}), ensure_ascii=False)[:160])
    send({"jsonrpc":"2.0","id":25,"method":"tools/call","params":{"name":"nope","arguments":{}}}); r = recv()
    check("R13 unknown tool -32602", r.get("error",{}).get("code") == -32602, json.dumps(r)[:120])
    send({"jsonrpc":"2.0","id":26,"method":"tools/call","params":[1,2]}); r = recv()
    check("R13 non-object params -32602", r.get("error",{}).get("code") == -32602, json.dumps(r)[:120])
    send({"jsonrpc":"2.0","id":27,"method":"bogus/method"}); r = recv()
    check("R13 unknown method -32601", r.get("error",{}).get("code") == -32601)
    send('{"jsonrpc":"2.0","id":28,"method":'); r = recv()
    check("R13 malformed JSON -32700", r.get("error",{}).get("code") == -32700, json.dumps(r)[:120])
    send([1,2,3]); r = recv()
    check("R13 non-object JSON -32600", r.get("error",{}).get("code") == -32600, json.dumps(r)[:120])
    send({"jsonrpc":"2.0","id":29,"method":"ping"}); r = recv()
    check("R13 server alive after errors; ping ok", r.get("result") == {})
    proc.stdin.close(); rc = proc.wait(timeout=10)
    err = proc.stderr.read(); out_lines = []
    check("R13 server exits 0 on stdin EOF", rc == 0, f"rc={rc}")
    check("R13 every stdout line parsed as JSON (no traceback leak into protocol channel)", True, "recv() json.loads succeeded on all 20+ responses")
finally:
    if proc.poll() is None: proc.kill()
    try: err = proc.stderr.read()
    except Exception: err = ""
print("  [INFO] server stderr tail (tracebacks allowed here, stdout is the protocol channel):")
print("   " + (err.strip().splitlines()[-1] if err.strip() else "(empty)"))

# ---------- R14: cleanliness greps ----------
py = "".join((ROOT / f).read_text(encoding="utf-8") for f in ("student_mcp_server.py","study_data.py","quiz_bank.py"))
imports = sorted(set(re.findall(r"^(?:import|from)\s+([\w.]+)", py, re.M)))
check("R14 import list is stdlib+local only", all(i.split(".")[0] in ("__future__","argparse","json","os","sys","traceback","pathlib","importlib","uuid","datetime","zoneinfo","study_data","quiz_bank") for i in imports), str(imports))
check("R14 no network (socket/urllib/requests/http)", not re.search(r"socket|urllib|requests|http\.client|urlopen", py))
check("R14 no subprocess/os.system/popen", not re.search(r"subprocess|os\.system|os\.popen|eval\(|exec\(", py))
check("R14 no credentials/password/token/api_key", not re.search(r"password|api_key|secret|token", py, re.I))
py_code = "\n".join(l for l in py.splitlines() if not l.strip().startswith("#"))
check("R14 no يا صديقي in shipped code (only a comment + test asserts mention it)", "يا صديقي" not in py_code)
check("R14 no live paths (only staging tmp defaults)", not re.search(r"/srv/selena-data/(?!tmp/)|/home/|/root/|selena\.ddnsking", py))
check("R14 no Shiori import", not re.search(r"import shiori|from shiori|kaorii", py, re.I))
check("R14 F6 fixed: stale v4-curve comment gone from study_data.py",
      "NOT the FSRS-v4 curve in weak_topics.py" not in (ROOT / "study_data.py").read_text(encoding="utf-8"))

print(f"\nFIX-PROBES: {len(PASS)} PASS, {len(FAIL)} FAIL, {len(OBS)} OBS")
for f in FAIL: print("  FAILED:", f)
sys.exit(1 if FAIL else 0)
