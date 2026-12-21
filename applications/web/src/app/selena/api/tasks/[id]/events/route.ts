import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

// GET — بث أحداث المهمة الحية (SSE) من محرك السوارم الحقيقي.
// P0.9: auth + ownership قبل فتح البث — مجهول = 401 · مهمة حد تاني = 404.
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return new Response(JSON.stringify({ error: { code: 401, message: "سجّل الدخول الأول" } }), {
      status: 401, headers: { "Content-Type": "application/json" },
    });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return new Response(JSON.stringify({ error: { code: 401, message: "سجّل الدخول الأول" } }), {
      status: 401, headers: { "Content-Type": "application/json" },
    });
  }
  // resolve app uuid → swarm task id (مع ملكية الصف)
  let swarmId = id;
  try {
    const appTask = await db.task.findFirst({ where: { OR: [{ id }, { swarmTaskId: id }] } });
    if (appTask) {
      if (appTask.userId ? appTask.userId !== uid : isProdBackend()) {
        return new Response(JSON.stringify({ error: { code: 404, message: "المهمة مش موجودة" } }), {
          status: 404, headers: { "Content-Type": "application/json" },
        });
      }
      if (appTask.swarmTaskId) swarmId = appTask.swarmTaskId;
    }
  } catch { /* fall through with raw id */ }
  if (!isProdBackend()) {
    // sandbox: demo event stream
    const encoder = new TextEncoder();
    const demo = new ReadableStream({
      async start(controller) {
        const send = (ev: string, data: unknown) =>
          controller.enqueue(encoder.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
        send("message", { type: "task.state", status: "planning" });
        send("message", { type: "plan.ready", subtasks: 3 });
        send("message", { type: "agent.start", role: "باحث" });
        await new Promise((r) => setTimeout(r, 1200));
        send("message", { type: "agent.done", role: "باحث", ms: 1400 });
        send("message", { type: "task.state", status: "running" });
        await new Promise((r) => setTimeout(r, 1200));
        send("message", { type: "subtask.done", chars: 420 });
        send("message", { type: "task.state", status: "done" });
        send("done", { ok: true });
        controller.close();
      },
    });
    return new Response(demo, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }
  try {
    const upstream = await gatewayCallRawStream(
      `/api/work/task/${encodeURIComponent(swarmId)}/events`,
      req.headers.get("cookie") ?? ""
    );
    return new Response(upstream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response(
      JSON.stringify({ error: { code: 502, message: "بث الأحداث مش متاح دلوقتي" } }),
      { status: 502, headers: { "Content-Type": "application/json" } }
    );
  }
}

async function gatewayCallRawStream(path: string, cookie: string): Promise<ReadableStream<Uint8Array>> {
  const base = process.env.SELENA_SWARM_BASE || "http://127.0.0.1:8300";
  const headers: Record<string, string> = {
    accept: "text/event-stream",
    ...(process.env.SELENA_SWARM_TOKEN
      ? { "x-swarm-internal": process.env.SELENA_SWARM_TOKEN }
      : {}),
  };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${base}${path}`, { headers, cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`swarm stream ${res.status}`);
  return res.body;
}
