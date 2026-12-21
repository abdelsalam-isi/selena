// GET /api/v1/usage — استهلاك المستخدم (نفس بيانات صفحة الحساب والاستهلاك)
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "usage");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const days = Math.min(Math.max(Number(req.nextUrl.searchParams.get("days")) || 7, 1), 90);
  const since = new Date(Date.now() - days * 86400000);

  const [byAction, byStatus, total] = await Promise.all([
    db.creditUsage.groupBy({
      by: ["action"],
      where: { userId: uid, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.creditUsage.groupBy({
      by: ["status"],
      where: { userId: uid, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.creditUsage.count({ where: { userId: uid, createdAt: { gte: since } } }),
  ]);

  return NextResponse.json(
    {
      periodDays: days,
      total,
      byAction: byAction.map((r) => ({ action: r.action, count: r._count._all })),
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      plan: auth.caller.user.plan,
      credits: auth.caller.user.credits,
      usesLeft: auth.caller.user.usesLeft,
      dailyLeft: auth.caller.user.dailyLeft,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
