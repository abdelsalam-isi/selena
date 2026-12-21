import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// POST — إلغاء مهمة. P0.9: auth + ownership قبل أي نداء للسوارم —
// مجهول = 401 · مهمة حد تاني = 404 بدون تسريب.
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  // resolve app uuid → swarm task id (مع ملكية الصف)
  let swarmId = id;
  try {
    const appTask = await db.task.findFirst({ where: { OR: [{ id }, { swarmTaskId: id }] } });
    if (appTask) {
      if (appTask.userId ? appTask.userId !== uid : isProdBackend()) {
        return NextResponse.json({ error: { code: 404, message: "المهمة مش موجودة" } }, { status: 404 });
      }
      if (appTask.swarmTaskId) swarmId = appTask.swarmTaskId;
    }
  } catch { /* fall through with raw id */ }
  if (!isProdBackend()) {
    return NextResponse.json({ ok: true, demo: true });
  }
  try {
    const res = await gatewayCall(
      "swarm",
      `/api/work/task/${encodeURIComponent(swarmId)}/cancel`,
      "POST",
      undefined,
      undefined,
      req.headers.get("cookie") ?? ""
    );
    return NextResponse.json(res.ok ? { ok: true } : { ok: false }, { status: res.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
