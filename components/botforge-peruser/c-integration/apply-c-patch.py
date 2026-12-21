#!/usr/bin/env python3
"""Apply worker-C integration patches to the candidate web tree (host).
Run on the host against /opt/botforge-c-web. Idempotent guard: each
old string must occur exactly once before replacement.
"""
import pathlib
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "/opt/botforge-c-web"


def patch(rel, pairs):
    p = pathlib.Path(ROOT) / rel
    t = p.read_text()
    for old, new in pairs:
        assert old in t, f"NOT FOUND in {rel}: {old[:80]!r}"
        assert t.count(old) == 1, f"NOT UNIQUE in {rel}: {old[:80]!r}"
        t = t.replace(old, new)
    p.write_text(t)
    print("patched", rel)


patch("src/lib/selena/botforge.ts", [
("""export function runBotforgeHelper(root: string, payload: Record<string, unknown>): Promise<HelperResult> {
  const helper = process.env.BOTFORGE_USER_HELPER;
  if (!helper) return Promise.resolve({ ok: false, error: "helper_not_configured" });""",
"""export function runBotforgeHelper(root: string, payload: Record<string, unknown>): Promise<HelperResult> {
  const helper = process.env.BOTFORGE_USER_HELPER;
  if (!helper) return Promise.resolve({ ok: false, error: "helper_not_configured" });
  // WORKER C (integration with the real helper): the real helper
  // requires (a) user_root in the stdin payload, resolved here from the
  // server-side root argument only (never from any client value), and
  // (b) BOTFORGE_USERS_BASE in its env (equal to BOTFORGE_USERS_ROOT,
  // the parent of users/). The stub needed neither, so the web layer
  // sent neither; with the real helper every op failed closed (502)
  // until this fix. No client-supplied value reaches the helper."""),
("""        env: {
          PATH: process.env.PATH || "/usr/bin:/bin",
          HERMES_HOME: root,
          HOME: path.join(root, "home"),""",
"""        env: {
          PATH: process.env.PATH || "/usr/bin:/bin",
          HERMES_HOME: root,
          HOME: path.join(root, "home"),
          BOTFORGE_USERS_BASE: process.env.BOTFORGE_USERS_ROOT || "", """),
("""        try {
          const parsed = JSON.parse(String(stdout).trim().split("\\n").pop() || "{}") as HelperResult;
          resolve(parsed && typeof parsed === "object" ? parsed : { ok: false, error: "helper_bad_output" });""",
"""        try {
          const parsed = JSON.parse(String(stdout).trim().split("\\n").pop() || "{}") as HelperResult;
          if (!parsed || typeof parsed !== "object") { resolve({ ok: false, error: "helper_bad_output" }); return; }
          // WORKER C: the real helper wraps results as
          // {ok, data: {...}} while the stub returned them flat.
          // Unwrap one level so routes keep reading helper.bot_id /
          // helper.template / helper.result. Error responses have no
          // data field and pass through unchanged (including the real
          // helper's "not found" string, which the delete route treats
          // as idempotent alongside the stub spelling "not_found").
          if (parsed.ok && parsed.data && typeof parsed.data === "object") {
            resolve({ ...(parsed.data as Record<string, unknown>), ok: true });
          } else {
            resolve(parsed);
          }"""),
("""    child.stdin?.end(JSON.stringify(payload));""",
"""    child.stdin?.end(JSON.stringify({ ...payload, user_root: root }));"""),
])

patch("src/app/selena/api/botforge/route.ts", [
("""    const helper = await runBotforgeHelper(root, {
      op: "create",
      bot_id: agentId,
      display_name: displayName,
      persona,""",
"""    const helper = await runBotforgeHelper(root, {
      op: "create",
      bot_id: agentId,
      display_name: displayName,
      persona,
      // WORKER C: the real helper stores persona text only via soul_md
      // (it ignores a bare "persona" field); without this the created
      // profile kept the template SOUL while the DB held the persona.
      soul_md: persona,"""),
])

patch("src/app/selena/api/botforge/[agentId]/route.ts", [
("""    const helper = await runBotforgeHelper(root, {
      op: "update", bot_id: agentId, display_name: displayName, persona,""",
"""    const helper = await runBotforgeHelper(root, {
      op: "update", bot_id: agentId, display_name: displayName, persona,
      // WORKER C: same soul_md mapping as create (see create route).
      soul_md: persona,"""),
("""    if (!helper.ok && helper.error !== "not_found") {""",
"""    // WORKER C: the real helper spells the missing-profile error
    // "not found"; the stub spelled it "not_found". Both mean the
    // profile is already gone, so both are idempotent here.
    if (!helper.ok && helper.error !== "not_found" && helper.error !== "not found") {"""),
])

patch("src/app/selena/api/botforge/[agentId]/ask/route.ts", [
("""  try {
    const helper = await runBotforgeHelper(resolved.root, { op: "ask", bot_id: agentId, text });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تنفيذ سؤال البوت" } }, { status: 502 });
    return NextResponse.json({ agentId, status: "done", reply: typeof helper.reply === "string" ? helper.reply : "" });""",
"""  try {
    // WORKER C: the real helper ask is a READ-ONLY tool run
    // (cron list under the Bot profile); it returns result, never a
    // model reply, and the user text is deliberately NOT forwarded as
    // a "prompt" (the helper refuses prompts rather than fabricating
    // a model turn). reply here is that tool output, labelled below.
    const helper = await runBotforgeHelper(resolved.root, { op: "ask", bot_id: agentId, text });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تنفيذ سؤال البوت" } }, { status: 502 });
    const reply = typeof helper.reply === "string" ? helper.reply
      : typeof helper.result === "string" ? helper.result : "";
    return NextResponse.json({ agentId, status: "done", reply,
      tool: typeof helper.tool === "string" ? helper.tool : null,
      readOnly: true, modelTurn: false });"""),
])

print("ALL C PATCHES APPLIED")
