#!/usr/bin/env python3
"""Per-user bot-forge choke point (worker A, dashboard/Hermes layer).

CANDIDATE ONLY. This helper is the single choke point through which the
web layer (worker B) may touch bot-forge state. It NEVER talks to the
production Hermes root, NEVER restarts a production service, and NEVER
falls back to a global/default root.

Contract (do not change unilaterally; worker B calls this exact shape):
  stdin (JSON):
    {"op": "create|list|check|update|delete|ask|share|import|hide|provision",
     "bot_id": "...", ...}
    plus "user_root": "<server-side path>" -- filled in by the WEB LAYER
    from the authenticated session, NEVER from any client-supplied value.
    ("provision" is an optional extension beyond the original 9 ops; the
    other 9 ops behave identically with or without it, because create/
    import provision lazily.)
  stdout (JSON): {"ok": true, "data": ...} or {"ok": false, "error": ...}
  exit code: 0 on ok, non-zero on failure.

Isolation rules enforced here (Rank 1 of the per-user-botforge report):
  * One Hermes root per user: HERMES_HOME=<users-base>/users/<opaque-id>/.
    The opaque id is the basename of user_root, validated as
    [a-z0-9][a-z0-9_-]{7,63} (no dots, no '@', so it can never be a
    username/email string smuggled in as a path).
  * Prefix check: the resolved user_root MUST live under the resolved
    users base, which itself comes only from the server-side
    --users-base argument or the BOTFORGE_USERS_BASE environment
    variable. If the base is unset, or the root is missing/empty, or
    the prefix check fails, the helper exits non-zero and NEVER falls
    back to ~/.hermes or any global root. The helper deliberately
    IGNORES any HERMES_HOME/HOME inherited from its caller.
  * Clean env for every spawned hermes process: exactly PATH (minimal),
    HERMES_HOME=<user root>, HOME=<user root>/home, and
    BOTFORGE_OWNER_USER_ID=<opaque id, derived from the validated root
    basename -- never echoed from client input>. No other variable is
    forwarded, so a caller's credentials or HERMES_* overrides can never
    leak into another user's Bot (the leak class fixed upstream in
    bot-forge's ask_agent env forwarding).
  * No global registry: list/check/ask/etc. only ever see directories
    under the caller's own root. Missing and foreign bots are therefore
    indistinguishable by construction, and the helper returns the
    identical generic error "not found" for both (no existence oracle).
  * Bot ids must match [a-z0-9_-]+ (length 1..64); "default" is reserved
    and can never be created, deleted, updated, hidden or asked as a Bot.
  * Credentials: each user root gets its OWN .env (0600, created empty
    of keys at provisioning) and, on first per-user sign-in, its own
    auth.json. They are NEVER copied from the global root, NEVER copied
    from another user root, and NEVER symlinked to a shared store.
  * BAN -- share_login.py and any "copy the root auth" helper across
    user boundaries are BANNED. This helper contains no code path that
    copies .env/auth.json from any root to any other root, and its
    create/import paths refuse templates carrying credential fields.
    (Upstream bot-forge extras/share_login.py exists for the
    single-operator case only; using it across web users would recreate
    exactly the shared-credential leak this design exists to close.)
  * Code bots: a Bot requesting terminal/code_execution ("code": true)
    MUST use sandbox="docker"; unsandboxed shell Bots are refused.
    Docker usability is probed for real (docker info) -- a docker bot
    whose host cannot run docker is refused, never silently downgraded
    to local. Chat-only Bots (code absent/false) may use sandbox="local".
    check output surfaces the stored sandbox flag.
  * Model-driven creation stays BLOCKED: this helper is the only
    creation path; no create/update-style tool is re-enabled inside bot
    turns. Bot turns may only reach read-only tools (see "ask").
  * Cron/gateway callbacks: every process this helper spawns carries
    BOTFORGE_OWNER_USER_ID=<opaque id> in its clean env, and every
    provisioned root / created Bot carries an owner manifest
    (.botforge-owner.json / profiles/<bot>/.botforge-owner.json) with
    owner_user_id. No cron routine or gateway process is ever spawned
    under a shared identity by this helper. PHASE 1 LIMIT (explicit):
    this helper does NOT install a persistent per-Bot gateway
    (upstream forge.py step 7, `gateway install --start-now`) and does
    NOT create cron routines -- both would create long-lived actors
    outside a per-call spawn. Bot interaction in Phase 1 is
    spawn-per-call only (ask = one short-lived read-only CLI run under
    the Bot profile). A per-user gateway process is the Phase 2 gap:
    until it exists, there is no always-on per-Bot gateway and no
    scheduled Bot routine on the candidate. Cron routines, when added,
    MUST be created through this helper under the owning user's root
    with the same owner tag -- never through the shared gateway.
  * Template: provisioning copies the golden default template (a
    directory of synthetic files shipped with this candidate, containing
    NO credentials) into the user root. NEVER a symlink to the template,
    NEVER a shared .env. Symlinked profile dirs or credential files are
    refused at provisioning and on every op that touches a profile.

"ask" honesty note: a full LLM ask_agent turn needs per-user model
credentials, which the candidate deliberately does NOT provision (and
must never copy from production). So "ask" in this candidate executes a
real READ-ONLY tool under the Bot profile -- `hermes -p <bot> cron list`
with the clean env -- and returns its real output. If the caller passes
a free-text "prompt" asking for a model turn, the helper refuses with
model_turn_unavailable_in_candidate rather than fabricating an answer.
"""

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

BOT_RE = re.compile(r"^[a-z0-9_-]+$")
OWNER_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{7,63}$")
NOT_FOUND = "not found"
RESERVED = "default"
OPS = ("create", "list", "check", "update", "delete", "ask", "share",
       "import", "hide", "provision")
SECRET_LINE_RE = re.compile(
    r"(api[_-]?key|secret|password|token|-----BEGIN [A-Z ]*PRIVATE KEY)"
    r"\s*[:=]\s*\S+", re.I)
FORBIDDEN_TEMPLATE_KEYS = ("auth", "api_key", "apikey", "history",
                           "journal", "env", "credentials", "state",
                           "auth.json", ".env")
MIN_PATH = "/usr/local/bin:/usr/bin:/bin"


class Fail(Exception):
    pass


def fail(msg):
    raise Fail(msg)


def out_ok(data):
    print(json.dumps({"ok": True, "data": data}, ensure_ascii=False))
    return 0


def out_err(msg):
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False))
    return 1


def resolve_users_base(argv_base):
    """Server-side users base only. Never a client value, never defaulted
    to a production/global location: unset base == fail closed."""
    base = argv_base or os.environ.get("BOTFORGE_USERS_BASE") or ""
    if not base:
        fail("users base is not configured (BOTFORGE_USERS_BASE unset)")
    p = Path(base)
    if p.is_symlink():
        fail("users base must not be a symlink")
    try:
        return p.resolve(strict=False)
    except (OSError, RuntimeError) as exc:
        fail(f"users base unresolvable: {exc}")


def resolve_user_root(req, base):
    """Validate the server-supplied user root. Fail closed, no fallback."""
    raw = req.get("user_root") or ""
    if not raw or not isinstance(raw, str):
        fail("user_root is required (server-side; never client-supplied)")
    root = Path(raw)
    if root.is_symlink():
        fail("user_root must not be a symlink")
    try:
        resolved = root.resolve(strict=False)
    except (OSError, RuntimeError) as exc:
        fail(f"user_root unresolvable: {exc}")
    if resolved != base and base not in resolved.parents:
        fail("user_root is outside the users base")
    # Must be exactly <base>/users/<opaque-id> (one level under users/).
    try:
        rel = resolved.relative_to(base)
    except ValueError:
        fail("user_root is outside the users base")
    if len(rel.parts) != 2 or rel.parts[0] != "users":
        fail("user_root must be <users-base>/users/<opaque-user-id>")
    owner = rel.parts[1]
    if not OWNER_RE.fullmatch(owner):
        fail("user_root basename is not a valid opaque user id")
    return resolved, owner


def check_no_symlink(path, what):
    if path.is_symlink() or (path.exists() and not path.is_dir()
                             and path.is_symlink()):
        fail(f"{what} must not be a symlink")
    if path.is_symlink():
        fail(f"{what} must not be a symlink")


def clean_env(root, owner):
    """The ONLY environment any spawned hermes process ever sees."""
    return {
        "PATH": MIN_PATH,
        "HERMES_HOME": str(root),
        "HOME": str(root / "home"),
        "BOTFORGE_OWNER_USER_ID": owner,
    }


def hermes_bin():
    # Server-side configuration only (default: "hermes" on minimal PATH).
    return os.environ.get("BOTFORGE_HERMES_BIN") or "hermes"


def run_hermes(root, owner, args, timeout=180):
    """Spawn hermes CLI under the user's root with the clean env."""
    try:
        p = subprocess.run(
            [hermes_bin(), *args], capture_output=True, text=True,
            stdin=subprocess.DEVNULL, timeout=timeout,
            env=clean_env(root, owner))
    except FileNotFoundError:
        return None, "hermes CLI not available"
    except subprocess.TimeoutExpired:
        return None, "hermes CLI timed out"
    return p, None


def template_dir():
    # Golden template shipped with this candidate: scripts/../template/
    here = Path(__file__).resolve().parent
    cand = here.parent / "template" / "default-profile"
    if cand.is_dir():
        return cand
    # Host test-tree layout may place template beside scripts/.
    alt = here / "template" / "default-profile"
    if alt.is_dir():
        return alt
    return None


def harden(root):
    """0700 dirs / 0600 files under the user root (best effort per file;
    a symlink encountered here is a hard failure, never followed)."""
    for dirpath, dirnames, filenames in os.walk(root):
        d = Path(dirpath)
        if d.is_symlink():
            fail("symlinked directory inside user root")
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass
        for name in filenames:
            f = d / name
            if f.is_symlink():
                fail("symlinked file inside user root")
            try:
                os.chmod(f, 0o600)
            except OSError:
                pass


def provision(root, owner):
    """Create a per-user root from the golden template (true copy only).
    Idempotent: an existing, non-symlink root is left untouched except
    for permission hardening and the owner manifest."""
    if root.is_symlink():
        fail("user_root must not be a symlink")
    tmpl = template_dir()
    if tmpl is None:
        fail("golden default template not found in candidate tree")
    if tmpl.is_symlink():
        fail("golden template must not be a symlink")
    root.mkdir(parents=True, exist_ok=True)
    (root / "home").mkdir(exist_ok=True)
    (root / "profiles").mkdir(exist_ok=True)
    default = root / "profiles" / "default"
    if default.is_symlink():
        fail("default profile dir must not be a symlink")
    if not default.exists():
        # True copy, never a symlink: refuse symlinked template entries.
        for entry in tmpl.iterdir():
            if entry.is_symlink():
                fail("golden template contains a symlink; refusing copy")
        shutil.copytree(tmpl, default, symlinks=False)
    # Per-user credentials: own .env, empty of keys, never copied from
    # any other root. auth.json is created only on per-user sign-in.
    env_file = root / ".env"
    if env_file.is_symlink():
        fail(".env must not be a symlink")
    if not env_file.exists():
        env_file.write_text(
            "# Per-user Hermes credentials for this user root only.\n"
            "# No keys are copied here from the global root or any other\n"
            "# user. Fill in only via that user's own sign-in flow.\n",
            encoding="utf-8")
    manifest = root / ".botforge-owner.json"
    if not manifest.exists():
        manifest.write_text(json.dumps(
            {"owner_user_id": owner, "provisioned_by": "botforge-user.py",
             "phase": "per-user-root"}, indent=2) + "\n", encoding="utf-8")
    harden(root)
    return {"user_root": str(root), "owner_user_id": owner,
            "provisioned": True}


def validate_bot_id(req):
    bot = req.get("bot_id") or ""
    if not isinstance(bot, str) or not BOT_RE.fullmatch(bot) \
            or len(bot) > 64:
        fail("bot_id must match [a-z0-9_-]+ (max 64 chars)")
    if bot == RESERVED:
        fail("bot_id 'default' is reserved")
    return bot


def profile_dir(root, bot):
    p = root / "profiles" / bot
    if p.is_symlink():
        fail("profile dir must not be a symlink")
    return p


def require_bot(root, bot):
    p = profile_dir(root, bot)
    if not p.is_dir():
        # Identical for missing and foreign: foreign bots are simply
        # not under this root, so there is nothing to distinguish.
        fail(NOT_FOUND)
    return p


def read_display_name(pdir):
    # Minimal, dependency-free profile.yaml scan (display_name only).
    try:
        for line in (pdir / "profile.yaml").read_text(
                encoding="utf-8", errors="replace").splitlines():
            m = re.match(r"\s*display_name:\s*(.+?)\s*$", line)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    except OSError:
        pass
    return None


def read_sandbox(pdir):
    try:
        text = (pdir / "config.yaml").read_text(
            encoding="utf-8", errors="replace")
    except OSError:
        return "local"
    m = re.search(r"backend:\s*([A-Za-z0-9_-]+)", text)
    return m.group(1) if m else "local"


def docker_usable(root, owner):
    try:
        p = subprocess.run(["docker", "info"], capture_output=True,
                           text=True, stdin=subprocess.DEVNULL,
                           timeout=30, env=clean_env(root, owner))
    except (OSError, subprocess.TimeoutExpired):
        return False
    return p.returncode == 0


def do_create(root, owner, req):
    bot = validate_bot_id(req)
    provision(root, owner)
    pdir = profile_dir(root, bot)
    if pdir.exists():
        fail("bot already exists")
    sandbox = str(req.get("sandbox") or "local").strip().lower()
    wants_code = bool(req.get("code"))
    if sandbox not in ("local", "docker"):
        fail("sandbox must be 'local' or 'docker'")
    if wants_code and sandbox != "docker":
        # Refuse unsandboxed shell Bots; never downgrade silently.
        fail("code/terminal Bots require sandbox='docker'")
    if sandbox == "docker" and not docker_usable(root, owner):
        fail("sandbox 'docker' is not usable on this host; "
             "refusing to create a docker Bot without a real backend")
    display = str(req.get("display_name") or bot).strip()[:120] or bot
    soul = req.get("soul_md")
    if soul is not None and (not isinstance(soul, str) or len(soul) > 20000):
        fail("soul_md must be text up to 20000 chars")
    method = None
    p, err = run_hermes(root, owner,
                        ["profile", "create", bot, "--clone-from",
                         "default", "--description",
                         str(req.get("description") or
                             f"Bot {display}")[:200]], timeout=600)
    if p is not None and p.returncode == 0:
        method = "hermes-cli"
    else:
        # Transparent fallback when no hermes CLI is present: a true
        # directory copy of the user's own default profile. Isolation
        # is unchanged (same root, same perms); the method is reported.
        # A CLI *failure* (not absence) is not papered over.
        if err != "hermes CLI not available":
            detail = (p.stdout + p.stderr)[-400:] if p is not None else err
            fail(f"hermes profile create failed: {detail.strip()}")
        default = root / "profiles" / "default"
        if not default.is_dir():
            fail("default profile missing for template copy")
        shutil.copytree(default, pdir, symlinks=False)
        method = "template-copy"
    if pdir.is_symlink() or not pdir.is_dir():
        fail("created profile dir is missing or a symlink")
    # Bot identity + owner tag + sandbox flag (mirrors forge.py steps
    # 2/4, minus its gateway-install step -- see module docstring).
    (pdir / "profile.yaml").write_text(
        f"display_name: {display}\n"
        f"description: {str(req.get('description') or '')[:200]}\n"
        f"botforge_owner: {owner}\n", encoding="utf-8")
    if soul:
        (pdir / "SOUL.md").write_text(soul, encoding="utf-8")
    (pdir / ".botforge-owner.json").write_text(json.dumps(
        {"owner_user_id": owner, "bot_id": bot,
         "sandbox": sandbox, "code": wants_code,
         "gateway": "not_installed_phase1_spawn_per_call"},
        indent=2) + "\n", encoding="utf-8")
    if sandbox == "docker":
        cfg = pdir / "config.yaml"
        text = cfg.read_text(encoding="utf-8", errors="replace") \
            if cfg.exists() else ""
        if "terminal:" not in text:
            text += "\nterminal:\n  backend: docker\n"
        elif "backend:" not in text:
            text = text.replace("terminal:", "terminal:\n  backend: docker",
                                1)
        cfg.write_text(text, encoding="utf-8")
    harden(pdir)
    return {"bot_id": bot, "display_name": display, "sandbox": sandbox,
            "owner_user_id": owner, "method": method,
            "gateway": "not_installed_phase1_spawn_per_call"}


def do_list(root, owner, req):
    profiles = root / "profiles"
    if not profiles.is_dir():
        return {"bots": [], "owner_user_id": owner}
    include_hidden = bool(req.get("include_hidden"))
    bots = []
    for entry in sorted(profiles.iterdir()):
        if entry.name == RESERVED or not entry.is_dir() \
                or entry.is_symlink():
            continue
        if (entry / ".botforge-hidden").exists() and not include_hidden:
            continue
        bots.append({"bot_id": entry.name,
                     "display_name": read_display_name(entry) or entry.name,
                     "sandbox": read_sandbox(entry)})
    return {"bots": bots, "owner_user_id": owner}


def do_check(root, owner, req):
    if req.get("bot_id"):
        bot = validate_bot_id(req)
        pdir = require_bot(root, bot)
        return {"bot_id": bot,
                "display_name": read_display_name(pdir) or bot,
                "sandbox": read_sandbox(pdir),
                "owner_user_id": owner}
    listed = do_list(root, owner, req)
    return {"bots": listed["bots"], "owner_user_id": owner}


def do_update(root, owner, req):
    bot = validate_bot_id(req)
    pdir = require_bot(root, bot)
    display = req.get("display_name")
    soul = req.get("soul_md")
    if display is not None:
        if not isinstance(display, str) or not display.strip():
            fail("display_name must be non-empty text")
        text = ""
        try:
            text = (pdir / "profile.yaml").read_text(encoding="utf-8")
        except OSError:
            pass
        lines = [ln for ln in text.splitlines()
                 if not re.match(r"\s*display_name:", ln)]
        lines.insert(0, f"display_name: {display.strip()[:120]}")
        (pdir / "profile.yaml").write_text("\n".join(lines) + "\n",
                                           encoding="utf-8")
    if soul is not None:
        if not isinstance(soul, str) or len(soul) > 20000:
            fail("soul_md must be text up to 20000 chars")
        (pdir / "SOUL.md").write_text(soul, encoding="utf-8")
    harden(pdir)
    return {"bot_id": bot, "owner_user_id": owner, "updated": True}


def do_delete(root, owner, req):
    bot = validate_bot_id(req)
    pdir = require_bot(root, bot)
    shutil.rmtree(pdir)
    return {"bot_id": bot, "owner_user_id": owner, "deleted": True}


def do_hide(root, owner, req):
    bot = validate_bot_id(req)
    pdir = require_bot(root, bot)
    (pdir / ".botforge-hidden").write_text("hidden\n", encoding="utf-8")
    try:
        os.chmod(pdir / ".botforge-hidden", 0o600)
    except OSError:
        pass
    return {"bot_id": bot, "owner_user_id": owner, "hidden": True}


def do_ask(root, owner, req):
    """Read-only Bot interaction only (see module docstring)."""
    bot = validate_bot_id(req)
    require_bot(root, bot)
    if req.get("prompt") is not None:
        fail("model_turn_unavailable_in_candidate: no per-user model "
             "credentials are provisioned on candidate roots; refusing "
             "to fabricate a model turn")
    # Real read-only tool under the Bot profile, clean env, own root.
    p, err = run_hermes(root, owner, ["-p", bot, "cron", "list"],
                        timeout=120)
    if p is None:
        fail(f"read-only tool unavailable: {err}")
    if p.returncode != 0:
        fail(f"read-only tool failed: {(p.stdout + p.stderr)[-300:].strip()}")
    return {"bot_id": bot, "owner_user_id": owner, "tool": "cron_list",
            "result": p.stdout.strip()}


def do_share(root, owner, req):
    bot = validate_bot_id(req)
    pdir = require_bot(root, bot)
    soul = ""
    try:
        soul = (pdir / "SOUL.md").read_text(encoding="utf-8")
    except OSError:
        pass
    # Secret scan: only persona text is shared -- never history, keys,
    # journals, .env/auth.json, or state. Credential-looking lines are
    # dropped and counted, never exported.
    kept, redacted = [], 0
    for line in soul.splitlines():
        if SECRET_LINE_RE.search(line):
            redacted += 1
        else:
            kept.append(line)
    return {"bot_id": bot, "display_name": read_display_name(pdir) or bot,
            "owner_user_id": owner,
            "template": {"bot_id": bot,
                         "display_name": read_display_name(pdir) or bot,
                         "soul_md": "\n".join(kept),
                         "sandbox": read_sandbox(pdir)},
            "redacted_lines": redacted,
            "excluded": ["memories", "journal", "history", ".env",
                         "auth.json", "state.db"]}


def do_import(root, owner, req):
    tmpl = req.get("template")
    if not isinstance(tmpl, dict):
        fail("template must be an object")
    bad = [k for k in tmpl if k.lower() in FORBIDDEN_TEMPLATE_KEYS]
    if bad:
        fail(f"template carries forbidden fields: {','.join(sorted(bad))}")
    blob = json.dumps(tmpl)
    if SECRET_LINE_RE.search(blob):
        fail("template carries credential-looking content; refused")
    req2 = dict(req)
    req2["bot_id"] = tmpl.get("bot_id") or req.get("bot_id") or ""
    req2["display_name"] = tmpl.get("display_name")
    req2["soul_md"] = tmpl.get("soul_md")
    req2["sandbox"] = tmpl.get("sandbox") or "local"
    created = do_create(root, owner, req2)
    created["imported"] = True
    return created


def main(argv):
    users_base_arg = None
    if "--users-base" in argv:
        i = argv.index("--users-base")
        if i + 1 >= len(argv):
            return out_err("--users-base needs a value")
        users_base_arg = argv[i + 1]
    try:
        req = json.load(sys.stdin)
    except Exception as exc:
        return out_err(f"stdin is not valid JSON: {exc}")
    if not isinstance(req, dict):
        return out_err("stdin JSON must be an object")
    op = req.get("op")
    if op not in OPS:
        return out_err(f"unknown op: {op!r}")
    try:
        base = resolve_users_base(users_base_arg)
        root, owner = resolve_user_root(req, base)
        if op == "provision":
            return out_ok(provision(root, owner))
        if op == "create":
            return out_ok(do_create(root, owner, req))
        if op == "list":
            return out_ok(do_list(root, owner, req))
        if op == "check":
            return out_ok(do_check(root, owner, req))
        if op == "update":
            return out_ok(do_update(root, owner, req))
        if op == "delete":
            return out_ok(do_delete(root, owner, req))
        if op == "ask":
            return out_ok(do_ask(root, owner, req))
        if op == "share":
            return out_ok(do_share(root, owner, req))
        if op == "import":
            return out_ok(do_import(root, owner, req))
        if op == "hide":
            return out_ok(do_hide(root, owner, req))
    except Fail as exc:
        return out_err(str(exc))
    except Exception as exc:  # fail closed, never leak a traceback path
        return out_err(f"internal error: {type(exc).__name__}")
    return out_err("unreachable")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
