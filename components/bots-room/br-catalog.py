#!/usr/bin/env python3
"""TEST-ONLY: query Selena catalog/capabilities for bot-forge entries.
Prints statuses, lengths, and matched entry id/name/enabled fields only."""
import urllib.request, urllib.error, json

ck = open("/opt/selena-botsroom-scripts/cookie-br-alpha.txt").read().strip()

def call(path):
    r = urllib.request.Request("http://127.0.0.1:3227" + path,
                               headers={"Cookie": ck}, method="GET")
    try:
        resp = urllib.request.urlopen(r, timeout=30)
        return resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:500]

def find(o, hits):
    if isinstance(o, dict):
        s = json.dumps(o)
        if "bot-forge" in s or "bot_forge" in s:
            hits.append({k: v for k, v in o.items()
                         if k in ("id", "name", "title", "enabled", "status", "kind", "group")})
        for v in o.values():
            find(v, hits)
    elif isinstance(o, list):
        for v in o:
            find(v, hits)

for p in ["/selena/api/catalog", "/selena/api/capabilities"]:
    st, body = call(p)
    print(p, st, "len:", len(body))
    try:
        d = json.loads(body)
        hits = []
        find(d, hits)
        print("  bot-forge hits:", hits[:5], "total:", len(hits))
        if isinstance(d, dict):
            print("  top-level keys:", list(d.keys())[:10])
    except Exception as e:
        print("  parse:", type(e).__name__, body[:200])
