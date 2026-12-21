import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// V36-2c — استخدام الحساب من الداتابيز المحلية الحقيقية (CreditUsage)
// بديل صادق عن dashboard /api/account/usage: بنجمع صفوف الاستهلاك
// الفعلية (executed/succeeded) للمستخدم في نافذة ٧ أيام بتوقيت
// القاهرة (نفس نافذة الحصص في credits.ts). التوكنز مفيش تعقب ليها
// محليًا → بتظهر 0/«غير متاح» بأمانة (مفيش أرقام متلفة).
// ═══════════════════════════════════════════════════════════════════

const AR_DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

/** نافذة يوم القاهرة (نفس منطق credits.ts) */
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
  const uid = String(ownerFilterUserId(user));

  try {
    const now = new Date();
    const weekStart = cairoDayStart(6, now); // 7 أيام (اليوم + ٦ قبله)

    const rows = await db.creditUsage.findMany({
      where: { userId: uid, createdAt: { gte: weekStart } },
      select: { action: true, status: true, latencyMs: true, createdAt: true },
    });

    // الصفوف المنفذة فعليًا (اللي اتحسبت) — المرفوضة/الفاشلة مش استهلاك
    const counted = rows.filter((r) => r.status === "executed" || r.status === "succeeded");

    // تجميع يومي (٠ = النهاردة … ٦ = أقدم يوم) — مفتاح اليوم بتوقيت القاهرة
    const dayBuckets: { calls: number; lat: number[] }[] = Array.from({ length: 7 }, () => ({ calls: 0, lat: [] }));
    for (const r of counted) {
      const shifted = new Date(r.createdAt.getTime() + 3 * 3600_000);
      const dayIdx = Math.floor(
        (Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
          (cairoDayStart(0, now).getTime() + 3 * 3600_000)) / 86400000
      );
      if (dayIdx <= 0 && dayIdx > -7) {
        dayBuckets[6 + dayIdx].calls += 1;
        if (typeof r.latencyMs === "number") dayBuckets[6 + dayIdx].lat.push(r.latencyMs);
      }
    }

    // أيام الأسبوع بالأسماء العربية (الأقدم على الشمال)
    const days = dayBuckets.map((b, i) => {
      const d = new Date(cairoDayStart(6 - i, now).getTime() + 3 * 3600_000);
      return {
        dayAr: AR_DAYS[d.getUTCDay()],
        cost: b.calls, // كريدت لكل محاولة منفذة = ١ (عقد المحاسبة المحلي)
        tokens: 0, // التعقب المحلي مفيهوش توكنز — 0 صادقة
        calls: b.calls,
      };
    });

    // تجميع حسب نوع الفعل (أقرب محلي صادق «للموديلات»)
    const byAction = new Map<string, { requests: number; lat: number[] }>();
    for (const r of counted) {
      const key = r.action || "other";
      const cur = byAction.get(key) ?? { requests: 0, lat: [] };
      cur.requests += 1;
      if (typeof r.latencyMs === "number") cur.lat.push(r.latencyMs);
      byAction.set(key, cur);
    }
    const totalCalls = counted.length;
    const models = Array.from(byAction.entries())
      .map(([action, v]) => ({
        model: action, // نوع الاستخدام الفعلي (chat/search/vision/…)
        requests: v.requests,
        tokens: 0, // مفيش تعقب توكنز محليًا
        avgLatencyMs: v.lat.length ? Math.round(v.lat.reduce((a, b) => a + b, 0) / v.lat.length) : 0,
        cost: v.requests,
        share: totalCalls ? Math.round((v.requests / totalCalls) * 100) : 0,
      }))
      .sort((a, b) => b.requests - a.requests);

    const allLat = counted.map((r) => r.latencyMs).filter((n): n is number => typeof n === "number");

    return NextResponse.json({
      source: "local",
      balance: typeof user.credits === "number" ? user.credits : null,
      weekTotal: { cost: totalCalls, tokens: 0, calls: totalCalls },
      days,
      models,
      totalRequests: totalCalls,
      totalTokens: 0,
      avgLatencyMs: allLat.length ? Math.round(allLat.reduce((a, b) => a + b, 0) / allLat.length) : null,
      totalCost: totalCalls,
      generatedAt: now.toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر تجميع الاستخدام", detail: (err as Error).message } },
      { status: 500 }
    );
  }
}
