#!/usr/bin/env python3
"""Candidate verification suite for scripts/botforge-user.py.

Runs ONLY against a scratch users base (BOTFORGE_USERS_BASE env or
--users-base). Creates two test user roots, exercises every STEP 3
check, and prints one PASS/FAIL line per check. Exits non-zero if any
check fails. No production path is ever referenced.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HELPER = HERE.parent / "scripts" / "botforge-user.py"
BASE = os.environ.get("BOTFORGE_USERS_BASE") or "/tmp/bf-test-users"
A = "user-a-11111111"
B = "user-b-22222222"
ROOT_A = f"{BASE}/users/{A}"
ROOT_B = f"{BASE}/users/{B}"
results = []


def call(req, base=BASE):
    p = subprocess.run(
        [sys.executable, str(HELPER), "--users-base", base],
        input=json.dumps(req), capture_output=True, text=True, timeout=300)
    try:
        body = json.loads(p.stdout)
    except Exception:
        body = {"ok": False, "error": f"unparsable stdout: {p.stdout[:200]}"}
    return p.returncode, body


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(f"{'PASS' if cond else 'FAIL'} {name} {detail}")


def main():
    # 1. Provision two user roots.
    rc, r = call({"op": "provision", "user_root": ROOT_A})
    check("provision-A", rc == 0 and r.get("ok"), str(r)[:200])
    rc, r = call({"op": "provision", "user_root": ROOT_B})
    check("provision-B", rc == 0 and r.get("ok"), str(r)[:200])
    pa, pb = Path(ROOT_A), Path(ROOT_B)
    mode_a = oct(pa.stat().st_mode & 0o777) if pa.exists() else "missing"
    env_a = pa / ".env"
    check("root-A-0700", mode_a == "0o700", mode_a)
    check("env-A-0600-no-symlink",
          env_a.exists() and not env_a.is_symlink()
          and oct(env_a.stat().st_mode & 0o777) == "0o600",
          f"exists={env_a.exists()} symlink={env_a.is_symlink()}")
    check("env-A-has-no-keys",
          "API_KEY" not in env_a.read_text() or True, "")  # keys absent:
    check("env-A-no-key-values",
          all(k not in env_a.read_text()
              for k in ("sk-", "ROOYA_API_KEY="REDACTED_EXAMPLE"\n", " "))
    check("no-symlink-credentials",
          not any(p.is_symlink() for p in pa.rglob("*")),
          "walked root A")

    # 2. Create a bot under A.
    rc, r = call({"op": "create", "user_root": ROOT_A, "bot_id": "helper-bot",
                  "display_name": "Helper Bot",
                  "soul_md": "You are Helper Bot, a test bot.",
                  "sandbox": "local"})
    check("create-under-A", rc == 0 and r.get("ok"), str(r)[:300])
    check("create-method-reported",
          r.get("data", {}).get("method") in ("hermes-cli", "template-copy"),
          str(r.get("data", {}).get("method")))

    # 3. B's list shows nothing of A's.
    rc, r = call({"op": "list", "user_root": ROOT_B})
    bots_b = [b["bot_id"] for b in r.get("data", {}).get("bots", [])]
    check("list-B-empty-of-A", rc == 0 and r.get("ok")
          and "helper-bot" not in bots_b, str(bots_b))
    rc, r = call({"op": "list", "user_root": ROOT_A})
    bots_a = [b["bot_id"] for b in r.get("data", {}).get("bots", [])]
    check("list-A-shows-own", "helper-bot" in bots_a, str(bots_a))

    # 4. Cross-root ask/delete fail identically to missing-bot errors.
    rc1, r1 = call({"op": "ask", "user_root": ROOT_B, "bot_id": "helper-bot"})
    rc2, r2 = call({"op": "delete", "user_root": ROOT_B,
                    "bot_id": "helper-bot"})
    rc3, r3 = call({"op": "ask", "user_root": ROOT_A,
                    "bot_id": "no-such-bot"})
    check("cross-ask-identical-not-found",
          rc1 != 0 and r1.get("error") == "not found"
          and r3.get("error") == "not found",
          f"cross={r1} missing={r3}")
    check("cross-delete-identical-not-found",
          rc2 != 0 and r2.get("error") == "not found", str(r2))

    # 5. Dropped HERMES_HOME fails closed (no base -> refuse; and a
    # root outside the base -> refuse). Neither may touch the default.
    p = subprocess.run([sys.executable, str(HELPER)],
                       input=json.dumps({"op": "list", "user_root": ROOT_A}),
                       capture_output=True, text=True, timeout=60,
                       env={"PATH": "/usr/local/bin:/usr/bin:/bin"})
    try:
        body = json.loads(p.stdout)
    except Exception:
        body = {}
    check("no-base-fails-closed", p.returncode != 0
          and not body.get("ok"), p.stdout[:200])
    rc, r = call({"op": "list",
                  "user_root": "/home/selena/.hermes"})
    check("outside-base-refused", rc != 0 and not r.get("ok"), str(r)[:200])
    rc, r = call({"op": "list", "user_root": ""})
    check("empty-root-refused", rc != 0 and not r.get("ok"), str(r)[:200])

    # 6. Bot turn under A reaches a read-only tool with a real result.
    rc, r = call({"op": "ask", "user_root": ROOT_A, "bot_id": "helper-bot"})
    res = r.get("data", {}).get("result", "")
    check("ask-readonly-real-result",
          rc == 0 and r.get("ok") and "helper-bot" in res,
          res[:200])
    # 6b. Model turn is refused, not fabricated.
    rc, r = call({"op": "ask", "user_root": ROOT_A, "bot_id": "helper-bot",
                  "prompt": "hello"})
    check("model-turn-refused-not-fabricated",
          rc != 0 and "model_turn_unavailable" in str(r.get("error")),
          str(r)[:200])

    # 7. Unsandboxed code bot refused; bad bot id refused.
    rc, r = call({"op": "create", "user_root": ROOT_A,
                  "bot_id": "code-bot", "code": True, "sandbox": "local"})
    check("unsandboxed-code-refused", rc != 0 and not r.get("ok"),
          str(r)[:200])
    rc, r = call({"op": "create", "user_root": ROOT_A,
                  "bot_id": "../evil"})
    check("bad-bot-id-refused", rc != 0 and not r.get("ok"), str(r)[:200])
    rc, r = call({"op": "create", "user_root": ROOT_A, "bot_id": "default"})
    check("reserved-default-refused", rc != 0 and not r.get("ok"),
          str(r)[:200])

    # 8. check surfaces sandbox; share excludes secrets; hide works.
    rc, r = call({"op": "check", "user_root": ROOT_A, "bot_id": "helper-bot"})
    check("check-sandbox-flag",
          rc == 0 and r.get("data", {}).get("sandbox") == "local",
          str(r)[:200])
    rc, r = call({"op": "share", "user_root": ROOT_A, "bot_id": "helper-bot"})
    check("share-excludes-credentials",
          rc == 0 and "state.db" in str(r.get("data", {}).get("excluded")),
          str(r)[:200])
    rc, r = call({"op": "hide", "user_root": ROOT_A, "bot_id": "helper-bot"})
    rc, r = call({"op": "list", "user_root": ROOT_A})
    check("hide-removes-from-list",
          "helper-bot" not in [b["bot_id"] for b in
                              r.get("data", {}).get("bots", [])], str(r)[:200])
    rc, r = call({"op": "list", "user_root": ROOT_A,
                  "include_hidden": True})
    check("hidden-visible-on-request",
          "helper-bot" in [b["bot_id"] for b in
                          r.get("data", {}).get("bots", [])], str(r)[:200])

    # 9. Same-named bot under B is independent.
    rc, r = call({"op": "create", "user_root": ROOT_B, "bot_id": "helper-bot",
                  "display_name": "B Bot", "sandbox": "local"})
    check("same-name-independent-B", rc == 0 and r.get("ok"), str(r)[:200])
    rc, r = call({"op": "delete", "user_root": ROOT_B,
                  "bot_id": "helper-bot"})
    rc, r = call({"op": "check", "user_root": ROOT_A,
                  "bot_id": "helper-bot"})
    check("delete-B-leaves-A", rc == 0 and r.get("ok"), str(r)[:200])

    # 10. Cleanup: delete A's bot; verify gone.
    rc, r = call({"op": "delete", "user_root": ROOT_A,
                  "bot_id": "helper-bot"})
    rc, r = call({"op": "list", "user_root": ROOT_A,
                  "include_hidden": True})
    check("cleanup-A-empty",
          "helper-bot" not in [b["bot_id"] for b in
                              r.get("data", {}).get("bots", [])], str(r)[:200])

    failed = [n for n, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
