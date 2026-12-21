#!/usr/bin/env python3
"""TEST-ONLY supplemental driver for bots-room MVP (run 2).
Reuses run-1 room/bots; covers c2 (corrected room read + recovery tick),
f (cancel during room turn), d (pause/stop), e (cross-user), groups-probe,
g (regression), a3 (create+delete a spare bot).
Prints ids, statuses, lengths, counts, marker booleans ONLY."""
import base64, json, sqlite3, threading, time, urllib.request, urllib.error

SELENA = "http://127.0.0.1:3227"
DB = "file:/opt/selena-botsroom/db-botsroom.db?mode=ro"
STUBLOG = "/opt/selena-botsroom-evidence/stub-requests.jsonl"
FILEMARKER = "CHAT-FILE-MARKER-74162"
BOT1 = "045b7a14-2d97-44cc-99f7-051d3653d928"
BOT2 = "db338571-21e6-43a0-8eee-e7a0bce61429"
ROOM = "93dfd2ea-a08c-4377-8d02-586275d93336"

def cookie(user):
    return open(f"/opt/selena-botsroom-scripts/cookie-{user}.txt").read().strip()

def req(method, path, user, body=None, timeout=300):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(SELENA + path, data=data,
        headers={"Content-Type": "application/json", "Cookie": cookie(user)}, method=method)
    try:
        resp = urllib.request.urlopen(r, timeout=timeout)
        return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:400]
    except Exception as e:
        return 0, f"{type(e).__name__}: {str(e)[:200]}"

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
        return -1

def stub_has(marker, since):
    try:
        with open(STUBLOG, "rb") as fh:
            lines = fh.read().split(b"\n")
        return any(marker.encode() in (l or b"") for l in lines[since:])
    except FileNotFoundError:
        return False

def step(name):
    print(f"\n===== STEP {name} =====", flush=True)

def poll_msg(mid, timeout=300):
    t0 = time.time()
    while time.time() - t0 < timeout:
        rows = q("SELECT status, length(content) FROM Message WHERE id=?", (mid,))
        if rows and rows[0][0] in ("done", "cancelled", "failed"):
            return rows[0]
        time.sleep(5)
    rows = q("SELECT status, length(content) FROM Message WHERE id=?", (mid,))
    return rows[0] if rows else ("unknown", -1)

# c2. corrected room read + recovery tick after honest failure note
step("c2-room-read-and-recovery")
st, detail = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("room GET:", st, "total:", len(msgs), "roles:", [m["role"] for m in msgs],
      "order:", [m.get("botName") for m in msgs if m["role"] == "bot"],
      "status:", detail.get("room", {}).get("status") if isinstance(detail, dict) else None, flush=True)
st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
t = tick.get("tick", {}) if isinstance(tick, dict) else {}
print("recovery tick: http=", st, "ok=", t.get("ok"), "bot=", t.get("botName"),
      "round=", t.get("round"), "status=", t.get("status"), flush=True)

# f. cancel during a room turn
step("f-cancel-room-turn")
result = {}
def do_tick():
    st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
    result["tick"] = (st, tick)
th = threading.Thread(target=do_tick, daemon=True)
th.start()
sess = [r[0] for r in q("SELECT chatSessionId FROM RoomParticipant WHERE roomId=?", (ROOM,)) if r[0]]
found = []
for _ in range(9):
    time.sleep(10)
    rows = q("SELECT id, status FROM Message WHERE sessionId IN (%s) AND role='assistant' AND status IN ('streaming','waiting') ORDER BY createdAt DESC LIMIT 5" % ",".join("?" * len(sess)), tuple(sess)) if sess else []
    if rows:
        found = rows
        break
print("streaming rows at cancel time:", [(r[0][:8], r[1]) for r in found], flush=True)
n200 = 0
for mid, _s in found:
    st, _b = req("POST", f"/selena/api/chat/{mid}/cancel", "br-alpha", {})
    if st == 200:
        n200 += 1
    print("cancel post:", mid[:8], st, flush=True)
th.join(timeout=300)
print("tick thread alive after join:", th.is_alive(), "result:", result.get("tick", (None, None))[0],
      (result.get("tick", (None, {}))[1].get("tick", {}) if isinstance(result.get("tick", (None, {}))[1], dict) else None), flush=True)
st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
t = tick.get("tick", {}) if isinstance(tick, dict) else {}
print("post-cancel recovery tick: http=", st, "ok=", t.get("ok"), "bot=", t.get("botName"),
      "round=", t.get("round"), "status=", t.get("status"), flush=True)

# d. pause/stop
step("d-pause-stop")
st, b = req("POST", f"/selena/api/rooms/{ROOM}/pause", "br-alpha", {})
print("pause:", st, (b.get("room", {}) or {}).get("status") if isinstance(b, dict) else b, flush=True)
st, b = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
print("tick while paused (expect 400):", st, flush=True)
st, b = req("POST", f"/selena/api/rooms/{ROOM}/resume", "br-alpha", {})
print("resume:", st, (b.get("room", {}) or {}).get("status") if isinstance(b, dict) else b, flush=True)
st, d0 = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
n0 = len(d0.get("messages", [])) if isinstance(d0, dict) else -1
st, b = req("POST", f"/selena/api/rooms/{ROOM}/stop", "br-alpha", {})
print("stop:", st, (b.get("room", {}) or {}).get("status") if isinstance(b, dict) else b, flush=True)
st, b = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
print("tick after stop (expect 400):", st, flush=True)
time.sleep(10)
st, d1 = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
n1 = len(d1.get("messages", [])) if isinstance(d1, dict) else -1
print("messages before/after stop wait:", n0, n1, "(equal = no further turns)", flush=True)

# e. cross-user denial
step("e-cross-user")
for method, path, body in [
    ("GET", f"/selena/api/bots/{BOT1}", None),
    ("POST", f"/selena/api/bots/{BOT1}/chat", {"message": "hi"}),
    ("GET", f"/selena/api/rooms/{ROOM}", None),
    ("POST", f"/selena/api/rooms/{ROOM}/message", {"message": "hi"}),
    ("POST", f"/selena/api/rooms/{ROOM}/tick", {}),
]:
    st, b = req(method, path, "br-beta", body)
    print(f"beta {method} {path.split('/selena/api/')[-1]} -> {st}", flush=True)
st, b = req("GET", "/selena/api/bots", "br-beta")
print("beta own bots count (expect 0):", len(b.get("bots", [])) if isinstance(b, dict) else b, flush=True)
st, b = req("GET", "/selena/api/rooms", "br-beta")
print("beta own rooms count (expect 0):", len(b.get("rooms", [])) if isinstance(b, dict) else b, flush=True)

# groups-probe
step("groups-probe")
st, b = req("POST", "/selena/api/rpc", "br-alpha", {"method": "groups.list", "params": {}})
print("rpc groups.list:", st, str(b)[:200], flush=True)

# g. regression spot-check
step("g-regression")
st, ack = req("POST", "/selena/api/chat", "br-alpha", {"message": "Regression plain turn: say ok."})
print("plain chat ack:", st, list(ack.keys()) if isinstance(ack, dict) else ack, flush=True)
sid = ack.get("sessionId") if isinstance(ack, dict) else None
mid = ack.get("messageId") if isinstance(ack, dict) else None
if not mid and sid:
    rows = q("SELECT id FROM Message WHERE sessionId=? AND role='assistant' ORDER BY createdAt DESC LIMIT 1", (sid,))
    mid = rows[0][0] if rows else None
print("plain turn settle:", poll_msg(mid) if mid else "NO-MID", flush=True)
if sid:
    st, ack2 = req("POST", "/selena/api/chat", "br-alpha", {"message": "Follow-up: say ok again.", "sessionId": sid})
    mid2 = ack2.get("messageId") if isinstance(ack2, dict) else None
    if not mid2:
        rows = q("SELECT id FROM Message WHERE sessionId=? AND role='assistant' ORDER BY createdAt DESC LIMIT 1", (sid,))
        mid2 = rows[0][0] if rows else None
    print("follow-up settle:", poll_msg(mid2) if mid2 else "NO-MID", flush=True)
sl0 = stub_lines()
note = base64.b64encode(("Test note " + FILEMARKER + "\n").encode()).decode()
st, ack3 = req("POST", "/selena/api/chat", "br-alpha", {"message": "Read the attached note and confirm.",
    "attachments": [{"name": "br-note.txt", "mime": "text/plain", "dataBase64": note}]})
mid3 = ack3.get("messageId") if isinstance(ack3, dict) else None
if not mid3:
    sid3 = ack3.get("sessionId") if isinstance(ack3, dict) else None
    rows = q("SELECT id FROM Message WHERE sessionId=? AND role='assistant' ORDER BY createdAt DESC LIMIT 1", (sid3,)) if sid3 else []
    mid3 = rows[0][0] if rows else None
print("file chat settle:", poll_msg(mid3) if mid3 else "NO-MID",
      "marker_in_new_stub:", stub_has(FILEMARKER, sl0), flush=True)
st, ack4 = req("POST", "/selena/api/chat", "br-alpha", {"message": "This turn will be cancelled."})
mid4 = ack4.get("messageId") if isinstance(ack4, dict) else None
time.sleep(5)
if mid4:
    st, _b = req("POST", f"/selena/api/chat/{mid4}/cancel", "br-alpha", {})
    print("cancel-test ack:", st, "settle:", poll_msg(mid4, timeout=120), flush=True)
else:
    print("cancel-test: NO-MID", flush=True)

# a3. spare bot create + delete
step("a3-create-delete-spare-bot")
st, b = req("POST", "/selena/api/bots", "br-alpha", {"name": "Temp", "persona": "Temporary test bot.", "avatar": "✨"})
bid = b.get("bot", {}).get("id") if isinstance(b, dict) else None
print("create spare:", st, "id:", (bid or "")[:8], flush=True)
if bid:
    st, _b = req("DELETE", f"/selena/api/bots/{bid}", "br-alpha")
    print("delete spare:", st, flush=True)
    st, _b = req("GET", f"/selena/api/bots/{bid}", "br-alpha")
    print("GET deleted (expect 404):", st, flush=True)
st, b = req("GET", "/selena/api/bots", "br-alpha")
print("alpha bots count (expect 2):", len(b.get("bots", [])) if isinstance(b, dict) else b, flush=True)

print("\n===== ALL STEPS DONE =====", flush=True)
