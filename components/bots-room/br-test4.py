#!/usr/bin/env python3
"""TEST-ONLY driver for bots-room MVP (run 4).
(1) Cancel a room turn with 2s DB polling (catch the in-flight row).
(2) Concurrent ticks on the same slot -> session lock -> rotation retry.
Prints ids, statuses, counts, marker booleans ONLY."""
import json, sqlite3, threading, time, urllib.request, urllib.error

SELENA = "http://127.0.0.1:3227"
DB = "file:/opt/selena-botsroom/db-botsroom.db?mode=ro"
STUBLOG = "/opt/selena-botsroom-evidence/stub-requests.jsonl"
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

def step(name):
    print(f"\n===== STEP {name} =====", flush=True)

def part_sessions():
    return [r[0] for r in q("SELECT chatSessionId FROM RoomParticipant WHERE roomId=?", (ROOM,)) if r[0]]

def inflight(sess):
    if not sess:
        return []
    return q("SELECT id, status FROM Message WHERE sessionId IN (%s) AND role='assistant' AND status NOT IN ('done','failed','cancelled') ORDER BY createdAt DESC LIMIT 5" % ",".join("?" * len(sess)), tuple(sess))

# (1) cancel probe with 2s polling
step("cancel-2s-poll")
result = {}
def do_tick(tag):
    st, tick = req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})
    result[tag] = (st, tick)
th = threading.Thread(target=do_tick, args=("cancel_probe",), daemon=True)
th.start()
seen_statuses = set()
found = []
for _ in range(60):
    time.sleep(2)
    rows = inflight(part_sessions())
    for _id, st in rows:
        seen_statuses.add(st)
    if rows and not found:
        found = rows
        break
    if not th.is_alive():
        break
print("in-flight statuses seen:", sorted(seen_statuses), "rows:", [(r[0][:8], r[1]) for r in found], flush=True)
n200 = 0
for mid, _s in found:
    st, _b = req("POST", f"/selena/api/chat/{mid}/cancel", "br-alpha", {})
    if st == 200:
        n200 += 1
    print("cancel post:", mid[:8], st, flush=True)
th.join(timeout=300)
tk = result.get("cancel_probe", (None, {}))[1]
tk = tk.get("tick", {}) if isinstance(tk, dict) else {}
print("tick alive after join:", th.is_alive(), "http:", result.get("cancel_probe", (None, None))[0],
      "ok:", tk.get("ok"), "bot:", tk.get("botName"), "status:", tk.get("status"), "cancel posts 200:", n200, flush=True)
if not found:
    # Fallback: direct-chat cancel proves the same engine.cancelTurn path.
    st, ack = req("POST", "/selena/api/chat", "br-alpha", {"message": "Cancel fallback probe turn."})
    mid = ack.get("messageId") if isinstance(ack, dict) else None
    print("fallback chat ack:", st, "mid:", (mid or "")[:8], flush=True)
    if mid:
        time.sleep(5)
        st, _b = req("POST", f"/selena/api/chat/{mid}/cancel", "br-alpha", {})
        print("fallback cancel post:", st, flush=True)
        for _ in range(24):
            rows = q("SELECT status FROM Message WHERE id=?", (mid,))
            if rows and rows[0][0] in ("cancelled", "done", "failed"):
                print("fallback settle:", rows[0][0], flush=True)
                break
            time.sleep(5)
        else:
            print("fallback settle: TIMEOUT", flush=True)

# (2) concurrent-tick rotation probe
step("concurrent-rotation")
bot_count = q("SELECT COUNT(*) FROM RoomMessage WHERE roomId=? AND role='bot'", (ROOM,))[0][0]
print("bot count before:", bot_count, flush=True)
next_bot = q("SELECT p.botId, b.name, p.chatSessionId FROM RoomParticipant p JOIN Bot b ON b.id=p.botId WHERE p.roomId=? ORDER BY p.\"order\" ASC", (ROOM,))
slot = next_bot[bot_count % len(next_bot)] if next_bot else None
print("slot bot:", slot[1] if slot else None, "session before:", (slot[2] or "")[:8] if slot else None, flush=True)
sl0 = 0
try:
    with open(STUBLOG, "rb") as fh:
        sl0 = fh.read().count(b"\n")
except FileNotFoundError:
    pass
resA, resB = {}, {}
thA = threading.Thread(target=lambda: resA.update(tick=req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})), daemon=True)
thA.start()
time.sleep(20)
thB = threading.Thread(target=lambda: resB.update(tick=req("POST", f"/selena/api/rooms/{ROOM}/tick", "br-alpha", {})), daemon=True)
thB.start()
thA.join(timeout=300)
thB.join(timeout=300)
for tag, res in (("A", resA), ("B", resB)):
    t = res.get("tick", (None, {}))[1]
    t = t.get("tick", {}) if isinstance(t, dict) else {}
    print(f"tick {tag}: http={res.get('tick', (None, None))[0]} ok={t.get('ok')} bot={t.get('botName')} round={t.get('round')} status={t.get('status')}", flush=True)
if slot:
    after = q("SELECT chatSessionId FROM RoomParticipant WHERE roomId=? AND botId=?", (ROOM, slot[0]))
    new_sid = after[0][0] if after and after[0] else None
    print("slot session after:", (new_sid or "")[:8], "rotated:", (slot[2] != new_sid), flush=True)
    token = "REDACTED_EXAMPLE" + slot[0][-8:]
    try:
        with open(STUBLOG, "rb") as fh:
            lines = fh.read().split(b"\n")
        print("fresh-session persona token in new stub lines:", any(token.encode() in (l or b"") for l in lines[sl0:]), flush=True)
    except FileNotFoundError:
        print("fresh-session persona token: STUBLOG-MISSING", flush=True)
st, detail = req("GET", f"/selena/api/rooms/{ROOM}", "br-alpha")
msgs = detail.get("messages", []) if isinstance(detail, dict) else []
print("final room: total:", len(msgs), "bot order:", [m.get("botName") for m in msgs if m["role"] == "bot"], flush=True)
print("\n===== ALL STEPS DONE =====", flush=True)
