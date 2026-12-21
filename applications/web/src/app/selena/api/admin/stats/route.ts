import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// V36-2c — إحصائيات الأدمن من الداتابيز المحلية الحقيقية:
// جلسات/رسائل/مهام/طلبات دفع + نشاط ٧ أيام + أحدث الجلسات.
// أدمن فقط (403 لغير الأدمن). مفيش أرقام متلفة — الناقص = null.
// الإيراد من PaymentOrder المعتمدة فعليًا (status=approved).
// ═══════════════════════════════════════════════════════════════════

const AR_DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function cairoDayStart(offsetDays: number, now = new Date()): Date {
  const shifted = new Date(now.getTime() + 3 * 3600_000);
  const cairoMidnightUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(cairoMidnightUtc - 3 * 3600_000 - offsetDays * 24 * 3600_000);
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "الإحصائيات دي للإدارة بس" } }, { status: 403 });
  }

  try {
    const now = new Date();
    const weekStart = cairoDayStart(6, now);

    const [sessions, messages, tasks, orders, approvedOrders, weekMessages, weekSessions, recentSessions] =
      await Promise.all([
        db.chatSession.count(),
        db.message.count(),
        db.task.count(),
        db.paymentOrder.count(),
        db.paymentOrder.findMany({
          where: { status: "approved" },
          select: { amountEgp: true },
        }),
        db.message.findMany({
          where: { createdAt: { gte: weekStart } },
          select: { createdAt: true },
        }),
        db.chatSession.findMany({
          where: { createdAt: { gte: weekStart } },
          select: { createdAt: true, userId: true, title: true, mode: true },
        }),
        db.chatSession.findMany({
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, title: true, userId: true, mode: true, createdAt: true },
        }),
      ]);

    // النشاط اليومي (٧ أيام) — مفتاح اليوم بتوقيت القاهرة
    const msgBuckets = new Array(7).fill(0);
    for (const m of weekMessages) {
      const shifted = new Date(m.createdAt.getTime() + 3 * 3600_000);
      const dayIdx = Math.floor(
        (Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
          (cairoDayStart(0, now).getTime() + 3 * 3600_000)) / 86400000
      );
      if (dayIdx <= 0 && dayIdx > -7) msgBuckets[6 + dayIdx] += 1;
    }
    const sesBuckets = new Array(7).fill(0);
    for (const s of weekSessions) {
      const shifted = new Date(s.createdAt.getTime() + 3 * 3600_000);
      const dayIdx = Math.floor(
        (Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
          (cairoDayStart(0, now).getTime() + 3 * 3600_000)) / 86400000
      );
      if (dayIdx <= 0 && dayIdx > -7) sesBuckets[6 + dayIdx] += 1;
    }
    const days = msgBuckets.map((messagesInDay, i) => {
      const d = new Date(cairoDayStart(6 - i, now).getTime() + 3 * 3600_000);
      return {
        iso: d.toISOString().slice(0, 10),
        weekday: AR_DAYS[d.getUTCDay()],
        messages: messagesInDay,
        sessions: sesBuckets[i],
      };
    });

    // مستخدمون فعليون: المعرفات المميزة في الجلسات + الإعدادات
    const distinctSessionUsers = await db.chatSession.findMany({
      select: { userId: true },
      distinct: ["userId"],
    });
    const settingsUsers = await db.userSettings.findMany({ select: { id: true } });
    const knownUsers = new Set<string>();
    for (const s of distinctSessionUsers) if (s.userId) knownUsers.add(s.userId);
    for (const s of settingsUsers) knownUsers.add(s.id);
    const usersCount = knownUsers.size || null; // صادق: لو مفيش هويات مسجلة = غير متاح

    const revenue = approvedOrders.reduce(
      (a, o) => a + (typeof o.amountEgp === "number" ? o.amountEgp : 0),
      0
    );

    const signups = recentSessions.map((s) => ({
      name: s.title?.slice(0, 60) || "جلسة بلا عنوان",
      email: s.userId ?? "—",
      plan: s.mode === "work" ? "شغل" : "شات",
      at: s.createdAt.toISOString(),
    }));

    return NextResponse.json({
      source: "local",
      users: usersCount,
      newUsers: weekSessions.length > 0 ? new Set(weekSessions.map((s) => s.userId ?? "anon")).size : 0,
      sessions,
      messages,
      tasks,
      orders,
      revenue,
      days,
      signups,
      generatedAt: now.toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر تجميع الإحصائيات", detail: (err as Error).message } },
      { status: 500 }
    );
  }
}
