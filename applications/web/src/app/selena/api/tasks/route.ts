import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";
import { TASK_ENGINES, MODEL_ROSTER, isPaying } from "@/lib/selena/models";
import { resolveTaskSessionId } from "@/lib/selena/task-link";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// GET — قايمة مهام المستخدم من محرك السوارم الحقيقي
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!isProdBackend()) {
    // FIXES-8-9 (isolation): the sandbox branch previously listed the
    // last 50 tasks of ALL users with no owner filter. Now it filters
    // by the authenticated caller, like scheduled-tasks GET does.
    // (ownerFilterUserId returns the sandbox identity, or "dev".)
    const uid = ownerFilterUserId(user);
    if (!uid) {
      return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
    }
    // LAST200 — optional session filter, owner-checked: a foreign
    // or unknown sessionId is 404 (no leak), never a widened list.
    const sessionFilter = req.nextUrl.searchParams.get("sessionId");
    let sessionWhere: { sessionId?: string } = {};
    if (sessionFilter) {
      const link = await resolveTaskSessionId(db, uid, sessionFilter);
      if ("error" in link) {
        return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
      }
      sessionWhere = { sessionId: link.sessionId ?? undefined };
    }
    const tasks = await db.task.findMany({ where: { userId: uid, ...sessionWhere }, orderBy: { createdAt: "desc" }, take: 50 });
    return NextResponse.json({
      tasks: tasks.map((t) => ({
        id: t.swarmTaskId ?? t.id,
        prompt: t.prompt,
        engine: t.engine,
        models: t.models,
        status: t.status,
        result: t.result,
        sessionId: t.sessionId,
        createdAt: t.createdAt.toISOString(),
      })),
    });
  }
  try {
    const res = await gatewayCall(
      "swarm",
      "/api/work/tasks",
      "GET",
      undefined,
      undefined,
      req.headers.get("cookie") ?? ""
    );
    return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = (err as { detail?: { message?: string } }).detail?.message ?? "مش قادرة أوصل لمحرك المهام";
    return NextResponse.json({ error: { code: 502, message: msg }, tasks: [] }, { status: 502 });
  }
}

// POST — تشغيل مهمة حقيقية في السوارم (صفحة المهام التقليدية)
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const goal = String(body.goal ?? body.message ?? "").trim();
  if (!goal) {
    return NextResponse.json({ error: { code: 400, message: "هدف المهمة مطلوب" } }, { status: 400 });
  }
  // FIX-C: مهمة شغل = فعل خاضع للفوترة (work أسبوعي بمحرك المنصة)
  // بعد التحقق من المدخلات وقبل أي إنشاء صف/نداء سوارم — 402/429/403
  const { reserveBillable, billingDeniedResponse } = await import("@/lib/selena/credits");
  const reserve = await reserveBillable({ user, req, action: "work", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const engineRaw = String(body.engine ?? "swarm").toLowerCase();
  const engine = (TASK_ENGINES as readonly { id: string }[]).some((e) => e.id === engineRaw)
    ? engineRaw
    : "swarm";

  // models multi-select (paying users only — stored as metadata)
  let modelsJson: string | null = null;
  if (Array.isArray(body.models) && isPaying(user.plan)) {
    const ids = (body.models as unknown[])
      .map((m) => String(m))
      .filter((m) => MODEL_ROSTER.some((r) => r.id === m || r.key === m))
      .slice(0, 5);
    if (ids.length) modelsJson = JSON.stringify(ids);
  }

  // LAST200 — task-to-session linkage (existing Task.sessionId
  // column, no migration): validated BEFORE the billing reserve so
  // a rejected link consumes no quota and creates no orphan row.
  const link = await resolveTaskSessionId(db, user.userId ?? "dev", body.sessionId);
  if ("error" in link) {
    return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
  }
  // app-side record first (ownership + display)
  const appTask = await db.task.create({
    data: {
      prompt: goal.slice(0, 8000),
      engine,
      models: modelsJson,
      userId: user.authenticated ? user.userId : "dev",
      sessionId: link.sessionId,
      status: "running",
    },
  });
  // ربط صف الاستخدام بالمهمة للتسوية (sweep بيقفل من حالة المهمة)
  if (reserve.usageId) {
    await db.creditUsage
      .update({ where: { id: reserve.usageId }, data: { messageId: appTask.id } })
      .catch(() => undefined);
  }

  if (!isProdBackend()) {
    // sandbox: mark done quickly with a demo result
    setTimeout(async () => {
      await db.task.update({
        where: { id: appTask.id },
        data: {
          status: "done",
          result: `✅ (وضع المعاينة) المهمة «${goal.slice(0, 60)}» هتتنفذ على محرك السوارم الحقيقي على سيرفر الإنتاج.\nالمحرك المختار: ${engine}.`,
          doneAt: new Date(),
        },
      }).catch(() => undefined);
    }, 2500);
    return NextResponse.json({ id: appTask.id, taskId: appTask.id, engine, demo: true });
  }

  try {
    const res = await gatewayCall(
      "swarm",
      "/api/work/task",
      "POST",
      { message: goal, engine, intensity: "auto" },
      undefined,
      req.headers.get("cookie") ?? "",
      120000
    );
    const data = (res.data ?? {}) as { taskId?: string; id?: string; error?: string };
    const swarmTaskId = String(data.taskId ?? data.id ?? "");
    if (!res.ok || !swarmTaskId) {
      await db.task.update({
        where: { id: appTask.id },
        data: { status: "failed", result: data.error ?? "فشل تشغيل المهمة", doneAt: new Date() },
      }).catch(() => undefined);
      return NextResponse.json(
        { error: { code: res.status || 500, message: data.error ?? "فشل تشغيل المهمة في المحرك" } },
        { status: res.status || 500 }
      );
    }
    await db.task.update({
      where: { id: appTask.id },
      data: { swarmTaskId },
    }).catch(() => undefined);
    return NextResponse.json({ id: appTask.id, taskId: swarmTaskId, engine });
  } catch (err) {
    const msg = (err as { detail?: { message?: string } }).detail?.message ?? "محرك المهام مش متاح دلوقتي";
    await db.task.update({
      where: { id: appTask.id },
      data: { status: "failed", result: msg, doneAt: new Date() },
    }).catch(() => undefined);
    return NextResponse.json({ error: { code: 502, message: msg } }, { status: 502 });
  }
}
