// Survey fix (2026-11-11, Phase A candidate) — SQL-level test.
// Runs the EXACT createdAtMsSql fragment shipped in survey-gate-logic.ts
// (imported from the tsc-compiled module) inside the route's own query
// shapes, against a fixture SQLite DB holding every createdAt shape:
// integer epoch-ms, ISO text, digit-text epoch-ms. Plus the old substr
// queries on the same fixture to show the bug they carried.
// Run: node survey-fix-sql.test.mjs --logic <compiled survey-gate-logic.js>
//      --route <status route.ts source>   (defaults under /tmp/survey-fix-test-out)
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.split("=");
    return [k.replace(/^--/, ""), v];
  }),
);
const OUT = "/tmp/survey-fix-test-out";
const logicPath = args.logic || path.join(OUT, "survey-gate-logic.js");
const routePath =
  args.route || "/opt/selena-web-survey-fix-cand/src/app/selena/api/survey/status/route.ts";

const { createdAtMsSql, launchAtMs } = await import(logicPath);
const LAUNCH_MS = launchAtMs("2026-11-04T16:15:34.097Z");
const LAUNCH_PREFIX = "2026-11-04T16:15:34";

let passed = 0;
let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    failed++;
    console.log(`[FAIL] ${name} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

// The route must actually use the fragment (wiring check; semantics below).
const routeSrc = fs.readFileSync(routePath, "utf8");
check("route imports createdAtMsSql", routeSrc.includes("createdAtMsSql"), true);
check("route has no substr(createdAt", routeSrc.includes('substr("createdAt"') || routeSrc.includes("substr(`"), false);
check("route has no launchPrefix", routeSrc.includes("launchPrefix"), false);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "survey-fix-sql-"));
const db = new DatabaseSync(path.join(dir, "fixture.db"));
db.exec(`
  CREATE TABLE "ChatSession" ("id" TEXT PRIMARY KEY, "userId" TEXT, "createdAt");
  CREATE TABLE "Message" ("id" TEXT PRIMARY KEY, "sessionId" TEXT, "role" TEXT, "status" TEXT, "createdAt");
  CREATE TABLE "Setting" ("key" TEXT PRIMARY KEY, "value" TEXT);
`);
db.prepare(`INSERT INTO "Setting" VALUES ('survey.launchAt', '2026-11-04T16:15:34.097Z')`).run();

const addSession = db.prepare(`INSERT INTO "ChatSession" VALUES (?, ?, ?)`);
const addMsg = db.prepare(`INSERT INTO "Message" VALUES (?, ?, ?, ?, ?)`);
let n = 0;
function session(uid, createdAt) {
  const id = `s${++n}`;
  addSession.run(id, uid, createdAt);
  return id;
}
function msg(sid, role, status, createdAt) {
  addMsg.run(`m${++n}`, sid, role, status, createdAt);
}

// Fixture users (ms values are the report's exact ones).
const sPost = session("u-post", 1794286073698); // post-launch epoch-ms
msg(sPost, "user", null, 1794286073698);
const sPre = session("u-pre", 1762268134097); // pre-launch epoch-ms
msg(sPre, "user", null, 1762268134097);
const sIsoPre = session("u-iso-pre", "2026-11-03T10:00:00Z");
msg(sIsoPre, "user", null, "2026-11-03T10:00:00Z");
const sIsoPost = session("u-iso-post", "2026-11-05T10:00:00Z");
msg(sIsoPost, "user", null, "2026-11-05T10:00:00Z");
const sMixed = session("u-mixed", 1794286073698); // session post, message pre
msg(sMixed, "user", null, 1762268134097);
const sDigit = session("u-digit", "1794286073698"); // epoch-ms as TEXT, post-launch
msg(sDigit, "user", null, "1794286073698");
const sDigitPre = session("u-digit-pre", "1762268134097"); // epoch-ms as TEXT, pre-launch
msg(sDigitPre, "user", null, "1762268134097");
// Same-second-as-launch ISO edge: 500ms AFTER launch must NOT be prior.
const sEdge = session("u-edge", "2026-11-04T16:15:34.500Z");
msg(sEdge, "user", null, "2026-11-04T16:15:34.500Z");
// Last-turn + done-reply cases.
const sDone = session("u-done", 1793800000000);
for (let i = 0; i < 3; i++) msg(sDone, "user", null, 1793800000000 + i * 1000);
msg(sDone, "assistant", "done", 1793800003000);
const sFailed = session("u-failed", 1793800000000);
msg(sFailed, "user", null, 1793800000000);
msg(sFailed, "assistant", "done", 1793800001000);
msg(sFailed, "assistant", "failed", 1793800002000);

const sMs = createdAtMsSql(`"s"."createdAt"`);
const mMs = createdAtMsSql(`"m"."createdAt"`);
const priorSession = (uid) =>
  db.prepare(`SELECT COUNT(*) AS "c" FROM "ChatSession" AS "s" WHERE "s"."userId" = ? AND ${sMs} < ?`).get(uid, LAUNCH_MS).c;
const priorMessage = (uid) =>
  db
    .prepare(
      `SELECT COUNT(*) AS "c" FROM "Message" AS "m" JOIN "ChatSession" AS "s" ON "s"."id" = "m"."sessionId" WHERE "s"."userId" = ? AND "m"."role" = 'user' AND ${mMs} < ?`,
    )
    .get(uid, LAUNCH_MS).c;
const firstSession = (uid) =>
  db.prepare(`SELECT MIN(${sMs}) AS "v" FROM "ChatSession" AS "s" WHERE "s"."userId" = ?`).get(uid).v;
const doneCount = (uid) =>
  db
    .prepare(
      `SELECT COUNT(*) AS "c" FROM "Message" AS "m" JOIN "ChatSession" AS "s" ON "s"."id" = "m"."sessionId" WHERE "s"."userId" = ? AND "m"."role" = 'assistant' AND "m"."status" = 'done'`,
    )
    .get(uid).c;
const lastTurn = (uid) =>
  db
    .prepare(
      `SELECT "m"."status" AS "st" FROM "Message" AS "m" WHERE "m"."sessionId" = (SELECT "s2"."id" FROM "ChatSession" AS "s2" WHERE "s2"."userId" = ? ORDER BY ${createdAtMsSql(`"s2"."createdAt"`)} DESC LIMIT 1) AND "m"."role" = 'assistant' ORDER BY ${mMs} DESC LIMIT 1`,
    )
    .get(uid)?.st ?? null;

check("prior-session u-post (post-launch ms) = 0", priorSession("u-post"), 0);
check("prior-session u-pre (pre-launch ms) = 1", priorSession("u-pre"), 1);
check("prior-session u-iso-pre = 1", priorSession("u-iso-pre"), 1);
check("prior-session u-iso-post = 0", priorSession("u-iso-post"), 0);
check("prior-session u-mixed (session post) = 0", priorSession("u-mixed"), 0);
check("prior-session u-digit (text ms, post) = 0", priorSession("u-digit"), 0);
check("prior-session u-digit-pre (text ms, pre) = 1", priorSession("u-digit-pre"), 1);
check("prior-session u-edge (same second, +500ms after launch) = 0", priorSession("u-edge"), 0);
check("prior-session u-zero (no sessions) = 0", priorSession("u-zero"), 0);
check("prior-message u-post = 0", priorMessage("u-post"), 0);
check("prior-message u-pre = 1", priorMessage("u-pre"), 1);
check("prior-message u-mixed (message pre) = 1", priorMessage("u-mixed"), 1);
check("prior-message u-iso-pre = 1", priorMessage("u-iso-pre"), 1);
check("prior-message u-iso-post = 0", priorMessage("u-iso-post"), 0);
check("first-session MIN normalizes ISO to ms", firstSession("u-iso-pre"), Date.parse("2026-11-03T10:00:00Z"));
check("first-session MIN keeps integer ms", firstSession("u-post"), 1794286073698);
check("first-session MIN digit-text -> ms", firstSession("u-digit"), 1794286073698);
check("done-reply count u-done = 1", doneCount("u-done"), 1);
check("done-reply count u-failed = 1 (one done + one failed)", doneCount("u-failed"), 1);
check("last-turn u-done = done", lastTurn("u-done"), "done");
check("last-turn u-failed = failed", lastTurn("u-failed"), "failed");
check("last-turn u-post (no assistant msg) = null", lastTurn("u-post"), null);

// The old queries on the SAME fixture: the bug, reproduced — and its exact
// boundary. For INTEGER epoch-ms rows substr() is always "prior" (the '1'<'2'
// trap). For ISO TEXT rows the old text comparison was actually correct:
// Nov-05 ISO correctly NOT prior, Nov-03 ISO correctly prior. The live DB
// holds 100% integer createdAt in ChatSession/Message, so the bug bit everyone.
const oldPriorSession = (uid) =>
  db
    .prepare(`SELECT COUNT(*) AS "c" FROM "ChatSession" WHERE "userId" = ? AND substr("createdAt",1,19) < ?`)
    .get(uid, LAUNCH_PREFIX).c;
check("OLD substr: u-post (int ms) wrongly prior (=1)", oldPriorSession("u-post"), 1);
check("OLD substr: u-iso-post (ISO text) correctly NOT prior (=0)", oldPriorSession("u-iso-post"), 0);
check("OLD substr: u-iso-pre (ISO text) correctly prior (=1)", oldPriorSession("u-iso-pre"), 1);
check("OLD substr: u-zero correctly 0 (only zero-usage users escaped)", oldPriorSession("u-zero"), 0);

db.close();
console.log(`\n${passed} passed, ${failed} failed (fixture: ${dir})`);
process.exitCode = failed === 0 ? 0 : 1;
