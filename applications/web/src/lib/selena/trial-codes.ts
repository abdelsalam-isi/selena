// ═══════════════════════════════════════════════════════════════════
// TRIAL LOGIN (2026-11-04, owner order: non-Google trial sign-in)
// Admin-issued trial codes. A code is NOT a session by itself:
//  - issuance creates a real dashboard (selena_users) account whose
//    password IS the code, via scripts/trial-account.py, and stores
//    only sha256(code) in the local TrialCode table (raw SQL, additive;
//    no prisma schema change, never `prisma db push`);
//  - redemption consumes the code record (single-use, expiring) and
//    proxies username+code to the dashboard's own password-login
//    endpoint, forwarding its Set-Cookie headers verbatim — so a trial
//    user holds the SAME Hermes session-cookie type as a Google user.
//  - trial usernames are namespaced `trial-<hex>`: they can never
//    collide with Google OAuth `sub` ids or with normal usernames,
//    and there is NO linking/merging with Google accounts.
// Google sign-in code is untouched by this module.
// ═══════════════════════════════════════════════════════════════════
import { createHash, randomBytes, randomInt } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { db } from "@/lib/db";

export const TRIAL_CODE_TTL_MS = 24 * 3600_000;
export const TRIAL_USERNAME_PREFIX = "trial-";

/** Dashboard home that owns selena_users.db. The web service runs as
 *  root, whose ~/.hermes is a DIFFERENT db — never rely on the default.
 *  Override only for test stacks (TRIAL_DASHBOARD_HOME). */
export function dashboardHome(): string {
  const explicit = process.env.TRIAL_DASHBOARD_HOME;
  if (explicit) return explicit;
  // FAIL-CLOSED guard (Phase C): the production-home default applies
  // ONLY on the production web tree itself. Any other web copy
  // without an explicit TRIAL_DASHBOARD_HOME refuses instead of
  // ever touching the production home — a test stack must say
  // where its own dashboard home is.
  if (process.cwd() === "/opt/selena-web") return "/home/selena/.hermes";
  throw new Error("خدمة الحسابات التجريبية غير مهيأة لهذه النسخة من التطبيق");
}

export function dashboardBase(): string {
  return process.env.SELENA_API_BASE || "http://127.0.0.1:8000";
}

export async function ensureTrialTables(): Promise<void> {
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS "TrialCode" (
    "username" TEXT PRIMARY KEY,
    "codeHash" TEXT NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" INTEGER NOT NULL,
    "expiresAt" INTEGER NOT NULL,
    "usedAt" INTEGER,
    "usedIp" TEXT,
    "revokedAt" INTEGER,
    "revokedBy" TEXT
  )`;
}

export function hashCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

const CODE_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function generateCode(): string {
  let out = "";
  for (let i = 0; i < 28; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

function generateUsername(): string {
  return `${TRIAL_USERNAME_PREFIX}${randomBytes(5).toString("hex")}`;
}

interface HelperResult {
  ok: boolean;
  error: string;
}

/** Run scripts/trial-account.py with the payload on stdin (never argv,
 *  never logged). The helper imports the dashboard's own selena_users
 *  create/delete functions against TRIAL_DASHBOARD_HOME. */
function runAccountHelper(payload: Record<string, unknown>): Promise<HelperResult> {
  return new Promise((resolve) => {
    const script = join(process.cwd(), "scripts", "trial-account.py");
    let home: string;
    try {
      home = dashboardHome();
    } catch (err) {
      // Fail closed: no helper spawn, no account touched anywhere.
      resolve({ ok: false, error: err instanceof Error ? err.message : "خدمة الحسابات التجريبية غير مهيأة لهذه النسخة من التطبيق" });
      return;
    }
    const child = spawn("python3", [script], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, TRIAL_DASHBOARD_HOME: home },
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      resolve({ ok: false, error: "helper timeout" });
    }, 30_000);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ ok: false, error: "helper spawn failed" });
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout) as HelperResult;
        resolve({ ok: parsed.ok === true, error: parsed.ok ? "" : String(parsed.error || "helper error") });
      } catch {
        resolve({ ok: false, error: stderr.slice(0, 200) || "helper bad output" });
      }
    });
    try {
      child.stdin.write(JSON.stringify(payload));
      child.stdin.end();
    } catch {
      clearTimeout(timer);
      resolve({ ok: false, error: "helper stdin failed" });
    }
  });
}

export interface IssuedTrial {
  username: string;
  code: string;
  expiresAt: number;
}

/** Admin-only: create the dashboard trial account + code record.
 *  Returns the plaintext code ONCE — the caller (admin UI) must show
 *  it once; it is never stored and never returned again. */
export async function issueTrial(
  issuedBy: string,
  expiresHours = 24,
): Promise<IssuedTrial> {
  await ensureTrialTables();
  const ttl = Math.min(72, Math.max(1, Math.floor(expiresHours) || 24)) * 3600_000;
  const expiresAt = Date.now() + ttl;
  for (let attempt = 0; attempt < 3; attempt++) {
    const username = generateUsername();
    const code = generateCode();
    const created = await runAccountHelper({
      action: "create",
      username,
      email: `${username}@trial.invalid`,
      display_name: username,
      password: code,
    });
    if (!created.ok) {
      if (/already exists/i.test(created.error)) continue;
      throw new Error(`trial account creation failed: ${created.error}`);
    }
    try {
      await db.$executeRaw`INSERT INTO "TrialCode"
        ("username","codeHash","issuedBy","issuedAt","expiresAt")
        VALUES (${username}, ${hashCode(code)}, ${issuedBy}, ${Date.now()}, ${expiresAt})`;
    } catch {
      // Never leave an orphan dashboard account behind a missing row.
      await runAccountHelper({ action: "delete", username }).catch(() => undefined);
      throw new Error("trial code record insert failed");
    }
    return { username, code, expiresAt };
  }
  throw new Error("trial username collision, retry");
}

export async function revokeTrial(username: string, revokedBy: string): Promise<boolean> {
  await ensureTrialTables();
  const rows = (await db.$queryRaw`SELECT "username" FROM "TrialCode" WHERE "username" = ${username}`) as Array<{
    username: string;
  }>;
  if (rows.length === 0) return false;
  // Best effort: the code row is revoked regardless; account deletion
  // failure is reported to the caller via the returned flag below.
  const deleted = await runAccountHelper({ action: "delete", username });
  await db.$executeRaw`UPDATE "TrialCode" SET "revokedAt" = ${Date.now()}, "revokedBy" = ${revokedBy} WHERE "username" = ${username}`;
  return deleted.ok;
}

export interface TrialCodeMeta {
  username: string;
  issuedBy: string;
  issuedAt: number;
  expiresAt: number;
  usedAt: number | null;
  revokedAt: number | null;
}

export async function listTrialCodes(): Promise<TrialCodeMeta[]> {
  await ensureTrialTables();
  const rows = (await db.$queryRaw`SELECT "username","issuedBy",
    CAST("issuedAt" AS TEXT) AS "issuedAt", CAST("expiresAt" AS TEXT) AS "expiresAt",
    CAST("usedAt" AS TEXT) AS "usedAt", CAST("revokedAt" AS TEXT) AS "revokedAt"
    FROM "TrialCode" ORDER BY "issuedAt" DESC LIMIT 100`) as Array<Record<string, unknown>>;
  // Prisma raw rows can carry SQLite INTEGERs as BigInt, which JSON
  // cannot serialize (500). Coerce every timestamp to a plain number.
  return rows.map((r) => ({
    username: String(r.username),
    issuedBy: String(r.issuedBy),
    issuedAt: Number(r.issuedAt),
    expiresAt: Number(r.expiresAt),
    usedAt: r.usedAt === null || r.usedAt === undefined ? null : Number(r.usedAt),
    revokedAt: r.revokedAt === null || r.revokedAt === undefined ? null : Number(r.revokedAt),
  }));
}

export interface RedeemResult {
  ok: boolean;
  status: number;
  setCookies: string[];
}

/**
 * Consume a code (single-use, expiring) and mint the real dashboard
 * session for it. The code row is consumed BEFORE the dashboard call
 * (fail-closed: a failed dashboard login does not resurrect the code;
 * the admin issues a fresh one). Dashboard failures surface as their
 * own status; a consumed-but-invalid code is a generic 401 (no oracle
 * distinguishing used/expired/unknown).
 */
export async function redeemTrial(
  username: string,
  code: string,
  ip: string | null,
): Promise<RedeemResult> {
  await ensureTrialTables();
  const now = Date.now();
  // Prisma $executeRaw returns the affected-row count for UPDATE.
  const changed = await db.$executeRaw`UPDATE "TrialCode"
    SET "usedAt" = ${now}, "usedIp" = ${ip}
    WHERE "username" = ${username}
      AND "codeHash" = ${hashCode(code)}
      AND "usedAt" IS NULL AND "revokedAt" IS NULL AND "expiresAt" > ${now}`;
  if (changed !== 1) return { ok: false, status: 401, setCookies: [] };
  let upstream: Response;
  try {
    upstream = await fetch(`${dashboardBase()}/auth/password-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "selena_users", username, password: code, next: "/" }),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, status: 502, setCookies: [] };
  }
  const h = upstream.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
  if (!upstream.ok) return { ok: false, status: upstream.status === 429 ? 429 : 401, setCookies: [] };
  return { ok: true, status: 200, setCookies };
}
