// ═══════════════════════════════════════════════════════════════════
// إعلان العرض — تخزين إضافي فقط (ADDITIVE ONLY)، على نمط survey-db.ts.
// لا يُعدَّل أي جدول موجود ولا يُشغَّل prisma db push/migrate أبدًا.
// الجداول تُنشأ بـ CREATE TABLE IF NOT EXISTS عند أول استدعاء، وكل
// القيم تُمرَّر كمعاملات (لا سلاسل SQL مبنية من مدخلات المستخدم).
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// ── الجداول ──
// • AnnouncementSnooze: تأجيل المستخدم الواحد لهذا الإعلان (userId +
//   announcementId مفتاح) — يصمد أمام إعادة التشغيل والأجهزة (خادمي).
// • AnnouncementDecision: قبول/رفض نهائي (accepted/dismissed).
// • AnnouncementImpression: سجل ظهور البطاقة الفعلي، منزوع التكرار
//   لكل مستخدم في اليوم الواحد (مثل SurveyImpression).
// ── عدّاد أول ٢٠ (DELTA 2026-11-15 — موصول مباشرة بالفوترة) ──
// getSlotsRemaining() يسأل selena-billing مباشرة: GET /offer-50 عبر
// gatewayCall("billing", ...) — نفس مسار الخادم اللي بتستخدمه صفحة
// الاشتراكات (subscriptions route). لا Setting ولا كاتب وسيط: الفوترة
// هي مالكة العدّاد (المعلَّق + checkout_open + المدفوع يحجز مكانًا،
// والمرفوض يحرّر مكانه). أي فشل يرجع null فتظهر البطاقة بنسخة بلا
// ادّعاء "أول ٢٠" (انظر evaluateAnnouncementGate) — لا يخمّن الكارت
// العدد أبدًا من جهة العميل، ولا يعدّ الطلبات بنفسه.
// ملاحظة: مفتاح Setting `offer.unlimited-20261115.claimed` لم يعد
// يُقرأ — فمفتاح الإيقاف السريع القديم «عيّن claimed = 20» لا يعمل
// بعد هذا التبديل؛ الإيقاف هو الانتهاء أو التراجع عن الكود
// (انظر DEPLOY-ROLLBACK.md).
// ═══════════════════════════════════════════════════════════════════
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { gatewayCall } from "@/lib/selena/gateway";
import {
  ANNOUNCEMENT_ID,
  ANNOUNCEMENT_SLOTS_TOTAL,
  ANNOUNCEMENT_SNOOZE_MS,
} from "./announcement-gate-logic";

const DDL = [
  `CREATE TABLE IF NOT EXISTS "AnnouncementSnooze" (
    "userId" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "snoozedAt" TEXT NOT NULL,
    "snoozeUntil" TEXT NOT NULL,
    PRIMARY KEY ("userId", "announcementId")
  )`,
  `CREATE TABLE IF NOT EXISTS "AnnouncementDecision" (
    "userId" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL,
    PRIMARY KEY ("userId", "announcementId")
  )`,
  `CREATE TABLE IF NOT EXISTS "AnnouncementImpression" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "shownAt" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "day" TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "AnnouncementImpression_user_day_key" ON "AnnouncementImpression"("userId", "announcementId", "day")`,
  `CREATE INDEX IF NOT EXISTS "AnnouncementImpression_user_idx" ON "AnnouncementImpression"("userId", "shownAt")`,
];

let ensured = false;

export async function ensureAnnouncementTables(): Promise<void> {
  if (ensured) return;
  for (const sql of DDL) {
    await db.$executeRawUnsafe(sql);
  }
  ensured = true;
}

export type AnnouncementSnoozeRow = {
  userId: string;
  announcementId: string;
  snoozedAt: string;
  snoozeUntil: string;
};

export async function getAnnouncementSnooze(
  userId: string,
  announcementId: string = ANNOUNCEMENT_ID,
): Promise<AnnouncementSnoozeRow | null> {
  await ensureAnnouncementTables();
  const rows = await db.$queryRawUnsafe<AnnouncementSnoozeRow[]>(
    `SELECT * FROM "AnnouncementSnooze" WHERE "userId" = ? AND "announcementId" = ? LIMIT 1`,
    userId,
    announcementId,
  );
  return rows[0] ?? null;
}

/** "فكرني بعدين" — تأجيل 24 ساعة. المدة ثابتة خادميًا؛ لا يأخذ الجسم مدة. */
export async function snoozeAnnouncement(
  userId: string,
  announcementId: string = ANNOUNCEMENT_ID,
): Promise<AnnouncementSnoozeRow> {
  await ensureAnnouncementTables();
  const now = new Date();
  const until = new Date(now.getTime() + ANNOUNCEMENT_SNOOZE_MS);
  const row: AnnouncementSnoozeRow = {
    userId,
    announcementId,
    snoozedAt: now.toISOString(),
    snoozeUntil: until.toISOString(),
  };
  await db.$executeRawUnsafe(
    `INSERT INTO "AnnouncementSnooze" ("userId","announcementId","snoozedAt","snoozeUntil") VALUES (?,?,?,?)
     ON CONFLICT("userId","announcementId") DO UPDATE SET "snoozedAt"=excluded."snoozedAt", "snoozeUntil"=excluded."snoozeUntil"`,
    row.userId,
    row.announcementId,
    row.snoozedAt,
    row.snoozeUntil,
  );
  return row;
}

export type AnnouncementDecisionRow = {
  userId: string;
  announcementId: string;
  action: "accepted" | "dismissed";
  createdAt: string;
};

export async function getAnnouncementDecision(
  userId: string,
  announcementId: string = ANNOUNCEMENT_ID,
): Promise<AnnouncementDecisionRow | null> {
  await ensureAnnouncementTables();
  const rows = await db.$queryRawUnsafe<AnnouncementDecisionRow[]>(
    `SELECT * FROM "AnnouncementDecision" WHERE "userId" = ? AND "announcementId" = ? LIMIT 1`,
    userId,
    announcementId,
  );
  return rows[0] ?? null;
}

/** القبول أو الرفض نهائي لهذا الإعلان — أول قرار يُحفَظ ولا يُستبدَل. */
export async function recordAnnouncementDecision(args: {
  userId: string;
  announcementId?: string;
  action: "accepted" | "dismissed";
}): Promise<AnnouncementDecisionRow> {
  await ensureAnnouncementTables();
  const announcementId = args.announcementId ?? ANNOUNCEMENT_ID;
  const row: AnnouncementDecisionRow = {
    userId: args.userId,
    announcementId,
    action: args.action,
    createdAt: new Date().toISOString(),
  };
  await db.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "AnnouncementDecision" ("userId","announcementId","action","createdAt") VALUES (?,?,?,?)`,
    row.userId,
    row.announcementId,
    row.action,
    row.createdAt,
  );
  return (await getAnnouncementDecision(args.userId, announcementId)) ?? row;
}

export async function recordAnnouncementImpression(args: {
  userId: string;
  announcementId?: string;
  trigger: string;
}): Promise<boolean> {
  await ensureAnnouncementTables();
  const announcementId = args.announcementId ?? ANNOUNCEMENT_ID;
  const shownAt = new Date().toISOString();
  const clean = (v: string): string => v.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "unknown";
  try {
    await db.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "AnnouncementImpression"
        ("id","userId","announcementId","shownAt","trigger","day") VALUES (?,?,?,?,?,?)`,
      randomUUID(),
      args.userId,
      announcementId,
      shownAt,
      clean(args.trigger),
      shownAt.slice(0, 10),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Remaining first-20 slots — DELTA 2026-11-15 (preferred option):
 * direct billing query. GET /offer-50 on selena-billing returns
 * `offer: { remaining, claimed, cap, active, ... }` — the SAME live
 * counter the subscriptions page and the admin console render, so the
 * card can never disagree with them. No Setting writer exists and none
 * is needed; billing owns the count (pending + checkout_open + paid
 * claim a slot; rejected frees it).
 * Fail-safe: ANY failure (billing unreachable, non-200, malformed
 * payload, non-numeric remaining) returns null — the card then shows
 * WITHOUT the "first 20" claim (copy variant no-slots-claim), never a
 * guessed number. The card itself never counts orders. A 5 s timeout
 * bounds the status poll; the status route already calls
 * ensureAnnouncementTables(), so this function touches no table.
 */
export async function getSlotsRemaining(
  announcementId: string = ANNOUNCEMENT_ID,
): Promise<number | null> {
  if (announcementId !== ANNOUNCEMENT_ID) return null;
  try {
    const res = await gatewayCall("billing", "/offer-50", "GET", undefined, undefined, undefined, 5000);
    if (!res.ok) return null;
    const offer = (res.data as { offer?: unknown } | null)?.offer as
      | { remaining?: unknown }
      | undefined;
    if (!offer || typeof offer.remaining !== "number" || !Number.isFinite(offer.remaining)) return null;
    // Clamp to the card's 0..20 copy range (a staging billing cap
    // override must never render "باقي 25 من ٢٠").
    return Math.max(0, Math.min(ANNOUNCEMENT_SLOTS_TOTAL, Math.floor(offer.remaining)));
  } catch {
    return null;
  }
}
