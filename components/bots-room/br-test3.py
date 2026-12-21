#!/usr/bin/env python3
"""TEST-ONLY driver for bots-room MVP (run 3: session-lock rotation + cancel).
Prereq (harness only, test DB): old room status reset to active.
Prints ids, statuses, counts, marker booleans ONLY."""
import json, sqlite3, threading, time, urllib.request, urllib.error

SELENA = "http://127.0.0.1:3227"
DB = "file:/opt/selena-botsroom/db-botsroom.db?mode=ro"
STUBLOG = "/opt/selena-botsroom-evidence/stub-requests.jsonl"
ROOM = "93dfd2ea-a08c-4377-8d02-586275d93336"
BOT2 = "db338571-21e6-43a0-8eee-e7a0bce61429"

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

# rotation tick: Cairo slot is wedged (session-lock); fix must rotate + succeed
step("rotation-tick")
old = q("SELECT chatSessionId FROM RoomParticipant WHERE roomId=? AND botId=?", (ROOM, BOT2))
old_sid = old[0][0] if old and old[0] else None
print("cairo session before:", (old_sid or "")[:8], flush=True)
sl0 = stub_lines()
st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
t = tick.get("tick", {}) if isinstance(tick, dict) else {}
print("rotation tick: http=", st, "ok=", t.get("ok"), "bot=", t.get("botName"),
      "round=", t.get("round"), "status=", t.get("status"), flush=True)
new = q("SELECT chatSessionId FROM RoomParticipant WHERE roomId=? AND botId=?", (ROOM, BOT2))
new_sid = new[0][0] if new and new[0] else None
print("cairo session after:", (new_sid or "")[:8], "rotated:", (old_sid != new_sid), flush=True)
token = "REDACTED_EXAMPLE" + BOT2[-8:]
print("fresh-session persona token in new stub lines:", stub_has(token, sl0), flush=True)
st, detail = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("room GET: total:", len(msgs), "roles:", [m["role"] for m in msgs],
      "bot order:", [m.get("botName") for m in msgs if m["role"] == "bot"], flush=True)

# cancel during a healthy room turn (Nile slot)
step("cancel-healthy-turn")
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
tk = result.get("tick", (None, {}))[1]
tk = tk.get("tick", {}) if isinstance(tk, dict) else {}
print("tick thread alive after join:", th.is_alive(), "http:", result.get("tick", (None, None))[0],
      "ok:", tk.get("ok"), "bot:", tk.get("botName"), "status:", tk.get("status"), flush=True)
print("cancel posts 200:", n200, flush=True)
st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
t = tick.get("tick", {}) if isinstance(tick, dict) else {}
print("post-cancel recovery tick: http=", st, "ok=", t.get("ok"), "bot=", t.get("botName"),
      "round=", t.get("round"), "status=", t.get("status"), flush=True)
st, detail = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("final room: total:", len(msgs), "bot order:", [m.get("botName") for m in msgs if m["role"] == "bot"],
      "status:", detail.get("room", {}).get("status") if isinstance(detail, dict) else None, flush=True)
print("\n===== ALL STEPS DONE =====", flush=True)
