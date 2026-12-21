// Phase 1 (selena-webapp-merge) — /api/ui-preferences, implemented in Selena.
//
// The dashboard (:8000) has NO /api/ui-preferences route (404), but the
// shell hydrates its shared UI preferences from it at boot and polls it
// every 10s. This route implements the donor contract (UiPreferencesSnapshot
// {exists, generation, revision, values}) backed by a per-user row in the
// CANDIDATE's custom.db (raw SQL table `webapp_ui_prefs`, keyed by the
// session user id from resolveUser — never by a profile name). A fresh user
// gets {exists:false, revision:0, values:{}} and boots on their local
// cache, exactly as the donor boot does when the store is absent; the first
// PATCH creates the store. No secret, no profile, no cross-user read: the
// row key is the authenticated user id and the query is parameterised.
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Snapshot = {
  exists: boolean;
  generation?: string;
  revision: number;
  values: Record<string, string>;
};

const DDL = `CREATE TABLE IF NOT EXISTS "webapp_ui_prefs" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "values" TEXT NOT NULL DEFAULT '{}',
  "revision" INTEGER NOT NULL DEFAULT 0,
  "generation" TEXT NOT NULL
)`;

let ensured = false;
async function ensureTable(): Promise<void> {
  if (ensured) return;
  await db.$executeRawUnsafe(DDL);
  ensured = true;
}

async function readRow(
  userId: string
): Promise<{ generation: string; revision: number; values: Record<string, string> } | null> {
  const rows = (await db.$queryRaw<Array<{ generation: string; revision: number; values: string }>>`
    SELECT "values", "revision", "generation" FROM "webapp_ui_prefs" WHERE "userId" = ${userId} LIMIT 1
  `) as Array<{ generation: string; revision: number; values: string }>;
  if (!rows.length) return null;
  let values: Record<string, string> = {};
  try {
    const parsed: unknown = JSON.parse(rows[0].values);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      values = parsed as Record<string, string>;
    }
  } catch {
    values = {};
  }
  return { generation: rows[0].generation, revision: rows[0].revision, values };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const user = await resolveUser(req);
  if (!user.authenticated || !user.userId) {
    return NextResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }
  try {
    await ensureTable();
    const row = await readRow(user.userId);
    const snap: Snapshot = row
      ? { exists: true, generation: row.generation, revision: row.revision, values: row.values }
      : { exists: false, revision: 0, values: {} };
    return NextResponse.json(snap);
  } catch {
    return NextResponse.json({ detail: "Preferences store unavailable" }, { status: 502 });
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const user = await resolveUser(req);
  if (!user.authenticated || !user.userId) {
    return NextResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }
  const payload = (await req.json().catch(() => null)) as {
    values?: Record<string, null | string>;
  } | null;
  const incoming = payload?.values;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    return NextResponse.json({ detail: "values object required" }, { status: 400 });
  }
  try {
    await ensureTable();
    const row = await readRow(user.userId);
    const values: Record<string, string> = { ...(row?.values ?? {}) };
    for (const [key, value] of Object.entries(incoming)) {
      if (typeof key !== "string" || key.length > 200) continue;
      if (value === null) delete values[key];
      else if (typeof value === "string" && value.length <= 100_000) values[key] = value;
    }
    const generation = row?.generation ?? randomUUID();
    const revision = (row?.revision ?? 0) + 1;
    const valuesJson = JSON.stringify(values);
    await db.$executeRaw`
      INSERT INTO "webapp_ui_prefs" ("userId", "values", "revision", "generation")
      VALUES (${user.userId}, ${valuesJson}, ${revision}, ${generation})
      ON CONFLICT("userId") DO UPDATE SET "values" = excluded."values",
      "revision" = excluded."revision", "generation" = excluded."generation"
    `;
    const snap: Snapshot = { exists: true, generation, revision, values };
    return NextResponse.json(snap);
  } catch {
    return NextResponse.json({ detail: "Preferences store unavailable" }, { status: 502 });
  }
}
