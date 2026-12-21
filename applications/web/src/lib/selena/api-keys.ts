// ═══════════════════════════════════════════════════════════════════
// API-SERVER — نواة مفاتيح الـAPI الرسمية لسيلينا (2026-10-17).
//
// المبدأ الحاكم (أمر المالك): المفتاح امتداد لحساب المستخدم —
// لا يرفع أي صلاحية فوق صلاحيات صاحبه: الباقة تحكم الموديلات،
// والرصيد/الحصص تحكم الاستهلاك، والعزل يحكم الملفات والذاكرة
// والجلسات. الـscopes تقصر السطح فقط (ما يستطيع المفتاح لمسه).
//
// التوليد: sk-selena-v1-<32B base62> — يظهر كاملًا مرة واحدة عند
// الإنشاء ثم يُخزن SHA-256 فقط. prefix (أول 12 حرف) للتعريف الآمن
// في القوائم والسجلات.
// ═══════════════════════════════════════════════════════════════════
import { createHash, randomBytes } from "crypto";
import { db } from "@/lib/db";
import { isProdBackend } from "./llm";

// ─── Scopes — سطح المفتاح (يُقيّد ولا يُوسّع أبدًا) ───────────────────
export const API_SCOPES = [
  "chat", // محادثة (أدوار كاملة + streaming)
  "sessions", // إدارة الجلسات (قائمة/تفاصيل/رسائل/ضغط)
  "models", // كتالوج الموديلات المسموحة للباقة
  "conversations", // محادثات واجهة سيلينا (Prisma) للقراءة
  "files", // ملفات المستخدم (رفع/قائمة/تنزيل)
  "memory", // ذاكرة المستخدم
  "usage", // استهلاك المستخدم
  "subscriptions", // باقة المستخدم وصلاحياتها
  "subagents", // الوكلاء الفرعيون (قائمة/توجيه/إيقاف)
  "tasks", // المهام المجدولة
  "voice", // تحويل كلام لنص (STT)
  "vision", // تحليل الصور
  "mcp", // خادم MCB/MCP (اكتشاف الأدوات)
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const SCOPE_DESCRIPTIONS: Record<ApiScope, string> = {
  chat: "تشغيل أدوار المحادثة (مع streaming اختياري)",
  sessions: "قائمة الجلسات وتفاصيلها ورسائلها وضغطها",
  models: "كتالوج الموديلات المتاحة لباقة المستخدم",
  conversations: "قراءة محادثات واجهة سيلينا ورسائلها",
  files: "رفع وملفات المستخدم وقائمة وتنزيل",
  memory: "ذاكرة المستخدم (إضافة/قراءة/حذف)",
  usage: "استهلاك المستخدم وإحصاءاته",
  subscriptions: "الباقة الحالية والصلاحيات الممنوحة",
  subagents: "الوكلاء الفرعيون: القائمة والتوجيه والإيقاف",
  tasks: "المهام المجدولة ونتائجها",
  voice: "تحويل الكلام إلى نص (STT)",
  vision: "تحليل الصور والوسائط",
  mcp: "بروتوكول MCB/MCP لاكتشاف قدرات سيلينا كأدوات",
};

export function isValidScope(s: string): s is ApiScope {
  return (API_SCOPES as readonly string[]).includes(s);
}

// ─── توليد وتجزئة المفاتيح ────────────────────────────────────────────
const KEY_PREFIX = "sk-selena-v1-";
const BODY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function base62(bytes: Buffer, len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += BODY_ALPHABET[bytes[i] % BODY_ALPHABET.length];
  }
  return out;
}

export function generateApiKey(): { key: string; prefix: string; keyHash: string } {
  const body = base62(randomBytes(48), 43);
  const key = `${KEY_PREFIX}${body}`;
  return { key, prefix: key.slice(0, 15), keyHash: hashApiKey(key) };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function isApiKeyShape(token: string): boolean {
  return typeof token === "string" && token.startsWith(KEY_PREFIX) && token.length === KEY_PREFIX.length + 43;
}

export function parseScopes(csv: string | null | undefined): ApiScope[] {
  if (!csv) return [];
  return csv.split(",").map((s) => s.trim()).filter((s): s is ApiScope => isValidScope(s));
}

// ─── CRUD (المالك = مستخدم الجلسة الحالية) ────────────────────────────
export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  appName: string | null;
  status: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  requestCount: number;
}

function toRow(k: {
  id: string; name: string; prefix: string; scopes: string; appName: string | null;
  status: string; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null;
  expiresAt: Date | null; requestCount: number;
}): ApiKeyRow {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: parseScopes(k.scopes),
    appName: k.appName,
    status: k.status,
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
    revokedAt: k.revokedAt ? k.revokedAt.toISOString() : null,
    expiresAt: k.expiresAt ? k.expiresAt.toISOString() : null,
    requestCount: k.requestCount,
  };
}

export async function listApiKeys(userId: string): Promise<ApiKeyRow[]> {
  const rows = await db.apiKey.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(toRow);
}

// تسجيل حدث تدقيق بدون كسر الطلب — الفشل بيتسجل في الجورنال (مش swallow صامت).
function auditEvent(data: { apiKeyId: string; event: string; ip?: string | null; endpoint?: string | null; detail?: string | null }): Promise<void> {
  return db.apiKeyEvent
    .create({
      data: {
        apiKeyId: data.apiKeyId,
        event: data.event,
        ip: data.ip?.slice(0, 64) ?? null,
        endpoint: data.endpoint?.slice(0, 120) ?? null,
        detail: data.detail?.slice(0, 200) ?? null,
      },
    })
    .then(() => undefined)
    .catch((err: unknown) => {
      console.error("[api-keys] ApiKeyEvent write failed:", data.event, data.apiKeyId, (err as Error)?.message ?? err);
    });
}

export async function createApiKey(
  userId: string,
  opts: { name: string; scopes: ApiScope[]; appName?: string | null; expiresInDays?: number | null }
): Promise<{ row: ApiKeyRow; key: string }> {
  const { key, prefix, keyHash } = generateApiKey();
  const scopes = opts.scopes.length ? opts.scopes : (["chat", "models", "usage"] as ApiScope[]);
  // صلاحية اختيارية (1-365 يوم) — null = بدون انتهاء
  const days =
    typeof opts.expiresInDays === "number" && Number.isFinite(opts.expiresInDays) && opts.expiresInDays >= 1 && opts.expiresInDays <= 365
      ? Math.floor(opts.expiresInDays)
      : null;
  const row = await db.apiKey.create({
    data: {
      userId,
      name: opts.name.slice(0, 80) || "مفتاح API",
      prefix,
      keyHash,
      scopes: scopes.join(","),
      appName: opts.appName ? String(opts.appName).slice(0, 80) : null,
      status: "active",
      expiresAt: days ? new Date(Date.now() + days * 86400000) : null,
    },
  });
  await auditEvent({ apiKeyId: row.id, event: "created", detail: `scopes=${scopes.join(",")}${days ? ` expires=${days}d` : ""}` });
  return { row: toRow(row), key };
}

/** تدوير مفتاح: مفتاح جديد بنفس الاسم والscopes (سر جديد) + إلغاء القديم ذريًا. */
export async function rotateApiKey(
  userId: string,
  keyId: string,
  opts: { expiresInDays?: number | null } = {}
): Promise<{ row: ApiKeyRow; key: string; oldId: string } | null> {
  const old = await db.apiKey.findFirst({ where: { id: keyId, userId } });
  if (!old || old.status !== "active") return null;
  const { key, prefix, keyHash } = generateApiKey();
  const days =
    typeof opts.expiresInDays === "number" && Number.isFinite(opts.expiresInDays) && opts.expiresInDays >= 1 && opts.expiresInDays <= 365
      ? Math.floor(opts.expiresInDays)
      : null;
  // بدون expiresInDays صريح: نورتث نافذة انتهاء المفتاح القديم (أو بدون انتهاء)
  const expiresAt = days ? new Date(Date.now() + days * 86400000) : old.expiresAt;
  const row = await db.$transaction(async (tx) => {
    const createdRow = await tx.apiKey.create({
      data: {
        userId,
        name: old.name,
        prefix,
        keyHash,
        scopes: old.scopes,
        appName: old.appName,
        status: "active",
        expiresAt,
      },
    });
    await tx.apiKey.update({
      where: { id: keyId },
      data: { status: "revoked", revokedAt: new Date() },
    });
    return createdRow;
  });
  await auditEvent({ apiKeyId: row.id, event: "created", detail: `rotated from ${old.prefix}` });
  await auditEvent({ apiKeyId: keyId, event: "revoked", detail: `rotated into ${prefix}` });
  return { row: toRow(row), key, oldId: keyId };
}

export async function revokeApiKey(userId: string, keyId: string): Promise<boolean> {
  const row = await db.apiKey.findFirst({ where: { id: keyId, userId } });
  if (!row || row.status === "revoked") return !!row;
  await db.apiKey.update({
    where: { id: keyId },
    data: { status: "revoked", revokedAt: new Date() },
  });
  await auditEvent({ apiKeyId: keyId, event: "revoked" });
  return true;
}

// ─── التحقق من مفتاح وارد (Bearer) ───────────────────────────────────
export interface ApiKeyPrincipal {
  keyId: string;
  userId: string;
  scopes: ApiScope[];
  appName: string | null;
  prefix: string;
}

export type ApiKeyVerifyResult =
  | { ok: true; principal: ApiKeyPrincipal }
  | { ok: false; reason: "shape" | "not_found" | "revoked" | "expired" };

/**
 * التحقق مع سبب الرفض (للتمييز بين ملغي/منتهي عند الرد 401).
 * المنتهي بيتسجل denied_auth للتدقيق — الرفض فوري fail-closed.
 */
export async function verifyApiKeyDetailed(token: string): Promise<ApiKeyVerifyResult> {
  if (!isApiKeyShape(token)) return { ok: false, reason: "shape" };
  const keyHash = hashApiKey(token);
  let row: {
    id: string; userId: string; scopes: string; appName: string | null;
    prefix: string; status: string; expiresAt: Date | null;
  } | null;
  try {
    row = await db.apiKey.findUnique({ where: { keyHash } });
  } catch (err) {
    console.error("[api-keys] ApiKey lookup failed:", (err as Error)?.message ?? err);
    return { ok: false, reason: "not_found" };
  }
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "active") return { ok: false, reason: "revoked" };
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    await auditEvent({ apiKeyId: row.id, event: "denied_auth", detail: "expired" });
    return { ok: false, reason: "expired" };
  }
  return {
    ok: true,
    principal: {
      keyId: row.id,
      userId: row.userId,
      scopes: parseScopes(row.scopes),
      appName: row.appName,
      prefix: row.prefix,
    },
  };
}

/**
 * التحقق داخل طبقة الويب نفسها (Prisma): hash المفتاح → الصف النشط
 * غير المنتهي. في الإنتاج، سَكّ الجلسة يتم عبر بلاجن هيرمس
 * selena-apikeys (نفس الجدول هنا — القراءة المباشرة read-only
 * من مسار البلاجن).
 */
export async function verifyApiKeyLocally(token: string): Promise<ApiKeyPrincipal | null> {
  const verdict = await verifyApiKeyDetailed(token);
  return verdict.ok ? verdict.principal : null;
}

/** تسجيل استخدام (fire-and-forget — لا يفشل الطلب، والفشل بيتسجل في الجورنال). */
export async function recordKeyUse(keyId: string, endpoint: string, event = "used"): Promise<void> {
  try {
    await db.apiKey.update({
      where: { id: keyId },
      data: { lastUsedAt: new Date(), requestCount: { increment: 1 } },
    });
  } catch (err) {
    console.error("[api-keys] recordKeyUse: ApiKey update failed:", keyId, (err as Error)?.message ?? err);
  }
  await auditEvent({ apiKeyId: keyId, event, endpoint });
}

/** تسجيل حدث مرفوض (نطاق/معدل) للتدقيق. */
export async function recordKeyEvent(
  keyId: string | null,
  event: string,
  ip: string | null,
  endpoint: string | null
): Promise<void> {
  if (!keyId) return;
  await auditEvent({ apiKeyId: keyId, event, ip, endpoint });
}
