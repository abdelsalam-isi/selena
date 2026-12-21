// GET /selena/api/announcements/status — هل يظهر إعلان العرض لهذا المستخدم الآن؟
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// السيرفر مصدر الحقيقة الوحيد: المحتوى + الانتهاء + عدّاد أول ٢٠ +
// حالة المستخدم (مدفوع؟ قبِل/رفض؟ مؤجَّل؟). العميل يعرض فقط ما يرجعه.
// يخفي البطاقة عند: باقة مدفوعة، قبول/رفض سابق، تأجيل سارٍ، انتهاء
// العرض (2026-11-18T22:00:00Z)، أو نفاد أول ٢٠. لا يذكر أي رقم هاتف.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { resolveUserPlanId } from "@/lib/selena/plan-quota";
import {
  ANNOUNCEMENT_EXPIRES_AT_MS,
  ANNOUNCEMENT_ID,
  ANNOUNCEMENT_SLOTS_TOTAL,
  evaluateAnnouncementGate,
} from "@/lib/selena/announcement-gate-logic";
import {
  ensureAnnouncementTables,
  getAnnouncementDecision,
  getAnnouncementSnooze,
  getSlotsRemaining,
} from "@/lib/selena/announcement-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  await ensureAnnouncementTables();

  const decision = await getAnnouncementDecision(uid);
  const snooze = await getAnnouncementSnooze(uid);
  const snoozedUntilMs = snooze ? Date.parse(snooze.snoozeUntil) : null;
  const planId = await resolveUserPlanId(uid).catch(() => "free" as const);
  const slotsRemaining = await getSlotsRemaining();

  const verdict = evaluateAnnouncementGate({
    nowMs: Date.now(),
    planId,
    decision: decision ? decision.action : null,
    snoozedUntilMs,
    slotsRemaining,
  });

  return NextResponse.json(
    {
      show: verdict.show,
      reason: verdict.reason,
      announcementId: ANNOUNCEMENT_ID,
      expiresAt: new Date(ANNOUNCEMENT_EXPIRES_AT_MS).toISOString(),
      slotsRemaining,
      slotsTotal: ANNOUNCEMENT_SLOTS_TOTAL,
      slotsKnown: slotsRemaining !== null,
      copyVariant: verdict.copyVariant,
      snoozedUntil: snooze?.snoozeUntil ?? null,
      isPaidPlan: planId !== "free",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
