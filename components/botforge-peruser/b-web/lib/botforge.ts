// BOTFORGE PER-USER WEB LAYER (candidate only, 2026-11-04, worker B).
//
// Rank-1 design: one Hermes root per web user, resolved SERVER-SIDE
// from the authenticated session. Nothing about the root, the user id,
// or a profile path is ever accepted from the client: request bodies
// are never read for user_id / HERMES_HOME / profile_path, and any
// such fields sent by a client are ignored outright (they are not
// even parsed into variables here).
//
// Identity model:
//   - ownerUserId = the dashboard session's user_id verbatim (prod),
//     or the sandbox test identity (candidate only, see authBotforge).
//   - opaqueId = sha256(ownerUserId) hex, used ONLY as the directory
//     name under <USERS_ROOT>/users/. It is deterministic (no extra
//     mapping table to lose) and reveals nothing about the user.
//   - agentId = a server-generated UUID, passed to the helper as
//     bot_id, so the helper profile id, the registry PK, and the
//     forgeProfileId are one and the same value.
//   - displayName may repeat across users; internal identity is
//     ALWAYS (ownerUserId, agentId).
//
// Choke point: the ONLY way web code reaches forge state is
// runBotforgeHelper(), which spawns the server-side helper with a
// CLEAN env (PATH + HERMES_HOME=<user root> + HOME=<user root>/home).
// No route calls any forge tool, Hermes CLI, or profile path
// directly. The helper path comes ONLY from the server env var
// BOTFORGE_USER_HELPER — never from a request, never hardcoded to a
// client value. If the env var is missing, every op fails closed.
//
// Fail-closed rules:
//   - no authenticated identity -> 401, never a fallback identity.
//   - BOTFORGE_USERS_ROOT missing, or the computed root escaping it,
//     or the root being a symlink -> 503, never the global/default
//     Hermes root, never a silent re-provision for an EXISTING agent.
//   - a missing or foreign agent -> identical 404 body (bots-room
//     notFound()), never a 403 that leaks existence.
//   - helper failure -> 502, no DB row claimed, no profile claimed.
//
// What this layer deliberately does NOT do (open items, see REPORT):
//   - it does not bill botforge ask turns (no price/policy change
//     was authorised; billing must be wired before any production
//     enablement of ask);
//   - it does not enforce a COMBINED old-Bot + forge-Agent cap (the
//     cap below counts forge agents only; see REPORT caveat);
//   - the concurrent-run counter is per-process (single standalone
//     server); a multi-instance deploy needs a DB counter.
//   - the existing bot-turn text fencing in hermes-context.ts is
//     UNCHANGED: model-driven creation stays blocked there. Only
//     explicit user-initiated calls to this API create forge state.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { authFail, notFound, ownerIdOf, cleanName, cleanPersona } from "@/lib/selena/bots-room";
import { rateLimit } from "@/lib/selena/rate-limit";

// ── Exact implemented caps (also stated in REPORT.md) ──────────────
export const BOTFORGE_MAX_BOTS_PER_USER = 20; // matches existing MAX_BOTS_PER_USER
export const BOTFORGE_MAX_CONCURRENT_RUNS = 2; // per user, per process
export const BOTFORGE_STORAGE_QUOTA_MB = 512; // per user root
export const BOTFORGE_STORAGE_QUOTA_BYTES = BOTFORGE_STORAGE_QUOTA_MB * 1024 * 1024;
export const BOTFORGE_RATE_LIMIT_PER_MIN = 10; // mutating + ask ops only; reads exempt
export const BOTFORGE_CRON_MIN_MINUTES = 30; // bot-forge floor, kept
export const BOTFORGE_HELPER_TIMEOUT_MS = 300_000;

export function botforgeAuthFail() {
  return authFail();
}
export function botforgeNotFound() {
  return notFound();
}

export function opaqueUserId(uid: string): string {
  return createHash("sha256").update(uid, "utf8").digest("hex");
}

// Resolve the user's root WITHOUT creating anything. Returns null on
// any unresolvable / unsafe configuration (fail closed).
export function resolveUserRoot(uid: string): { root: string; opaque: string } | null {
  const usersRoot = process.env.BOTFORGE_USERS_ROOT;
  if (!usersRoot) return null;
  const opaque = opaqueUserId(uid);
  // Resolve the base through realpath when it exists so a symlinked
  // USERS_ROOT cannot redirect the root outside the intended tree.
  let base: string;
  try {
    base = fs.existsSync(usersRoot) ? fs.realpathSync(usersRoot) : usersRoot;
  } catch {
    return null;
  }
  const usersDir = path.join(base, "users");
  const root = path.join(usersDir, opaque);
  // Prefix check: the computed root must stay under <base>/users/.
  if (root !== path.join(usersDir, opaque) || !root.startsWith(usersDir + path.sep)) return null;
  if (opaque.includes("/") || opaque.includes("\\") || opaque.includes("..")) return null;
  // A symlinked user root is refused outright (escape vector).
  try {
    if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) return null;
    if (fs.existsSync(root)) {
      const real = fs.realpathSync(root);
      if (!real.startsWith(usersDir + path.sep) && real !== root) return null;
    }
  } catch {
    return null;
  }
  return { root, opaque };
}

// Provision a FIRST-USE root (create path only). Returns null when the
// USERS_ROOT tree itself does not exist (fail closed: we never create
// the shared parent, only the per-user directory inside it).
export function ensureUserRoot(uid: string): string | null {
  const resolved = resolveUserRoot(uid);
  if (!resolved) return null;
  const usersRoot = process.env.BOTFORGE_USERS_ROOT as string;
  let base: string;
  try {
    base = fs.existsSync(usersRoot) ? fs.realpathSync(usersRoot) : usersRoot;
  } catch {
    return null;
  }
  if (!fs.existsSync(base)) return null;
  const usersDir = path.join(base, "users");
  if (!fs.existsSync(usersDir)) return null; // parent must be provisioned by ops
  const { root } = resolved;
  if (!fs.existsSync(root)) {
    try {
      fs.mkdirSync(path.join(root, "home"), { recursive: true, mode: 0o700 });
      fs.chmodSync(root, 0o700);
      fs.chmodSync(path.join(root, "home"), 0o700);
    } catch {
      return null;
    }
  }
  return root;
}

// Recursive size walk; stops early once the quota is exceeded so a
// huge root cannot stall the check. Uses stat size (sparse files
// count at their logical size, which is the conservative direction).
export function dirSizeBytes(root: string): number {
  let total = 0;
  const stack: string[] = [root];
  while (stack.length) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      try {
        if (e.isSymbolicLink()) continue; // never follow links out of the root
        const p = path.join(cur, e.name);
        if (e.isDirectory()) stack.push(p);
        else total += fs.statSync(p).size;
      } catch {
        continue;
      }
      if (total > BOTFORGE_STORAGE_QUOTA_BYTES) return total;
    }
  }
  return total;
}

// ── Auth ────────────────────────────────────────────────────────────
// Prod: exactly the existing session auth (dashboard /api/auth/me via
// resolveUser); a missing/failed session is 401, never DEV.
// Candidate/sandbox: the existing sandbox identity header
// x-selena-user is REQUIRED; the DEV_USER fallback that resolveUser
// would otherwise return is never trusted here, so a header-less
// request is 401 even on a candidate. In prod the header is ignored
// (sandboxUserFromRequest returns null when SELENA_BACKEND=prod).
export async function authBotforge(req: NextRequest): Promise<{ uid: string } | null> {
  if (isProdBackend()) {
    const user = await resolveUser(req);
    const uid = ownerIdOf(user);
    return uid ? { uid } : null;
  }
  const header = req.headers.get("x-selena-user");
  if (!header) return null;
  const uid = header.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return uid ? { uid } : null;
}

export function botforgeRateCheck(uid: string): { ok: boolean; retryAfterSec: number } {
  const v = rateLimit(`botforge:${uid}`, BOTFORGE_RATE_LIMIT_PER_MIN, 60_000);
  return { ok: v.ok, retryAfterSec: v.retryAfterSec };
}

// ── Registry (raw SQL only; no Prisma model, no db push) ───────────
export interface BotforgeAgentRow {
  agentId: string;
  ownerUserId: string;
  selenaBotId: string | null;
  displayName: string;
  persona: string;
  forgeProfileId: string;
  createdAt: string;
  updatedAt: string;
}

interface RawRow {
  agentId: string;
  ownerUserId: string;
  selenaBotId: string | null;
  displayName: string;
  persona: string;
  forgeProfileId: string;
  createdAt: string;
  updatedAt: string;
}

export async function listForgeAgents(uid: string): Promise<BotforgeAgentRow[]> {
  const rows = await db.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT agentId, ownerUserId, selenaBotId, displayName, persona,
           forgeProfileId, createdAt, updatedAt
    FROM BotForgeAgent WHERE ownerUserId = ${uid}
    ORDER BY createdAt DESC`);
  return rows;
}

// Ownership check: the WHERE clause carries ownerUserId, so a foreign
// or missing id returns null and the caller answers the same 404.
export async function ownForgeAgent(uid: string, agentId: string): Promise<BotforgeAgentRow | null> {
  const rows = await db.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT agentId, ownerUserId, selenaBotId, displayName, persona,
           forgeProfileId, createdAt, updatedAt
    FROM BotForgeAgent WHERE agentId = ${agentId} AND ownerUserId = ${uid} LIMIT 1`);
  return rows[0] ?? null;
}

export async function countForgeAgents(uid: string): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT COUNT(*) AS n FROM BotForgeAgent WHERE ownerUserId = ${uid}`);
  return Number(rows[0]?.n ?? 0);
}

export async function insertForgeAgent(row: BotforgeAgentRow): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    INSERT INTO BotForgeAgent
      (agentId, ownerUserId, selenaBotId, displayName, persona, forgeProfileId, createdAt, updatedAt)
    VALUES (${row.agentId}, ${row.ownerUserId}, ${row.selenaBotId}, ${row.displayName},
            ${row.persona}, ${row.forgeProfileId}, ${row.createdAt}, ${row.updatedAt})`);
}

export async function updateForgeAgent(uid: string, agentId: string, displayName: string, persona: string): Promise<void> {
  const now = new Date().toISOString();
  await db.$executeRaw(Prisma.sql`
    UPDATE BotForgeAgent SET displayName = ${displayName}, persona = ${persona}, updatedAt = ${now}
    WHERE agentId = ${agentId} AND ownerUserId = ${uid}`);
}

export async function deleteForgeAgent(uid: string, agentId: string): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    DELETE FROM BotForgeAgent WHERE agentId = ${agentId} AND ownerUserId = ${uid}`);
}

export function forgeAgentPublic(r: BotforgeAgentRow) {
  return {
    agentId: r.agentId,
    displayName: r.displayName,
    persona: r.persona,
    forgeProfileId: r.forgeProfileId,
    selenaBotId: r.selenaBotId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function newAgentId(): string {
  return randomUUID();
}

export function validateRoutines(body: Record<string, unknown>): { ok: boolean; message?: string } {
  const routines = body.routines;
  if (routines === undefined || routines === null) return { ok: true };
  if (!Array.isArray(routines)) return { ok: false, message: "routines يجب أن تكون قائمة" };
  const explicit = body.explicitFastSchedule === true;
  for (const r of routines) {
    const m = (r as Record<string, unknown>)?.intervalMinutes;
    if (typeof m !== "number" || !Number.isFinite(m) || m <= 0) {
      return { ok: false, message: "intervalMinutes غير صالح في routines" };
    }
    if (m < BOTFORGE_CRON_MIN_MINUTES && !explicit) {
      return { ok: false, message: `الحد الأدنى للجدولة ${BOTFORGE_CRON_MIN_MINUTES} دقيقة إلا بموافقة صريحة` };
    }
  }
  return { ok: true };
}

// ── Helper spawn (the choke point) ──────────────────────────────────
const runningByUser = new Map<string, number>();

export function tryAcquireRun(uid: string): boolean {
  const n = runningByUser.get(uid) ?? 0;
  if (n >= BOTFORGE_MAX_CONCURRENT_RUNS) return false;
  runningByUser.set(uid, n + 1);
  return true;
}
export function releaseRun(uid: string): void {
  const n = runningByUser.get(uid) ?? 0;
  if (n <= 1) runningByUser.delete(uid);
  else runningByUser.set(uid, n - 1);
}

export interface HelperResult {
  ok: boolean;
  [key: string]: unknown;
}

export function runBotforgeHelper(root: string, payload: Record<string, unknown>): Promise<HelperResult> {
  const helper = process.env.BOTFORGE_USER_HELPER;
  if (!helper) return Promise.resolve({ ok: false, error: "helper_not_configured" });
  return new Promise((resolve) => {
    const child = execFile(
      helper,
      [],
      {
        // CLEAN env: nothing from the web process leaks in, and nothing
        // from the client can reach the helper at all.
        env: {
          PATH: process.env.PATH || "/usr/bin:/bin",
          HERMES_HOME: root,
          HOME: path.join(root, "home"),
          // Cast only: at runtime the env is exactly these 3 vars.
          // (Node's ProcessEnv type demands NODE_ENV; adding it here
          // would break the clean-env contract, so it is NOT added.)
        } as unknown as NodeJS.ProcessEnv,
        timeout: BOTFORGE_HELPER_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: "helper_failed" });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim().split("\n").pop() || "{}") as HelperResult;
          resolve(parsed && typeof parsed === "object" ? parsed : { ok: false, error: "helper_bad_output" });
        } catch {
          resolve({ ok: false, error: "helper_bad_output" });
        }
      },
    );
    child.stdin?.end(JSON.stringify(payload));
  });
}

export { cleanName, cleanPersona };
