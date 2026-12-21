// ═══════════════════════════════════════════════════════════════════
// POST /api/v1/chat — دور محادثة كامل عبر قدرة سيلينا الحقيقية:
// نفس مسار الإنتاج بالحرف (فوترة → موديل بالباقة → وكيل هيرمس بأدواته
// وذاكرته) — الاختلاف الوحيد: الهوية من مفتاح API.
//
//   stream:false (افتراضي) → JSON نهائي بعد اكتمال الدور
//   stream:true            → text/event-stream (delta/thinking/tools/done)
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest, billingReq } from "@/lib/selena/api-auth";
import { rateLimit } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, type BillableAction } from "@/lib/selena/credits";
import { runTurn } from "@/lib/selena/engine";
// نفس منطق اختيار الموديل بتاع الواجهة بالحرف — مصدر واحد للحقيقة
import { planModel } from "@/app/selena/api/chat/route";
import { isThinkingLevel, type ThinkingLevel } from "@/lib/selena/llm";
import { sseFor } from "@/lib/selena/buffer";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface ChatBody {
  message?: string;
  sessionId?: string | null;
  mode?: "chat" | "fast" | "work";
  model?: string | null;
  modelProvider?: string | null;
  thinking?: string;
  stream?: boolean;
  waitTimeoutSec?: number;
  attachments?: { name: string; mime: string; dataBase64: string }[];
  fileIds?: string[];
}

const TERMINAL = new Set(["done", "failed", "cancelled"]);

export async function POST(req: NextRequest) {
  // 1) البوابة: مفتاح + scope + حدود + هوية (كلها fail-closed)
  const auth = await authenticateApiRequest(req, "chat", "chat");
  if (!auth.ok) {
    return NextResponse.json(
      { error: { code: auth.code, message: auth.message, ...(auth.status === 429 ? { retryAfterSec: (auth as { retryAfterSec?: number }).retryAfterSec } : {}) } },
      { status: auth.status }
    );
  }
  const { user, cookie } = auth.caller;

  const body = (await req.json().catch(() => ({}))) as ChatBody;
  const text = String(body.message ?? "").trim();
  if (!text) {
    return NextResponse.json({ error: { code: 400, message: "message مطلوب" } }, { status: 400 });
  }
  if (text.length > 20000) {
    return NextResponse.json({ error: { code: 400, message: "الرسالة أطول من 20000 حرف" } }, { status: 400 });
  }

  const mode = body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";

  // هوية المالك (قبل اختيار الموديل — المسار الجديد محتاجها لحصة الشغل)
  const uid = user.userId ? String(user.userId) : null;
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "هوية غير صالحة" } }, { status: 401 });
  }

  // 2) الموديل — قواعد الباقة نفسها (لا تجاوز للنظام الإداري)
  const modelProviderRaw =
    typeof body.modelProvider === "string" && /^[a-z0-9-]{1,40}$/.test(body.modelProvider)
      ? body.modelProvider
      : null;
  const { model, modelProvider, explicit: modelExplicit, switchedToFree } = await planModel(
    user,
    mode,
    typeof body.model === "string" ? body.model : null,
    modelProviderRaw,
    cookie,
    uid
  );

  const thinking: ThinkingLevel = isThinkingLevel(body.thinking) ? body.thinking : "none";

  // 3) الجلسة: إعادة استخدام مملوكة أو إنشاء (نفس عزل الإنتاج)
  let sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (sessionId) {
    const session = await db.chatSession.findUnique({ where: { id: sessionId } });
    if (!session || (session.userId ? session.userId !== uid : isProdBackend())) {
      sessionId = "";
    }
  }
  if (!sessionId) {
    const created = await db.chatSession.create({
      data: {
        title: text.replace(/\s+/g, " ").slice(0, 42) || "محادثة API",
        mode,
        userId: uid,
      },
    });
    sessionId = created.id;
  }

  // 4) حاجز الدور المتزامن (نفس منطق الإنتاج — مع الشفاء)
  const streaming = await db.message.findFirst({
    where: { sessionId, role: "assistant", status: "streaming" },
  });
  if (streaming) {
    const { healStuckStreams } = await import("@/lib/selena/turn-recovery");
    await healStuckStreams(sessionId);
    const still = await db.message.findFirst({
      where: { sessionId, role: "assistant", status: "streaming" },
    });
    if (still) {
      return NextResponse.json(
        { error: { code: 409, message: "فيه رد لسه بيولد في الجلسة دي — استنى يخلص" } },
        { status: 409 }
      );
    }
  }

  // 5) الفوترة: نفس بوابات الإنتاج (doc ثم الدور)
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const paidModelChosen = !isAdmin && mode !== "work" && user.paying;
  const action: BillableAction = mode === "work" ? "work" : paidModelChosen ? "chat_paid_model" : "chat";
  const attachments = Array.isArray(body.attachments)
    ? body.attachments
        .filter((a) => a && typeof a.dataBase64 === "string" && a.dataBase64.length < 11 * 1024 * 1024)
        .slice(0, 4)
    : [];
  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds.filter((f) => typeof f === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(f)).slice(0, 8)
    : [];
  const docCount =
    attachments.filter(
      (a) =>
        !String(a.mime || "").startsWith("image/") &&
        !String(a.mime || "").startsWith("audio/") &&
        !String(a.mime || "").startsWith("video/")
    ).length + fileIds.length;
  if (docCount > 0) {
    const docReserve = await reserveBillable({ user, req: billingReq(auth.caller), action: "doc", n: docCount });
    if (!docReserve.ok) {
      const denied = billingDeniedResponse(docReserve);
      return NextResponse.json(denied.body, { status: denied.status });
    }
  }
  const reserve = await reserveBillable({ user, req: billingReq(auth.caller), action, n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }

  // 6) تشغيل الدور — نفس محرك الإنتاج (الوكيل بأدواته وذاكرته)
  const assistantMessageId = await runTurn({
    sessionId,
    userText: text,
    model,
    modelProvider,
    modelExplicit,
    freeFallback: switchedToFree === true,
    mode,
    thinking,
    cookie,
    attachments,
    fileIds,
    userId: uid,
    user: {
      userId: uid,
      plan: user.plan,
      role: user.role,
      credits: user.credits ?? null,
    },
  });
  if (reserve.usageId && assistantMessageId) {
    await db.creditUsage
      .update({ where: { id: reserve.usageId }, data: { messageId: assistantMessageId } })
      .catch(() => undefined);
  }
  if (!assistantMessageId) {
    return NextResponse.json(
      { error: { code: 502, message: "تعذر بدء الدور — جرب تاني" } },
      { status: 502 }
    );
  }

  // 7a) Streaming — بث SSE حي (نفس بث الواجهة)
  if (body.stream === true) {
    return new Response(sseFor(assistantMessageId), {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }

  // 7b) JSON نهائي — انتظار اكتمال الدور (حد أقصى 240 ثانية)
  const timeoutMs = Math.min(Math.max(Number(body.waitTimeoutSec) || 240, 10), 290) * 1000;
  const startedAt = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const msg = await db.message.findUnique({
      where: { id: assistantMessageId },
      select: { status: true, content: true, thinking: true, error: true, model: true },
    });
    if (!msg) break;
    if (TERMINAL.has(String(msg.status ?? "done"))) {
      const failed = String(msg.status) === "failed";
      return NextResponse.json(
        {
          messageId: assistantMessageId,
          sessionId,
          status: failed ? "failed" : String(msg.status) === "cancelled" ? "cancelled" : "done",
          content: failed ? null : msg.content,
          thinking: msg.thinking ?? null,
          model: msg.model ?? model,
          error: msg.error ?? null,
          streamUrl: `/api/v1/chat/stream?messageId=${assistantMessageId}`,
        },
        { status: failed ? 502 : 200, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (Date.now() - startedAt > timeoutMs) {
      // المهلة انتهت والدور لسه شغال — نرجع الهوية + رابط الاستئناف (الخلفية بتكمل)
      return NextResponse.json(
        {
          messageId: assistantMessageId,
          sessionId,
          status: "running",
          message: "الدور لسه شغال في الخلفية — استخدم streamUrl للمتابعة",
          streamUrl: `/api/v1/chat/stream?messageId=${assistantMessageId}`,
        },
        { status: 202, headers: { "Cache-Control": "no-store" } }
      );
    }
  }
  return NextResponse.json(
    { error: { code: 502, message: "الرسالة اختفت أثناء التوليد" } },
    { status: 502 }
  );
}
