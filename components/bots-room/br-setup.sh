#!/usr/bin/env bash
# TEST-ONLY setup for bots-room MVP. Run as root on the host.
# Ports: Selena :3227, Hermes dashboard :18644, stub :18984 (all free at setup).
# Never touches production. Passwords generated on host, 0600, never printed.
set -euo pipefail
HOME_DIR=/opt/selena-botsroom-home
SCRIPTS=/opt/selena-botsroom-scripts
EV=/opt/selena-botsroom-evidence
STAGING=/opt/selena-botsroom
mkdir -p "$SCRIPTS" "$EV" "$HOME_DIR" "$STAGING/user-files-botsroom"
chmod 700 "$SCRIPTS"
echo "== ports =="
ss -ltn | grep -E ":(3227|18644|18984)\b" && { echo "PORT-CONFLICT"; exit 1; } || echo "PORTS-FREE"
free -m | head -2
df -h / | tail -1
echo "== test home skeleton =="
ln -sfn /opt/hermes-home-p0b/tools "$HOME_DIR/tools"
ln -sfn /opt/hermes-home-p0b/skills "$HOME_DIR/skills"
ln -sfn /opt/hermes-home-p0b/mcp-installs "$HOME_DIR/mcp-installs"
mkdir -p "$HOME_DIR/cache" "$HOME_DIR/plugins"
cp /opt/hermes-home-p0b/cache/mcp_schema_cache.json "$HOME_DIR/cache/" 2>/dev/null || true
for d in /opt/hermes-home-p0b/plugins/*/; do
  name=$(basename "$d")
  [ "$name" = "holographic" ] && continue
  ln -sfn "$d" "$HOME_DIR/plugins/$name"
done
if [ -d /opt/hermes-home-p0a/plugins/holographic ]; then
  cp -r /opt/hermes-home-p0a/plugins/holographic "$HOME_DIR/plugins/holographic"
fi
for f in SOUL.md profile.yaml live_profiles.json mcp-catalog.json; do
  cp /opt/hermes-home-p0b/$f "$HOME_DIR/$f" 2>/dev/null || true
done
echo "== sanitized config =="
python3 - "$HOME_DIR" <<'PYEOF'
import sys, yaml
home = sys.argv[1]
BAD = ("token", "secret", "password", "credential", "private_key", "api_key", "apikey", "bearer", "key_env")
def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items() if not any(b in k.lower() for b in BAD)}
    if isinstance(o, list):
        return [clean(v) for v in o]
    return o
c = yaml.safe_load(open("/opt/hermes-home-p0b/config.yaml"))
c = clean(c)
c["providers"] = {
    "intstub": {"api_mode": "openai_chat", "base_url": "http://127.0.0.1:18984/v1",
                "models": {"int-stub": {"context_length": 128000}}, "name": "intstub"},
    "localtest": {"api_mode": "openai_chat", "base_url": "http://127.0.0.1:8950/v1",
                  "models": {"qwen2.5-3b-instruct": {"context_length": 8192}}, "name": "localtest"},
}
m = c.get("model") or {}
if not isinstance(m, dict): m = {}
m.update({"api_mode": "chat_completions", "base_url": "http://127.0.0.1:18984/v1",
          "default": "int-stub", "provider": "intstub"})
c["model"] = m
if isinstance(c.get("moa"), dict): c["moa"]["enabled"] = False
c["dashboard"] = {"turn_isolation": True}
with open(f"{home}/config.yaml", "w") as fh:
    yaml.safe_dump(c, fh, allow_unicode=True, sort_keys=False)
print("CONFIG-WRITTEN providers=", list(c["providers"].keys()), "model=", c["model"].get("default"), c["model"].get("provider"))
PYEOF
grep -n -i "api_key\|token\|secret\|password" "$HOME_DIR/config.yaml" | head -20 || echo "CONFIG-SCAN-CLEAN"
chown -R selena:selena "$HOME_DIR"
echo "== test users (br-alpha, br-beta) =="
python3 - <<'PYEOF'
import os, sys, secrets
sys.path.insert(0, "/opt/hermes-fixdeploy-test")
os.environ["HERMES_HOME"] = "/opt/selena-botsroom-home"
from plugins.dashboard_auth.selena_users import create_account, list_accounts
for user, role in [("br-alpha", "user"), ("br-beta", "user")]:
    pw = secrets.token_urlsafe(24)
    with open(f"/opt/selena-botsroom-scripts/pw-{user}.txt", "w") as f:
        f.write(pw)
    os.chmod(f"/opt/selena-botsroom-scripts/pw-{user}.txt", 0o600)
    ok, err = create_account(username=user, email=f"{user}@example.invalid", password=pw, role=role)
    print(user, role, ok, err)
print("accounts:", [(a["username"], a["role"], a["status"]) for a in list_accounts() if a["username"].startswith("br-")])
PYEOF
chown -R selena:selena "$HOME_DIR"
echo "== selena test env =="
LIVE_SECRET=$(openssl rand -hex 32)
cat > "$STAGING/.env" <<EOF
DATABASE_URL=file:/opt/selena-botsroom/db-botsroom.db
SELENA_BACKEND=prod
SELENA_API_BASE=http://127.0.0.1:18644
SELENA_USER_FILES_ROOT=$STAGING/user-files-botsroom
SELENA_FILES_ROOT=$STAGING/user-files-botsroom
VIDEO_FORGE_BASE_URL=http://127.0.0.1:3104
SELENA_LIVE_TOKEN_SECRET=$LIVE_SECRET
EOF
chmod 600 "$STAGING/.env"
echo "SETUP-DONE"
