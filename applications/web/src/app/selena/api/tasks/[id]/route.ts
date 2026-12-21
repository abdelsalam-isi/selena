import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// P0.9 (أمر المالك): كل مسارات المهمة لازم تعدي auth + ownership —
// «WHERE task.id = requestedId AND task.userId = authenticatedUserId»
// (أو مكافئها). المجهول = 401، ومهمة حد تاني = 404 بدون تسريب.
async function guard(req: NextRequest, id: string): Promise<
  { ok: false; res: NextResponse } | { ok: true; uid: string; appTask: Awaited<ReturnType<typeof db.task.findFirst>> }
> {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return { ok: false, res: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }) };
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return { ok: false, res: NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 }) };
  }
  const appTask = await db.task.findFirst({
    where: { OR: [{ id }, { swarmTaskId: id }] },
  });
  if (appTask && (appTask.userId ? appTask.userId !== uid : isProdBackend())) {
    // مهمة مستخدم آخر — 404 بدون تسريب وجودها
    return { ok: false, res: NextResponse.json({ error: { code: 404, message: "المهمة مش موجودة" } }, { status: 404 }) };
  }
  return { ok: true, uid, appTask };
}

async function loadTask(req: NextRequest, id: string, uid: string, appTask: Awaited<ReturnType<typeof db.task.findFirst>>) {
  // app-side record (by id or swarmTaskId) + live swarm state in prod.
  // The app record may be keyed by OUR uuid while the swarm knows its own
  // task_* id — always resolve to the swarm id before calling the engine.
  const swarmId = appTask?.swarmTaskId ?? id;
  if (!isProdBackend()) {
    return { swarmId, swarm: null };
  }
  try {
    const res = await gatewayCall(
      "swarm",
      `/api/work/task/${encodeURIComponent(swarmId)}`,
      "GET",
      undefined,
      undefined,
      req.headers.get("cookie") ?? ""
    );
    let swarm: Record<string, unknown> | null = null;
    if (res.ok) swarm = (res.data ?? null) as Record<string, unknown> | null;
    return { swarmId, swarm };
  } catch {
    return { swarmId, swarm: null };
  }
}

// GET — تفاصيل مهمة (محرك حقيقي + الميتاداتا المحفوظة)
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const g = await guard(req, id);
  if (!g.ok) return g.res;
  const { appTask, uid } = g;
  const { swarmId, swarm } = await loadTask(req, id, uid, appTask);
  if (!appTask && !swarm) {
    return NextResponse.json({ error: { code: 404, message: "المهمة مش موجودة" } }, { status: 404 });
  }
  // sync swarm final state into the app record
  let status = String(swarm?.status ?? appTask?.status ?? "running");
  let result = (swarm?.finalReport ?? swarm?.final_report ?? swarm?.result ?? appTask?.result ?? null) as string | null;
  if (appTask && swarm && ["done", "failed", "cancelled"].includes(status)) {
    await db.task
      .update({
        where: { id: appTask.id },
        data: { status, result, doneAt: status === "done" ? new Date() : appTask.doneAt },
      })
      .catch(() => undefined);
  }
  return NextResponse.json({
    task: {
      id: appTask?.swarmTaskId ?? swarmId ?? appTask?.id ?? id,
      prompt: (swarm?.goal ?? appTask?.prompt) ?? "مهمة",
      engine: appTask?.engine ?? null,
      models: appTask?.models ?? null,
      status,
      rawStatus: status,
      sessionId: appTask?.sessionId ?? null,
      result,
      createdAt: (appTask?.createdAt ?? new Date()).toISOString(),
      doneAt: appTask?.doneAt?.toISOString() ?? null,
      plan: swarm?.plan ?? appTask?.plan ?? null,
      agents: swarm?.agents ?? swarm?.subagents ?? null,
    },
  });
}

// DELETE — مسح السجل المحلي (المهمة نفسها في السوارم بتفضل)
export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const g = await guard(req, id);
  if (!g.ok) return g.res;
  const { appTask } = g;
  if (appTask) {
    await db.task.delete({ where: { id: appTask.id } }).catch(() => undefined);
  }
  return NextResponse.json({ ok: true });
}
