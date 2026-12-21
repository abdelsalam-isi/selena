#!/usr/bin/env python3
"""TEST-ONLY driver for botforge web layer (worker B).
Metadata only: status codes, counts, id prefixes, booleans.
Never prints message content, personas, or secrets.
Usage: bf-test.py <base-url> <mode>
  mode = sandbox  -> identity via x-selena-user header
  mode = cookie   -> identity via Cookie header (stub/prod dashboard)
Test users: bf-alpha / bf-beta (sandbox) or bf-prod-a / bf-prod-b (cookie).
"""
import json, os, sqlite3, sys, threading, urllib.request, urllib.error

BASE = sys.argv[1]
MODE = sys.argv[2] if len(sys.argv) > 2 else "sandbox"
DB = "/opt/botforge-b-web/candidate.db"
USERS = "/opt/botforge-b-work"  # BOTFORGE_USERS_ROOT; root = <USERS>/users/<sha256(uid)>
UA = "bf-alpha" if MODE == "sandbox" else "bf-prod-a"
UB = "bf-beta" if MODE == "sandbox" else "bf-prod-b"

def headers(user):
    if MODE == "sandbox":
        return {"x-selena-user": user} if user else {}
    return {"Cookie": f"hermes_session_at={user}"} if user else {}

def req(method, path, user, body=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json"}
    h.update(headers(user))
    r = urllib.request.Request(BASE + path, data=data, headers=h, method=method)
    try:
        resp = urllib.request.urlopen(r, timeout=timeout)
        raw = resp.read().decode()
        try: return resp.status, json.loads(raw)
        except Exception: return resp.status, raw[:300]
    except urllib.error.HTTPError as e:
        raw = e.read().decode()[:400]
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw
    except Exception as e:
        return 0, f"{type(e).__name__}:{str(e)[:150]}"

def q(sql, params=()):
    c = sqlite3.connect(DB)
    rows = c.execute(sql, params).fetchall()
    c.close()
    return rows

def step(n):
    print(f"\n===== {n} =====", flush=True)

step("0-anon")
print("anon botforge list:", req("GET", "/selena/api/botforge", None)[0], flush=True)
print("anon botforge create:", req("POST", "/selena/api/botforge", None, {"displayName": "X", "persona": "y"})[0], flush=True)

step("1-A create forge agent (shared display name, hostile client fields)")
st, b = req("POST", "/selena/api/botforge", UA, {
    "displayName": "نور", "persona": "test persona alpha",
    "user_id": UB, "HERMES_HOME": "/home/selena/.hermes", "profile_path": "/home/selena/.hermes/profiles/x"})
print("A create:", st, "agentId-prefix:", (b.get("agent", {}).get("agentId", "")[:8] if isinstance(b, dict) else b), flush=True)
assert st == 200, b
AID = b["agent"]["agentId"]
print("selenaBotId present:", bool(b["agent"].get("selenaBotId")), "forgeProfileId==agentId:", b["agent"].get("forgeProfileId") == AID, flush=True)
print("registry rows for A:", q("SELECT COUNT(*) FROM BotForgeAgent WHERE ownerUserId=?", (UA,)), flush=True)
print("registry owner of agent:", q("SELECT ownerUserId FROM BotForgeAgent WHERE agentId=?", (AID,)), flush=True)
print("old bots list A count:", len(req("GET", "/selena/api/bots", UA)[1].get("bots", [])) if MODE != "sandbox" else "(sandbox old-path returns 401 by prod-fail-closed; checked in cookie mode)", flush=True)

step("2-B isolation")
st, bl = req("GET", "/selena/api/botforge", UB)
print("B list:", st, "count:", len(bl.get("agents", [])) if isinstance(bl, dict) else bl, flush=True)
missing_body = req("GET", "/selena/api/botforge/00000000-0000-0000-0000-000000000000", UB)[1]
for m, p, body in [("GET", f"/selena/api/botforge/{AID}", None),
                   ("PATCH", f"/selena/api/botforge/{AID}", {"displayName": "hijack"}),
                   ("DELETE", f"/selena/api/botforge/{AID}", None),
                   ("POST", f"/selena/api/botforge/{AID}/ask", {"text": "hi"}),
                   ("POST", f"/selena/api/botforge/{AID}/share", {})]:
    st, resp = req(m, p, UB, body)
    same = (resp == missing_body)
    print(f"B {m} A-agent:", st, "body-identical-to-missing-404:", same, flush=True)

step("3-name collision: B creates same display name")
st, b2 = req("POST", "/selena/api/botforge", UB, {"displayName": "نور", "persona": "test persona beta"})
print("B create same name:", st, "agentId-prefix:", (b2.get("agent", {}).get("agentId", "")[:8] if isinstance(b2, dict) else b2), flush=True)
assert st == 200, b2
BID = b2["agent"]["agentId"]
print("ids differ:", AID != BID, flush=True)
st, bl = req("GET", "/selena/api/botforge", UB)
print("B list count now:", len(bl.get("agents", [])) if isinstance(bl, dict) else bl, flush=True)
st, al = req("GET", "/selena/api/botforge", UA)
print("A list count:", len(al.get("agents", [])) if isinstance(al, dict) else al, flush=True)

step("4-A ask + share + update (own agent)")
st, r = req("POST", f"/selena/api/botforge/{AID}/ask", UA, {"text": "hello"})
print("A ask:", st, "reply-has-display-name:", ("نور" in str(r.get("reply", ""))) if isinstance(r, dict) else r, flush=True)
st, r = req("POST", f"/selena/api/botforge/{AID}/share", UA, {})
print("A share:", st, "template-display-name:", (r.get("template", {}) or {}).get("display_name") if isinstance(r, dict) else r, flush=True)
st, r = req("PATCH", f"/selena/api/botforge/{AID}", UA, {"displayName": "نور-محدث", "persona": "test persona alpha v2"})
print("A update:", st, "new-name:", (r.get("agent", {}) or {}).get("displayName") if isinstance(r, dict) else r, flush=True)

step("5-cron floor")
st, r = req("POST", "/selena/api/botforge", UA, {"displayName": "fast", "persona": "x", "routines": [{"intervalMinutes": 10}]})
print("fast routine without explicit flag:", st, flush=True)
st, r = req("POST", "/selena/api/botforge", UA, {"displayName": "fastok", "persona": "x", "routines": [{"intervalMinutes": 10}], "explicitFastSchedule": True})
print("fast routine with explicit flag:", st, flush=True)
if st == 200:
    print("cleanup fastok via DELETE:", req("DELETE", f"/selena/api/botforge/{r['agent']['agentId']}", UA)[0], flush=True)

step("6-concurrency (fresh user; stub ask sleeps 2s; cap=2)")
st, bc = req("POST", "/selena/api/botforge", "bf-conc", {"displayName": "conc", "persona": "x"})
print("conc create:", st, flush=True)
CID = bc["agent"]["agentId"] if st == 200 else ""
results = []
def do_ask():
    results.append(req("POST", f"/selena/api/botforge/{CID}/ask", "bf-conc", {"text": "parallel"})[0])
threads = [threading.Thread(target=do_ask) for _ in range(3)]
[t.start() for t in threads]; [t.join() for t in threads]
print("3 parallel asks statuses (expect two 200 + one 429, any order):", sorted(results), flush=True)
print("conc delete:", req("DELETE", f"/selena/api/botforge/{CID}", "bf-conc")[0], flush=True)

step("7-rate limit (fresh user, mutating ops only)")
codes = []
for i in range(11):
    st, r = req("POST", "/selena/api/botforge", "bf-rate", {"displayName": f"r{i}", "persona": "x"})
    codes.append(st)
print("11 creates by fresh user:", codes, flush=True)

step("8-storage quota (sparse 600M file in a fresh user's root)")
import hashlib, subprocess
opaque = hashlib.sha256("bf-quota".encode()).hexdigest()
root = os.path.join(USERS, "users", opaque)
os.makedirs(os.path.join(root, "home"), exist_ok=True)
subprocess.run(["truncate", "-s", "600M", os.path.join(root, "big.bin")], check=True)
print("quota user root size>512MB planted:", os.path.getsize(os.path.join(root, "big.bin")) > 512*1024*1024, flush=True)
st, r = req("POST", "/selena/api/botforge", "bf-quota", {"displayName": "q", "persona": "x"})
print("create over quota:", st, flush=True)
os.remove(os.path.join(root, "big.bin"))

step("9-dropped root (rm A root, then ask -> 503, never global fallback)")
import shutil
import hashlib as hl
aopaque = hl.sha256(UA.encode()).hexdigest()
aroot = os.path.join(USERS, "users", aopaque)
print("A root exists before drop:", os.path.isdir(aroot), flush=True)
shutil.rmtree(aroot)
st, r = req("POST", f"/selena/api/botforge/{AID}/ask", UA, {"text": "after drop"})
print("ask after root drop:", st, flush=True)
st, r = req("GET", f"/selena/api/botforge/{AID}", UA)
print("GET after root drop (registry read, still owner-visible):", st, flush=True)

step("10-symlink escape (plant symlinked root for fresh user, create -> 503)")
eopaque = hl.sha256("bf-evil".encode()).hexdigest()
eroot = os.path.join(USERS, "users", eopaque)
os.makedirs("/tmp/bf-evil-target", exist_ok=True)
if os.path.islink(eroot) or os.path.exists(eroot):
    os.unlink(eroot)
os.symlink("/tmp/bf-evil-target", eroot)
st, r = req("POST", "/selena/api/botforge", "bf-evil", {"displayName": "e", "persona": "x"})
print("create with symlinked root:", st, flush=True)
os.unlink(eroot)

step("11-cleanup own agents (DB + roots checked afterwards)")
print("B delete:", req("DELETE", f"/selena/api/botforge/{BID}", UB)[0], flush=True)
print("registry rows total now:", q("SELECT COUNT(*) FROM BotForgeAgent"), flush=True)
print("A agent row still present (root dropped, delete needs root -> expect 503):",
      req("DELETE", f"/selena/api/botforge/{AID}", UA)[0], flush=True)
print("DONE")
