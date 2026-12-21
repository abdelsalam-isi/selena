// GET /api/v1/tasks — المهام المجدولة للمستخدم (معزولة بالملكية)
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "tasks");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const tasks = await db.scheduledTask.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true, name: true, prompt: true, mode: true,
      scheduleKind: true, intervalMinutes: true, atTime: true, atDays: true,
      enabled: true, lastRunAt: true, lastStatus: true, nextRunAt: true,
      runCount: true, createdAt: true,
    },
  });
  return NextResponse.json(
    { tasks, total: tasks.length },
    { headers: { "Cache-Control": "no-store" } }
  );
}
