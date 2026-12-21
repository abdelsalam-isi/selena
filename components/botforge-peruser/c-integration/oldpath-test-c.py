#!/usr/bin/env python3
"""TEST-ONLY old-path regression driver (prod-mode candidate, cookie auth).
Metadata only: statuses and counts. Test users cf-prod-a / cf-prod-b.
"""
import json
import sys
import urllib.error
import urllib.request

BASE = sys.argv[1]
UA, UB = "cf-prod-a", "cf-prod-b"


def req(method, path, user, body=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json"}
    if user:
        h["Cookie"] = f"hermes_session_at={user}"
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


def bots(user):
    st, b = req("GET", "/selena/api/bots", user)
    return st, (b.get("bots", []) if isinstance(b, dict) else b)


print("== old bots list A (before forge create) ==", bots(UA), flush=True)
st, b = req("POST", "/selena/api/botforge", UA, {"displayName": "ProdForge", "persona": "prod persona"})
print("forge create via cookie session:", st, "agentId-prefix:",
      (b.get("agent", {}).get("agentId", "")[:8] if isinstance(b, dict) else b), flush=True)
FID = b["agent"]["agentId"] if st == 200 else ""
st, bl = bots(UA)
print("old bots list A after forge create:", st, "count:", len(bl) if isinstance(bl, list) else bl,
      "(mirrored forge row should be visible via unchanged old path)", flush=True)
ids = []
for name in ("OldOne", "OldTwo"):
    st, b = req("POST", "/selena/api/bots", UA, {"name": name, "persona": f"persona {name}"})
    print(f"old bot create {name}:", st, flush=True)
    if st == 200 and isinstance(b, dict):
        bot = b.get("bot") or b
        ids.append(bot.get("id"))
print("old bot ids collected:", len(ids), flush=True)
st, bl = bots(UA)
print("old bots list A now:", st, "count:", len(bl) if isinstance(bl, list) else bl, flush=True)
st, bl = bots(UB)
print("old bots list B (must be 0):", st, "count:", len(bl) if isinstance(bl, list) else bl, flush=True)
room = None
if len(ids) >= 2:
    st, b = req("POST", "/selena/api/rooms", UA, {"title": "RegRoom", "botIds": ids})
    print("room create:", st, flush=True)
    if st == 200 and isinstance(b, dict):
        room = (b.get("room") or b).get("id")
    print("room id present:", bool(room), flush=True)
    if room:
        print("room GET owner:", req("GET", f"/selena/api/rooms/{room}", UA)[0], flush=True)
        print("room GET cross-user (expect 404):", req("GET", f"/selena/api/rooms/{room}", UB)[0], flush=True)
        print("room tick (stub dashboard has no engine; expect 500 = UNPROVEN, not a regression):",
              req("POST", f"/selena/api/rooms/{room}/tick", UA, {})[0], flush=True)
        print("room DELETE:", req("DELETE", f"/selena/api/rooms/{room}", UA)[0], flush=True)
        print("room GET after DELETE (expect 404):", req("GET", f"/selena/api/rooms/{room}", UA)[0], flush=True)
for bid in ids:
    print("old bot DELETE:", req("DELETE", f"/selena/api/bots/{bid}", UA)[0], flush=True)
st, bl = bots(UA)
print("old bots list A at end (mirrored forge row only):", st, "count:", len(bl) if isinstance(bl, list) else bl, flush=True)
if FID:
    print("forge DELETE (cleanup):", req("DELETE", f"/selena/api/botforge/{FID}", UA)[0], flush=True)
print("DONE")
