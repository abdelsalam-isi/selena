#!/bin/bash
# TEST-ONLY relaunch for bots-room candidate after a successful build.
# Starts stub :18984, dashboard :18644 (gated), Selena :3227, re-logins
# both test users, resets the old room to active (harness-only DB tweak),
# and launches br-test3.py detached.
EV=/opt/selena-botsroom-evidence
set -x
nohup python3 /opt/selena-botsroom-scripts/sfd-stub.py 18984 "$EV/stub-requests.jsonl" > "$EV/log-stub.txt" 2>&1 &
cd /opt/hermes-fixdeploy-test
nohup sudo -u selena env HERMES_HOME=/opt/selena-botsroom-home PYTHONDONTWRITEBYTECODE=1 HERMES_DASHBOARD_BASIC_AUTH_SECRET="REDACTED_EXAMPLE" HERMES_DASHBOARD_PUBLIC_URL="https://botsroom-test.invalid" .venv/bin/python hermes -p default dashboard --host 127.0.0.1 --port 18644 --no-open > "$EV/log-dashboard4.txt" 2>&1 &
cd /opt/selena-botsroom
nohup env PORT=3227 HOSTNAME=127.0.0.1 node server.js > "$EV/log-selena2.txt" 2>&1 &
for i in $(seq 1 24); do
  ss -ltn | grep -q ":18984" && ss -ltn | grep -q ":18644" && ss -ltn | grep -q ":3227" && break
  sleep 5
done
ss -ltn | grep -E ":(18984|18644|3227)"
python3 - <<'PYEOF'
import urllib.request, json, http.cookiejar, os
H = "http://127.0.0.1:18644"
for user in ["br-alpha", "br-beta"]:
    pw = open(f"/opt/selena-botsroom-scripts/pw-{user}.txt").read().strip()
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    req = urllib.request.Request(H+"/auth/password-login", data=json.dumps({"provider":"selena_users","username":user,"password":pw}).encode(), headers={"Content-Type":"application/json"}, method="POST")
    op.open(req, timeout=20)
    r = op.open(urllib.request.Request(H+"/api/auth/me", method="GET"), timeout=20)
    print(user, "me:", r.status, flush=True)
    ck = "; ".join(f"{c.name}={c.value}" for c in cj)
    open(f"/opt/selena-botsroom-scripts/cookie-{user}.txt","w").write(ck)
    os.chmod(f"/opt/selena-botsroom-scripts/cookie-{user}.txt", 0o600)
PYEOF
sqlite3 /opt/selena-botsroom/db-botsroom.db "UPDATE Room SET status='active' WHERE id='93dfd2ea-a08c-4377-8d02-586275d93336'; SELECT id, status FROM Room WHERE id='93dfd2ea-a08c-4377-8d02-586275d93336';"
setsid python3 /opt/selena-botsroom-scripts/br-test3.py > "$EV/br-test3.log" 2>&1 < /dev/null &
echo "TEST3-LAUNCHED"
