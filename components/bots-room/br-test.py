#!/usr/bin/env python3
"""TEST-ONLY driver for bots-room MVP. Prints ids, statuses, lengths,
counts, marker-presence booleans, log-line summaries ONLY. Never message
content, file content, or stub bodies.
Usage: br-test.py (runs the full sequence; each step prints STEP lines).
"""
import base64, json, sqlite3, sys, threading, time, urllib.request, urllib.error

SELENA = "http://127.0.0.1:3227"
HERMES = "http://127.0.0.1:18644"
DB = "file:/opt/selena-botsroom/db-botsroom.db?mode=ro"
STUBLOG = "/opt/selena-botsroom-evidence/stub-requests.jsonl"
SELENALOG = "/opt/selena-botsroom-evidence/log-selena.txt"
FILEMARKER = "CHAT-FILE-MARKER-74162"

def cookie(user):
    return open(f"/opt/selena-botsroom-scripts/cookie-{user}.txt").read().strip()

def req(method, path, user, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(SELENA + path, data=data,
        headers={"Content-Type": "application/json", "Cookie": cookie(user)}, method=method)
    try:
        resp = urllib.request.urlopen(r, timeout=300)
        return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:400]
    except Exception as e:
        return 0, f"{type(e).__name__}: {str(e)[:200]}"

def req_anon(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(SELENA + path, data=data,
        headers={"Content-Type": "application/json"}, method=method)
    try:
        resp = urllib.request.urlopen(r, timeout=60)
        return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300]

def q(sql, params=()):
    try:
        c = sqlite3.connect(DB, uri=True)
        rows = c.execute(sql, params).fetchall()
        c.close()
        return rows
    except Exception as e:
        return [("DB-ERR", str(e)[:150])]

def stub_lines():
    try:
        with open(STUBLOG, "rb") as fh:
            return fh.read().count(b"\n")
    except FileNotFoundError:
        return 0

def stub_token_since(before, token):
    try:
        with open(STUBLOG, "rb") as fh:
            lines = fh.read().decode(errors="replace").splitlines()
        new = lines[before:]
        return len(new), any(token in ln for ln in new), sum(len(ln) for ln in new)
    except FileNotFoundError:
        return 0, False, 0

def log_bytes():
    try:
        import os
        return os.path.getsize(SELENALOG)
    except OSError:
        return 0

def ctx_lines_since(before):
    try:
        with open(SELENALOG, "rb") as fh:
            fh.seek(before)
            new = fh.read().decode(errors="replace")
        return [ln[:220] for ln in new.splitlines() if "hermes-context" in ln]
    except Exception as e:
        return [f"LOG-ERR {e}"]

def step(name):
    print(f"\n===== STEP {name} =====", flush=True)

state = {}

# 0. sanity
step("0-sanity")
print("anon bots:", req_anon("GET", "/selena/api/bots")[0], flush=True)
print("anon rooms:", req_anon("GET", "/selena/api/rooms")[0], flush=True)
st, bots = req("GET", "/selena/api/bots", "br-alpha")
print("alpha bots list:", st, "count:", len(bots.get("bots", [])) if isinstance(bots, dict) else bots, flush=True)

# a1. create bots
step("a1-create-bots")
st, b1 = req("POST", "/selena/api/bots", "br-alpha",
    {"name": "Nile", "persona": "You are a witty Egyptian tour guide bot. Speak in Egyptian dialect, keep replies short and funny, and always mention the Nile in one sentence.", "avatar": "🤖"})
print("create bot1:", st, "id:", b1.get("bot", {}).get("id") if isinstance(b1, dict) else b1, flush=True)
state["bot1"] = b1["bot"]["id"]
st, b2 = req("POST", "/selena/api/bots", "br-alpha",
    {"name": "Cairo", "persona": "You are a serious historian bot. Speak in formal Arabic, give one precise historical fact per reply, never joke.", "avatar": "🧠"})
print("create bot2:", st, "id:", b2.get("bot", {}).get("id") if isinstance(b2, dict) else b2, flush=True)
state["bot2"] = b2["bot"]["id"]
st, bad = req("POST", "/selena/api/bots", "br-alpha", {"name": "", "persona": "x"})
print("create invalid bot (expect 400):", st, flush=True)

# a2. bot chat (first turn -> persona token must reach stub log)
step("a2-bot-chat")
tok1 = "BOT-PERSONA-" + state["bot1"][-8:]
sb, lb = stub_lines(), log_bytes()
st, chat = req("POST", f"/selena/api/bots/{state['bot1']}/chat", "br-alpha",
    {"message": "Hello Nile, say hi in your own style."})
n, present, chars = stub_token_since(sb, tok1)
print("bot chat:", st, "status:", chat.get("status") if isinstance(chat, dict) else chat,
      "content_len:", len(chat.get("content", "")) if isinstance(chat, dict) else 0,
      "stub_new:", n, "persona_token_in_stub:", present, "stub_chars:", chars, flush=True)
print("ctx lines:", ctx_lines_since(lb), flush=True)
state["bot1_chat_session"] = chat.get("sessionId") if isinstance(chat, dict) else None

# b. room + 6 ticks = 3 full rounds
step("b-room-create")
st, room = req("POST", "/selena/api/rooms", "br-alpha",
    {"title": "Nile vs Cairo", "botIds": [state["bot1"], state["bot2"]], "maxRounds": 10})
print("create room:", st, "id:", room.get("room", {}).get("id") if isinstance(room, dict) else room, flush=True)
state["room"] = room["room"]["id"]
order = []
for i in range(1, 7):
    sb = stub_lines()
    st, tick = req("POST", f"/selena/api/rooms/{state['room']}/tick", "br-alpha", {})
    t = tick.get("tick", {}) if isinstance(tick, dict) else {}
    n, present, chars = stub_token_since(sb, "BOT-PERSONA-" + (t.get("botId", "") or "")[-8:] if t.get("botId") else "NO-BOT")
    order.append(t.get("botName"))
    print(f"tick {i}: http={st} ok={t.get('ok')} bot={t.get('botName')} round={t.get('round')} status={t.get('status')} stub_new={n} persona_token={present}", flush=True)
st, detail = req("GET", f"/selena/api/rooms/{state['room']}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
botmsgs = [m for m in msgs if m["role"] == "bot"]
print("room after 6 ticks: bot_messages:", len(botmsgs), "order:", order,
      "currentRound:", detail.get("room", {}).get("currentRound") if isinstance(detail, dict) else None,
      "bot_names_in_order:", [m.get("botName") for m in botmsgs], flush=True)

# c. user message into room + 2 ticks (bots respond)
step("c-user-message")
st, um = req("POST", f"/selena/api/rooms/{state['room']}/message", "br-alpha",
    {"message": "Bots: each of you, what is the best thing about Cairo in one sentence?"})
print("user message:", st, flush=True)
for i in range(1, 3):
    st, tick = req("POST", f"/selena/api/rooms/{state['room']}/tick", "br-alpha", {})
    t = tick.get("tick", {}) if isinstance(tick, dict) else {}
    print(f"post-user tick {i}: http={st} ok={t.get('ok')} bot={t.get('botName')} round={t.get('round')} status={t.get('status')}", flush=True)
st, detail = req("GET", f"/selena/api/rooms/{state['room']}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("room messages total:", len(msgs), "roles:", [m["role"] for m in msgs], flush=True)

# f. cancel during a room turn (before pause/stop, room still active)
step("f-cancel-room-turn")
result = {}
def do_tick():
    st, tick = req("POST", f"/selena/api/rooms/{state['room']}/tick", "br-alpha", {})
    result["tick"] = (st, tick)
th = threading.Thread(target=do_tick, daemon=True)
th.start()
time.sleep(20)
# find streaming assistant message in any participant session
rows = q("SELECT id, sessionId FROM Message WHERE status IN ('streaming','waiting') AND role='assistant' ORDER BY createdAt DESC LIMIT 5")
print("streaming rows at cancel time:", [(r[0][:8], r[1][:8]) for r in rows if r[0] != "DB-ERR"], flush=True)
cancelled = 0
for mid, _sid in rows:
    if mid == "DB-ERR":
        continue
    st, cresp = req("POST", f"/selena/api/chat/{mid}/cancel", "br-alpha", {})
    print("cancel post:", st, str(cresp)[:150], flush=True)
    if st == 200:
        cancelled += 1
th.join(timeout=300)
print("tick thread alive after join:", th.is_alive(), "result:", str(result.get("tick"))[:300], "cancel_posts_200:", cancelled, flush=True)
time.sleep(5)
st, detail = req("GET", f"/selena/api/rooms/{state['room']}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("room status after cancel:", detail.get("room", {}).get("status") if isinstance(detail, dict) else None,
      "last message role:", msgs[-1]["role"] if msgs else None, flush=True)

# d. pause/stop
step("d-pause-stop")
st, pr = req("POST", f"/selena/api/rooms/{state['room']}/pause", "br-alpha", {})
print("pause:", st, pr if not isinstance(pr, dict) else pr.get("status"), flush=True)
st, tk = req("POST", f"/selena/api/rooms/{state['room']}/tick", "br-alpha", {})
print("tick while paused (expect 400):", st, flush=True)
st, rr = req("POST", f"/selena/api/rooms/{state['room']}/resume", "br-alpha", {})
print("resume:", st, rr if not isinstance(rr, dict) else rr.get("status"), flush=True)
st, detail0 = req("GET", f"/selena/api/rooms/{state['room']}", "br-alpha")
n0 = len(detail0.get("messages", [])) if isinstance(detail0, dict) else -1
st, sr = req("POST", f"/selena/api/rooms/{state['room']}/stop", "br-alpha", {})
print("stop:", st, sr if not isinstance(sr, dict) else sr.get("status"), flush=True)
st, tk = req("POST", f"/selena/api/rooms/{state['room']}/tick", "br-alpha", {})
print("tick after stop (expect 400):", st, flush=True)
time.sleep(10)
st, detail1 = req("GET", f"/selena/api/rooms/{state['room']}", "br-alpha")
n1 = len(detail1.get("messages", [])) if isinstance(detail1, dict) else -1
print("messages before/after stop wait:", n0, n1, "(equal = no further turns)", flush=True)

# e. cross-user denial
step("e-cross-user")
for method, path, body in [
    ("GET", f"/selena/api/bots/{state['bot1']}", None),
    ("POST", f"/selena/api/bots/{state['bot1']}/chat", {"message": "hi"}),
    ("GET", f"/selena/api/rooms/{state['room']}", None),
    ("POST", f"/selena/api/rooms/{state['room']}/message", {"message": "intruder"}),
    ("POST", f"/selena/api/rooms/{state['room']}/tick", {}),
]:
    st, resp = req(method, path, "br-beta", body)
    print(f"beta {method} {path.split('/')[3:]} -> {st}", flush=True)
st, blist = req("GET", "/selena/api/bots", "br-beta")
print("beta own bots count (expect 0):", len(blist.get("bots", [])) if isinstance(blist, dict) else blist, flush=True)
st, rlist = req("GET", "/selena/api/rooms", "br-beta")
print("beta own rooms count (expect 0):", len(rlist.get("rooms", [])) if isinstance(rlist, dict) else rlist, flush=True)

# groups verification (read-only probe, normal user)
step("groups-probe")
reqh = urllib.request.Request(SELENA + "/selena/api/rpc",
    data=json.dumps({"method": "groups.list", "params": {}}).encode(),
    headers={"Content-Type": "application/json", "Cookie": cookie("br-alpha")}, method="POST")
try:
    resp = urllib.request.urlopen(reqh, timeout=30)
    print("rpc groups.list:", resp.status, resp.read().decode()[:300], flush=True)
except urllib.error.HTTPError as e:
    print("rpc groups.list:", e.code, e.read().decode()[:300], flush=True)
except Exception as e:
    print("rpc groups.list ERR:", type(e).__name__, str(e)[:200], flush=True)

# g. regression: normal chat, file chat, follow-up, cancel
step("g-regression")
def chat_turn(message, session=None, attach=None):
    body = {"message": message, "mode": "chat"}
    if session:
        body["sessionId"] = session
    if attach:
        body["attachments"] = [attach]
    sb, lb = stub_lines(), log_bytes()
    st, ack = req("POST", "/selena/api/chat", "br-alpha", body)
    if st != 200:
        print("chat ack FAILED:", st, str(ack)[:200], flush=True)
        return None, None
    sid, mid = ack.get("sessionId"), ack.get("messageId")
    status = None
    t0 = time.time()
    while time.time() - t0 < 280:
        rows = q("SELECT status, LENGTH(content) FROM Message WHERE id=?", (mid,))
        if rows and rows[0][0] in ("done", "failed", "cancelled"):
            status = rows[0]
            break
        time.sleep(10)
    n, present, chars = stub_token_since(sb, FILEMARKER)
    print(f"chat turn: session={str(sid)[:8]} status={status} stub_new={n} filemarker={present}", flush=True)
    return sid, mid

sid, _ = chat_turn("Regression plain turn: reply with one short sentence.")
if sid:
    chat_turn("Regression follow-up: reply with one short sentence.", session=sid)
note = ("Regression file note. " + FILEMARKER + " Reply with one short sentence.").encode()
b64 = base64.b64encode(note).decode()
sid2, _ = chat_turn("Regression file turn: read the attached note and reply with one short sentence.",
                    attach={"name": "br-note.txt", "mime": "text/plain", "dataBase64": b64})
# cancel regression (plain chat, fh-cancel pattern)
st, ack = req("POST", "/selena/api/chat", "br-alpha", {"message": "Regression cancel turn, reply with one short sentence.", "mode": "chat"})
print("cancel-test ack:", st, flush=True)
if st == 200:
    mid = ack.get("messageId")
    time.sleep(5)
    st, cresp = req("POST", f"/selena/api/chat/{mid}/cancel", "br-alpha", {})
    print("cancel-test post:", st, str(cresp)[:200], flush=True)
    time.sleep(10)
    rows = q("SELECT status, LENGTH(content) FROM Message WHERE id=?", (mid,))
    print("cancel-test row:", rows, flush=True)

print("\n===== ALL STEPS DONE =====", flush=True)
