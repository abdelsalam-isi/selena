import { NextRequest, NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";
const KEY = "models.smartRotation";
const DEFAULTS = { enabled: true, preferredModel: null as string | null, excludedIds: [] as string[] };

async function readSettings() {
  const row = await db.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row?.value) return DEFAULTS;
  try {
    const raw = JSON.parse(row.value) as Record<string, unknown>;
    return {
      enabled: raw.enabled !== false,
      preferredModel: typeof raw.preferredModel === "string" ? raw.preferredModel : null,
      excludedIds: Array.isArray(raw.excludedIds) ? raw.excludedIds.filter((x): x is string => typeof x === "string").slice(0, 500) : [],
    };
  } catch {
    return DEFAULTS;
  }
}

function effectiveRotationChain(settings: typeof DEFAULTS) {
  try {
    const p = join(homedir(), ".hermes", "free-rotation-chain.json");
    const doc = JSON.parse(readFileSync(p, "utf-8")) as { chain?: { id?: string; live?: boolean }[]; liveCount?: number };
    const entries = Array.isArray(doc.chain) ? doc.chain : [];
    const hasHealth = Number(doc.liveCount) > 0 && entries.some((e) => typeof e.live === "boolean");
    let ids = entries.filter((e) => !hasHealth || e.live === true).map((e) => String(e.id ?? "")).filter(Boolean);
    const excluded = new Set(settings.excludedIds);
    ids = ids.filter((id) => !excluded.has(id));
    if (settings.preferredModel && ids.includes(settings.preferredModel)) {
      ids = [settings.preferredModel, ...ids.filter((id) => id !== settings.preferredModel)];
    }
    return ids;
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "إعداد التدوير الذكي للمالك بس" } }, { status: 403 });
  }
  const settings = await readSettings();
  return NextResponse.json({ ...settings, rotationChain: effectiveRotationChain(settings) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "إعداد التدوير الذكي للمالك بس" } }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: { code: 400, message: "بيانات الإعداد مش سليمة" } }, { status: 400 });
  }
  const current = await readSettings();
  const b = body as Record<string, unknown>;
  const next = {
    enabled: typeof b.enabled === "boolean" ? b.enabled : current.enabled,
    preferredModel: b.preferredModel === null ? null : typeof b.preferredModel === "string" ? b.preferredModel.slice(0, 240) : current.preferredModel,
    excludedIds: Array.isArray(b.excludedIds)
      ? [...new Set(b.excludedIds.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 240)))].slice(0, 500)
      : current.excludedIds,
  };
  const value = JSON.stringify(next);
  await db.setting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return NextResponse.json({ ok: true, ...next, rotationChain: effectiveRotationChain(next) }, { headers: { "Cache-Control": "no-store" } });
}
