#!/usr/bin/env python3
"""CANDIDATE-ONLY CONTRACT STUB for the botforge per-user helper.

This is NOT worker A's real helper (scripts/botforge-user.py in the
candidate Hermes tree). It exists only so worker B's web layer can be
verified end-to-end before worker A's helper lands: same stdin/stdout
contract, same clean-env + prefix-check discipline, but NO real
bot-forge profile creation, NO model call, NO gateway install.

Contract (do not change unilaterally):
  stdin:  one JSON object {"op": ..., "bot_id": ..., ...}
  stdout: exactly one JSON object {"ok": true, ...} or {"ok": false, "error": ...}
  env:    only PATH, HERMES_HOME=<user root>, HOME=<user root>/home
          (the web layer enforces this; this stub also refuses to run
          if the shape is wrong).

Fail-closed checks performed here (in addition to the web layer's
USERS_ROOT prefix check, which the stub cannot repeat because it is
deliberately NOT given USERS_ROOT):
  - HERMES_HOME absolute, no ".." component, basename non-empty,
    parent directory named "users", HOME == HERMES_HOME + "/home",
    HERMES_HOME is not the global /home/selena/.hermes,
    HERMES_HOME is not a symlink.
  Any failure -> {"ok": false, "error": "bad_root"} and exit 0.
  No env value is ever printed (error strings are generic).

State written (test-only, under the user's own root):
  <root>/profiles/<bot_id>/profile.json  (display_name, persona)
  ask: sleeps 2s (so the web layer's maxConcurrentRuns=2 can be
  proven live with parallel asks) and returns a reply naming the
  bot's display name + bot_id suffix — never echoing user text.
  share: returns {display_name, persona} only — no history, no keys.
"""
import json
import os
import sys
import time

GLOBAL_HOME = "/home/selena/.hermes"


def fail(msg):
    print(json.dumps({"ok": False, "error": msg}))
    return 0


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return fail("bad_stdin_json")
    home = os.environ.get("HERMES_HOME") or ""
    sub_home = os.environ.get("HOME") or ""
    # --- fail-closed root shape checks (values never printed) ---
    if not home or not os.path.isabs(home):
        return fail("bad_root")
    if ".." in home.split(os.sep):
        return fail("bad_root")
    if os.path.basename(home) == "" or os.path.basename(os.path.dirname(home)) != "users":
        return fail("bad_root")
    if os.path.realpath(home) == os.path.realpath(GLOBAL_HOME):
        return fail("bad_root")
    if os.path.islink(home):
        return fail("bad_root")
    if sub_home != os.path.join(home, "home"):
        return fail("bad_root")
    op = str(payload.get("op") or "")
    bot_id = str(payload.get("bot_id") or "")
    if not bot_id or "/" in bot_id or "\\" in bot_id or ".." in bot_id:
        return fail("bad_bot_id")
    prof_dir = os.path.join(home, "profiles", bot_id)
    prof_file = os.path.join(prof_dir, "profile.json")

    def load():
        try:
            with open(prof_file, "r", encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:
            return None

    if op == "create":
        routines = payload.get("routines") or []
        explicit = payload.get("explicit_fast_schedule") is True
        for r in routines if isinstance(routines, list) else []:
            try:
                m = float((r or {}).get("intervalMinutes"))
            except Exception:
                return fail("bad_routine")
            if m < 30 and not explicit:
                return fail("cron_floor")
        if os.path.exists(prof_dir):
            return fail("already_exists")
        os.makedirs(prof_dir, mode=0o700, exist_ok=True)
        with open(prof_file, "w", encoding="utf-8") as fh:
            json.dump({"display_name": str(payload.get("display_name") or ""),
                       "persona": str(payload.get("persona") or "")}, fh)
        os.chmod(prof_file, 0o600)
        print(json.dumps({"ok": True, "bot_id": bot_id}))
        return 0
    if op == "list":
        base = os.path.join(home, "profiles")
        ids = sorted(os.listdir(base)) if os.path.isdir(base) else []
        print(json.dumps({"ok": True, "bots": ids}))
        return 0
    if op == "get":
        p = load()
        if p is None:
            return fail("not_found")
        print(json.dumps({"ok": True, "bot_id": bot_id, "profile": p}))
        return 0
    if op == "update":
        p = load()
        if p is None:
            return fail("not_found")
        if payload.get("display_name") is not None:
            p["display_name"] = str(payload.get("display_name"))
        if payload.get("persona") is not None:
            p["persona"] = str(payload.get("persona"))
        with open(prof_file, "w", encoding="utf-8") as fh:
            json.dump(p, fh)
        print(json.dumps({"ok": True, "bot_id": bot_id}))
        return 0
    if op == "delete":
        p = load()
        if p is None:
            return fail("not_found")
        try:
            os.remove(prof_file)
            os.rmdir(prof_dir)
        except Exception:
            return fail("delete_failed")
        print(json.dumps({"ok": True, "bot_id": bot_id}))
        return 0
    if op == "ask":
        p = load()
        if p is None:
            return fail("not_found")
        time.sleep(2)
        reply = "stub reply from %s (bot %s)" % (p.get("display_name") or "bot", bot_id[-8:])
        print(json.dumps({"ok": True, "bot_id": bot_id, "reply": reply}))
        return 0
    if op == "share":
        p = load()
        if p is None:
            return fail("not_found")
        print(json.dumps({"ok": True, "bot_id": bot_id,
                          "template": {"display_name": p.get("display_name"),
                                       "persona": p.get("persona")}}))
        return 0
    return fail("unknown_op")


if __name__ == "__main__":
    sys.exit(main())
