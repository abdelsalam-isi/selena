import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// V36-2c — ذاكرة الحساب من الداتابيز المحلية الحقيقية (MemoryNote).
// الملاحظات دي بيكتبها الوكيل فعليًا بأداة memory_save أثناء الشات
// (V32) — وبتتُحقن في السياق كل دور. الصفحة بتعرض نفس الصفوف:
// عزل كامل لكل مستخدم. مفيش أي ذاكرة وهمية.
// ═══════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = String(ownerFilterUserId(user));

  try {
    const rows = await db.memoryNote.findMany({
      where: { userId: uid },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    const entries = rows.map((r) => ({
      key: r.topic?.trim() || "ملاحظة",
      value: r.content,
      scope: r.origin === "user" ? "طلب صريح" : "الوكيل",
      updated: r.createdAt.toISOString(),
    }));

    const now = new Date();
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 3 * 3600_000);
    const weekStart = new Date(todayStart.getTime() - 6 * 86400000);
    const updatedToday = rows.filter((r) => r.createdAt >= todayStart).length;
    const learnedThisWeek = rows.filter((r) => r.createdAt >= weekStart).length;
    const uniqueKeys = new Set(entries.map((e) => e.key)).size;

    return NextResponse.json({
      source: "local",
      total: rows.length,
      stats: {
        entries: rows.length,
        keys: uniqueKeys,
        sessions: null, // مفيش تعقب جلسات منفصلة للذاكرة محليًا — صادق
        updatedToday,
        lastUpdate: rows[0]?.createdAt.toISOString() ?? null,
      },
      // شكل صفحة الذاكرة (entries) + شكل صفحة التعلم (memories)
      entries,
      memories: entries.map((e) => ({
        key: e.key,
        value: e.value,
        when: e.updated,
        source: e.scope,
      })),
      items: rows.length,
      learnedThisWeek,
      // مفيش «قدرات» بعدّاد محلي — بتظهر «—» بأمانة (مش أشرطة وهمية)
      generatedAt: now.toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 500, message: "تعذر تحميل الذاكرة", detail: (err as Error).message } },
      { status: 500 }
    );
  }
}
