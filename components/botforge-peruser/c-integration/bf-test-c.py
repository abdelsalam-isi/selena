#!/usr/bin/env python3
"""TEST-ONLY driver for worker-C integration (real helper, candidate only).
Metadata only: statuses, counts, id prefixes, booleans. Never prints
message content, personas (beyond a contains-check boolean), or secrets.
Usage: bf-test-c.py <base-url> <mode> <db-path> <users-root>
  mode = sandbox -> identity via x-selena-user header
  mode = cookie  -> identity via Cookie header (stub dashboard)
Test users: cf-alpha / cf-beta (sandbox) or cf-prod-a / cf-prod-b (cookie).
Real-helper expectations (differ from worker B's stub run):
  - ask returns a READ-ONLY tool result (cron list), readOnly=true,
    modelTurn=false -- never a model reply naming the bot.
  - share template soul_md carries the persona (soul_md mapping).
  - concurrency: real asks are fast, so 3 parallel asks may all pass;
    the per-process cap code is unchanged from B (proven with stub)
    and the result here is recorded, not asserted.
"""
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import urllib.error
import urllib.request

BASE = sys.argv[1]
MODE = sys.argv[2] if len(sys.argv) > 2 else "sandbox"
DB = sys.argv[3] if len(sys.argv) > 3 else "/opt/botforge-c-web/candidate.db"
USERS = sys.argv[4] if len(sys.argv) > 4 else "/opt/botforge-c-work/users-root"
UA = "cf-alpha" if MODE == "sandbox" else "cf-prod-a"
UB = "cf-beta" if MODE == "sandbox" else "cf-prod-b"


def headers(user):
    if MODE == "sandbox":
        return {"x-selena-user": user} if user else {}
    return {"Cookie": f"hermes_session_at={user}"} if user else {}


def req(method, path, user, body=None, timeout=300):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json"}
    h.update(headers(user))
    r = urllib.request.Request(BASE + path, data=data, headers=h, method=method)
    try:
        resp = urllib.request.urlopen(r, timeout=timeout)
        raw = resp.read().decode()
        try:
            return resp.status, json.loads(raw)
        except Exception:
            return resp.status, raw[:300]
    except urllib.error.HTTPError as e:
        raw = e.read().decode()[:400]
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw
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
    "user_id": UB, "HERMES_HOME": "/home/selena/.hermes",
    "profile_path": "/home/selena/.hermes/profiles/x"})
print("A create:", st, "agentId-prefix:", (b.get("agent", {}).get("agentId", "")[:8] if isinstance(b, dict) else b), flush=True)
assert st == 200, b
AID = b["agent"]["agentId"]
print("selenaBotId present:", bool(b["agent"].get("selenaBotId")), "forgeProfileId==agentId:", b["agent"].get("forgeProfileId") == AID, flush=True)
print("registry rows for A:", q("SELECT COUNT(*) FROM BotForgeAgent WHERE ownerUserId=?", (UA,)), flush=True)
print("registry owner of agent:", q("SELECT ownerUserId FROM BotForgeAgent WHERE agentId=?", (AID,)), flush=True)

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
    print(f"B {m} A-agent:", st, "body-identical-to-missing-404:", (resp == missing_body), flush=True)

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

step("4-A ask (READ-ONLY tool result) + share + update (own agent)")
st, r = req("POST", f"/selena/api/botforge/{AID}/ask", UA, {"text": "hello"})
print("A ask:", st, "readOnly:", (r.get("readOnly") if isinstance(r, dict) else r),
      "modelTurn:", (r.get("modelTurn") if isinstance(r, dict) else r),
      "tool:", (r.get("tool") if isinstance(r, dict) else r),
      "reply-is-cron-list:", ("No scheduled jobs" in str(r.get("reply", ""))) if isinstance(r, dict) else r, flush=True)
st, r = req("POST", f"/selena/api/botforge/{AID}/share", UA, {})
print("A share:", st, "template-display-name:", (r.get("template", {}) or {}).get("display_name") if isinstance(r, dict) else r,
      "template-soul-has-persona:", ("test persona alpha" in str((r.get("template", {}) or {}).get("soul_md", ""))) if isinstance(r, dict) else r, flush=True)
st, r = req("PATCH", f"/selena/api/botforge/{AID}", UA, {"displayName": "نور-محدث", "persona": "test persona alpha v2"})
print("A update:", st, "new-name:", (r.get("agent", {}) or {}).get("displayName") if isinstance(r, dict) else r, flush=True)

step("5-cron floor")
st, r = req("POST", "/selena/api/botforge", UA, {"displayName": "fast", "persona": "x", "routines": [{"intervalMinutes": 10}]})
print("fast routine without explicit flag:", st, flush=True)
st, r = req("POST", "/selena/api/botforge", UA, {"displayName": "fastok", "persona": "x", "routines": [{"intervalMinutes": 10}], "explicitFastSchedule": True})
print("fast routine with explicit flag:", st, "(note: helper Phase 1 creates no cron routine; API gate only)", flush=True)
if st == 200:
    print("cleanup fastok via DELETE:", req("DELETE", f"/selena/api/botforge/{r['agent']['agentId']}", UA)[0], flush=True)

step("6-concurrency (fresh user; real asks are fast -- result recorded, not asserted)")
st, bc = req("POST", "/selena/api/botforge", "cf-conc", {"displayName": "conc", "persona": "x"})
print("conc create:", st, flush=True)
CID = bc["agent"]["agentId"] if st == 200 else ""
results = []


def do_ask():
    results.append(req("POST", f"/selena/api/botforge/{CID}/ask", "cf-conc", {"text": "parallel"})[0])


threads = [threading.Thread(target=do_ask) for _ in range(3)]
[t.start() for t in threads]
[t.join() for t in threads]
print("3 parallel asks statuses (cap code unchanged from B; stub run proved [200,200,429]):", sorted(results), flush=True)
print("conc delete:", req("DELETE", f"/selena/api/botforge/{CID}", "cf-conc")[0], flush=True)

step("7-rate limit (fresh user, mutating ops only)")
codes = []
for i in range(11):
    st, r = req("POST", "/selena/api/botforge", "cf-rate", {"displayName": f"r{i}", "persona": "x"})
    codes.append(st)
print("11 creates by fresh user:", codes, flush=True)

step("8-storage quota (sparse 600M file in a fresh user's root)")
opaque = hashlib.sha256("cf-quota".encode()).hexdigest()
root = os.path.join(USERS, "users", opaque)
os.makedirs(os.path.join(root, "home"), exist_ok=True)
subprocess.run(["truncate", "-s", "600M", os.path.join(root, "big.bin")], check=True)
print("quota user root size>512MB planted:", os.path.getsize(os.path.join(root, "big.bin")) > 512 * 1024 * 1024, flush=True)
st, r = req("POST", "/selena/api/botforge", "cf-quota", {"displayName": "q", "persona": "x"})
print("create over quota:", st, flush=True)
os.remove(os.path.join(root, "big.bin"))

step("8b-filesystem proof (BEFORE root drop): real forge profiles, per-user only")
import stat as _stat


def _mode(p):
    return oct(_stat.S_IMODE(os.lstat(p).st_mode))


def _find_symlinks(base):
    out = []
    for dp, dns, fns in os.walk(base):
        for n in dns + fns:
            p = os.path.join(dp, n)
            if os.path.islink(p):
                out.append(p)
    return out


aop = hashlib.sha256(UA.encode()).hexdigest()
bop = hashlib.sha256(UB.encode()).hexdigest()
aroot = os.path.join(USERS, "users", aop)
broot = os.path.join(USERS, "users", bop)
apro = os.path.join(aroot, "profiles", AID)
bpro = os.path.join(broot, "profiles", BID)
print("A profile dir is a REAL forge profile (has config.yaml + memories, not stub profile.json):",
      os.path.isfile(os.path.join(apro, "config.yaml")) and os.path.isdir(os.path.join(apro, "memories"))
      and not os.path.isfile(os.path.join(apro, "profile.json")), flush=True)
print("A profile.yaml display name is updated name:",
      "نور-محدث" in open(os.path.join(apro, "profile.yaml"), encoding="utf-8", errors="replace").read(), flush=True)
print("A profile SOUL.md carries updated persona:",
      "test persona alpha v2" in open(os.path.join(apro, "SOUL.md"), encoding="utf-8", errors="replace").read(), flush=True)
print("A owner manifest owner == sha256(A uid):",
      json.load(open(os.path.join(apro, ".botforge-owner.json"))).get("owner_user_id") == aop, flush=True)
_env_lines = [ln for ln in open(os.path.join(aroot, ".env")).read().splitlines() if ln.strip() and not ln.strip().startswith("#")]
print("A root mode 0700:", _mode(aroot) == "0o700",
      "| A .env mode 0600:", _mode(os.path.join(aroot, ".env")) == "0o600",
      "| A .env non-comment lines (expect 0):", len(_env_lines), flush=True)
print("A root symlinks:", _find_symlinks(aroot), "| B root symlinks:", _find_symlinks(broot), flush=True)
print("B profile dir exists, A profile NOT under B root:",
      os.path.isdir(bpro) and not os.path.exists(os.path.join(broot, "profiles", AID)), flush=True)
print("B profile SOUL carries B persona only:",
      "test persona beta" in open(os.path.join(bpro, "SOUL.md"), encoding="utf-8", errors="replace").read(), flush=True)

step("8c-direct helper negative probes (bypass the web API entirely)")
HELPER = "/opt/botforge-c-work/helper/scripts/botforge-user.py"


def hcall(payload, env_extra=None, env_drop=()):
    env = {"BOTFORGE_USERS_BASE": USERS, "PATH": "/usr/local/bin:/usr/bin:/bin"}
    if env_extra:
        env.update(env_extra)
    for k in env_drop:
        env.pop(k, None)
    p = subprocess.run(["python3", HELPER], input=json.dumps(payload).encode(),
                       capture_output=True, env=env, timeout=180)
    try:
        return p.returncode, json.loads(p.stdout.decode())
    except Exception:
        return p.returncode, p.stdout.decode()[:200]


rc, out = hcall({"op": "check", "user_root": broot, "bot_id": AID})
print("helper B-root + A bot_id ->", rc, out.get("error"), "(expect non-zero / not found)", flush=True)
rc, out = hcall({"op": "list", "user_root": aroot}, env_drop=("BOTFORGE_USERS_BASE",))
print("helper unset users base ->", rc, out.get("error"), "(expect fail-closed, no fallback)", flush=True)
rc, out = hcall({"op": "list", "user_root": "/home/selena/.hermes"})
print("helper global root as user_root ->", rc, out.get("error"), "(expect refused)", flush=True)
rc, out = hcall({"op": "list", "user_root": aroot},
                env_extra={"HERMES_HOME": "/home/selena/.hermes", "HOME": "/home/selena"})
print("helper with caller HERMES_HOME=global still lists ONLY A bots ->", rc,
      [b["bot_id"][:8] for b in (out.get("data", {}) or {}).get("bots", [])] if isinstance(out, dict) else out, flush=True)

step("9-dropped root (rm A root, then ask -> 503, never global fallback)")
aopaque = hashlib.sha256(UA.encode()).hexdigest()
aroot = os.path.join(USERS, "users", aopaque)
print("A root exists before drop:", os.path.isdir(aroot), flush=True)
shutil.rmtree(aroot)
st, r = req("POST", f"/selena/api/botforge/{AID}/ask", UA, {"text": "after drop"})
print("ask after root drop:", st, flush=True)
st, r = req("GET", f"/selena/api/botforge/{AID}", UA)
print("GET after root drop (registry read, still owner-visible):", st, flush=True)

step("10-symlink escape (plant symlinked root for fresh user, create -> 503)")
eopaque = hashlib.sha256("cf-evil".encode()).hexdigest()
eroot = os.path.join(USERS, "users", eopaque)
os.makedirs("/tmp/bf-evil-target", exist_ok=True)
if os.path.islink(eroot) or os.path.exists(eroot):
    os.unlink(eroot)
os.symlink("/tmp/bf-evil-target", eroot)
st, r = req("POST", "/selena/api/botforge", "cf-evil", {"displayName": "e", "persona": "x"})
print("create with symlinked root:", st, flush=True)
os.unlink(eroot)

step("11-cleanup own agents (DB + roots checked afterwards)")
print("B delete:", req("DELETE", f"/selena/api/botforge/{BID}", UB)[0], flush=True)
print("registry rows total now:", q("SELECT COUNT(*) FROM BotForgeAgent"), flush=True)
print("A agent row still present (root dropped, delete needs root -> expect 503):",
      req("DELETE", f"/selena/api/botforge/{AID}", UA)[0], flush=True)
print("DONE")
