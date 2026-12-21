// ═══════════════════════════════════════════════════════════════════
// POST /api/v1/chat/completions — طبقة توافق OpenAI (2026-10-18).
//
// نفس مسار /api/v1/chat بالحرف (مفتاح+scope chat+حدود → موديل
// الباقة → جلسة → فوترة → runTurn → بث الإنتاج) — الاختلاف الوحيد:
// شكل الطلب والرد بيشبه OpenAI Chat Completions عشان أي عميل
// متوافق (openai-python / openai-node / LangChain / curl) يشتغل
// بلا تعديل بنفس مفتاح سيلينا:
//
//   base_url = https://selena.example.com/api/v1
//   POST /chat/completions  {model, messages[{role,content}], stream?}
//
//   stream:false → JSON {id, object:"chat.completion", choices, usage}
//   stream:true  → SSE OpenAI chunks (دور المحتوى) ثم data: [DONE]
//
// ملاحظات أمانة: max_tokens/temperature تُقبل وتُتجاهل بأمان (المسار
// الداخلي بيتحكم في الطول من إعدادات الوكيل) · usage تقديرية (~٤
// حرف/توكن) · messages بتتحول لرسالة واحدة لكل طلب (سجل مصاغ)
// لأن الوكيل بيسكّ جلسة جديدة — stateless زي OpenAI والتاريخ
// مسؤولية العميل. الأخطاء بشكل OpenAI: {error:{message,type,code}}.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest, billingReq } from "@/lib/selena/api-auth";
import { reserveBillable, billingDeniedResponse, type BillableAction } from "@/lib/selena/credits";
import { runTurn } from "@/lib/selena/engine";
import { checkDailyBudgetGate } from "@/lib/selena/budget-gate";
// نفس منطق اختيار الموديل بتاع الواجهة بالحرف — مصدر واحد للحقيقة
import { planModel } from "@/app/selena/api/chat/route";
import { sseFor } from "@/lib/selena/buffer";
// PHASE1-409 (2026-11-15) — D3: strip the [stage:class] measurement
// code from Message.error at this egress (same leak as /api/v1/chat).
import { stripTurnErrorCode } from "@/lib/selena/turn-error";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const TERMINAL = new Set(["done", "failed", "cancelled"]);

// ─── شكل OpenAI ───────────────────────────────────────────────────────
function oaError(status: number, message: string, type: string, code: string | number) {
  return NextResponse.json(
    { error: { message, type, code } },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

/** أخطاء البوابة (401/403/429/402) بشكل OpenAI. */
function gatewayError(status: number, code: string, message: string) {
  const type =
    status === 401 || status === 403
      ? "authentication_error"
      : status === 429
        ? "rate_limit_error"
        : status === 402
          ? "insufficient_quota"
          : "invalid_request_error";
  return oaError(status, message, type, code);
}

/** تقدير توكنات تقريبي (~٤ حرف/توكن) — المسار الداخلي مالوش عدّاد توكنات. */
function approxTokens(text: string): number {
  return Math.ceil((text || "").length / 4);
}

interface OaMessage {
  role?: unknown;
  content?: unknown;
}

/** استخراج النص من content (نص أو مصفوفة أجزاء نصية بشكل OpenAI). */
function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) =>
        p && typeof p === "object" && (p as { type?: unknown }).type === "text"
          ? String((p as { text?: unknown }).text ?? "")
          : ""
      )
      .join("")
      .trim();
  }
  return "";
}

/**
 * تحويل رسائل OpenAI لرسالة سيلينا واحدة:
 * رسالة user واحدة → زي ما هي (الحالة الشائعة). أكتر من كده →
 * سجل محادثة مصاغ (System/User/Assistant) لأن كل طلب بيسكّ جلسة
 * وكيل جديدة (stateless زي OpenAI — التاريخ مسؤولية العميل).
 */
function buildTurnText(messages: Array<{ role: string; text: string }>): string | null {
  const usable = messages.filter((m) => m.text.trim().length > 0);
  if (!usable.length) return null;
  if (usable.length === 1 && usable[0].role === "user") return usable[0].text.trim();
  const label: Record<string, string> = { system: "System", user: "User", assistant: "Assistant" };
  return usable.map((m) => `${label[m.role] ?? m.role}:\n${m.text.trim()}`).join("\n\n");
}

// ─── تحويل بث الإنتاج (delta مطلقة) لتقزي'mات OpenAI ──────────────────
function openAiChunkStream(
  inner: ReadableStream<Uint8Array>,
  meta: { id: string; created: number; model: string }
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";
  let sentText = "";
  let finished = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) =>
    `data: ${JSON.stringify({
      id: meta.id,
      object: "chat.completion.chunk",
      created: meta.created,
      model: meta.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const push = (s: string) => {
        if (!closed) controller.enqueue(encoder.encode(s));
      };
      const stop = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      };
      // إرسال النص المطلق كفروق تدريجية (delta الداخلية مطلقة: العميل يستبدل)
      const emitText = (absolute: unknown) => {
        if (typeof absolute !== "string" || !absolute) return;
        if (absolute.startsWith(sentText) && absolute.length >= sentText.length) {
          const inc = absolute.slice(sentText.length);
          sentText = absolute;
          if (inc) push(chunk({ content: inc }));
        } else if (absolute !== sentText) {
          // النص اتعاد كتابته (تنظيف V30) — أفضل جهد: النص الجديد بعد فاصل
          sentText = absolute;
          push(chunk({ content: `\n${absolute}` }));
        }
      };
      const finishOk = () => {
        if (finished) return;
        finished = true;
        push(chunk({}, "stop"));
        push("data: [DONE]\n\n");
        stop();
      };
      const finishErr = (message: string) => {
        if (finished) return;
        finished = true;
        push(`data: ${JSON.stringify({ error: { message, type: "api_error", code: "turn_failed" } })}\n\n`);
        stop();
      };
      const handleFrame = (frame: string) => {
        let event = "message";
        const dataLines: string[] = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith(":")) return; // تعليق/نبضة
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        }
        if (!dataLines.length) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
        } catch {
          return;
        }
        switch (event) {
          case "state":
          case "delta":
            emitText(payload.text);
            break;
          case "done":
            emitText(payload.text);
            finishOk();
            break;
          case "failed":
            finishErr(String(payload.error ?? "فشل توليد الرد"));
            break;
          case "cancelled":
            finishErr("الدور اتلغى");
            break;
          default:
            break; // event/waiting/resumed — أدوات/تفكير داخلية (مش جزء من شكل OpenAI)
        }
      };
      try {
        // أول chunk: الدور — بعدها تقزي'mات المحتوى
        push(chunk({ role: "assistant" }));
        heartbeat = setInterval(() => push(": ping\n\n"), 15000);
        const reader = inner.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx: number;
            while ((idx = buffer.indexOf("\n\n")) >= 0) {
              const frame = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              handleFrame(frame);
              if (finished) break;
            }
            if (finished) break;
          }
        } finally {
          reader.releaseLock();
        }
        if (!finished) finishOk(); // البث اتقفل بلا إشارة نهائية — ننهي بشكل سليم
      } catch (err) {
        finishErr((err as Error)?.message ?? "stream error");
      } finally {
        stop();
      }
    },
    cancel() {
      finished = true;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    },
  });
}

export async function POST(req: NextRequest) {
  // 1) نفس بوابة /api/v1/chat بالحرف (مفتاح + scope chat + حدود chat)
  const auth = await authenticateApiRequest(req, "chat", "chat");
  if (!auth.ok) {
    return gatewayError(auth.status, auth.code, auth.message);
  }
  const { user, cookie } = auth.caller;

  const body = (await req.json().catch(() => ({}))) as {
    model?: unknown;
    messages?: unknown;
    stream?: unknown;
    mode?: unknown;
    max_tokens?: unknown;
    temperature?: unknown;
  };
  // C4 — fast server-side: mode:"fast" للسوبر أدمن فقط (fail-closed).
  if (body.mode === "fast" && user.role !== "superadmin") {
    return gatewayError(403, "fast_mode_forbidden", "الوضع السريع متاح للسوبر أدمن فقط — استخدم وضع الشغل");
  }

  // 2) الرسائل — شكل OpenAI
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return oaError(400, "messages مطلوبة: [{role, content}]", "invalid_request_error", "missing_messages");
  }
  const messages = (body.messages as OaMessage[]).map((m) => ({
    role: String((m && m.role) ?? "user").toLowerCase(),
    text: messageText(m && m.content),
  }));
  const text = buildTurnText(messages) ?? "";
  if (!text) {
    return oaError(400, "مفيش نص في messages — content مطلوب كنص", "invalid_request_error", "empty_content");
  }
  if (text.length > 60000) {
    return oaError(400, "الرسائل أطول من 60000 حرف", "invalid_request_error", "messages_too_long");
  }
  // max_tokens / temperature: مقبولة ومتجاهلة بأمان (توافق بلا سلوك كاذب).

  const stream = body.stream === true;
  const mode = body.mode === "work" ? "work" : body.mode === "fast" ? "fast" : "chat";

  // هوية المالك (قبل اختيار الموديل)
  const uid = user.userId ? String(user.userId) : null;
  if (!uid) {
    return gatewayError(401, "user_inactive", "هوية غير صالحة");
  }
  // V1-GATE (2026-11-04) — daily+bank pre-check before any
  // reserve/session/model call (v1 completions previously had none).
  // Admin exemption and welcome/bank-rollover semantics preserved by
  // checkDailyBudgetGate; exhausted regular account -> 429/503, nothing created.
  // NOTE: gate failure uses the bot-chat error shape ({error:{code,type,messageAr},quota}),
  // NOT the OpenAI error shape — same shape as the bot-chat gate, per task order.
  const gate = await checkDailyBudgetGate(uid, user.plan, user.role);
  if (!gate.ok) {
    return NextResponse.json(
      { error: { code: gate.status, type: gate.status === 503 ? "quota_unavailable" : "quota_exceeded", messageAr: gate.messageAr }, quota: gate.quota },
      { status: gate.status }
    );
  }

  // 3) الموديل — نفس قواعد الباقة (لا تجاوز للنظام الإداري)
  const modelRaw = typeof body.model === "string" ? body.model.trim() : "";
  const modelParam =
    !modelRaw || modelRaw === "smart-rotation" || modelRaw === "default" || modelRaw === "selena"
      ? null
      : modelRaw;
  const { model, modelProvider, explicit: modelExplicit, switchedToFree } = await planModel(
    user,
    mode,
    modelParam,
    null,
    cookie,
    uid
  );
  const modelEcho = model || modelParam || "smart-rotation";

  // 4) الجلسة — جلسة جديدة لكل طلب (semantics الـstateless بتاع OpenAI)
  const createdSession = await db.chatSession.create({
    data: {
      title:
        (messages[messages.length - 1]?.text || text).replace(/\s+/g, " ").slice(0, 42) ||
        "محادثة OpenAI-compat",
      mode,
      userId: uid,
    },
  });
  const sessionId = createdSession.id;

  // 5) الفوترة — نفس بوابات الإنتاج (بدون مرفقات: رسالة نصية فقط)
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const paidModelChosen = !isAdmin && mode !== "work" && user.paying;
  const action: BillableAction = mode === "work" ? "work" : paidModelChosen ? "chat_paid_model" : "chat";
  const reserve = await reserveBillable({ user, req: billingReq(auth.caller), action, n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    const dErr = (denied.body as { error?: { messageAr?: string; type?: string } }).error ?? {};
    return oaError(
      denied.status,
      String(dErr.messageAr ?? "الفوترة رفضت الطلب"),
      denied.status === 402 ? "insufficient_quota" : "invalid_request_error",
      String(dErr.type ?? "billing_denied")
    );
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
    thinking: "none",
    cookie,
    attachments: [],
    fileIds: [],
    userId: uid,
    // PHASE1-409 (2026-11-15) — D2: same gap as the fast path (the
    // gateway turn never received the display name here either, so a
    // greeting via this API asked for the name too). One line.
    displayName: user.displayName ?? null,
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
      .catch((err) => console.error("[openai-compat] ربط usageId فشل:", (err as Error)?.message ?? err));
  }
  if (!assistantMessageId) {
    return oaError(502, "تعذر بدء الدور — جرب تاني", "api_error", "turn_start_failed");
  }

  const completionId = `chatcmpl-${assistantMessageId}`;
  const createdEpoch = Math.floor(Date.now() / 1000);

  // 7a) Streaming — بث SSE بشكل OpenAI (من بث الإنتاج نفسه)
  if (stream) {
    return new Response(
      openAiChunkStream(sseFor(assistantMessageId), {
        id: completionId,
        created: createdEpoch,
        model: modelEcho,
      }),
      {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      }
    );
  }

  // 7b) JSON نهائي — انتظار اكتمال الدور (حد أقصى 240 ثانية)
  const timeoutMs = 240_000;
  const startedAt = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const msg = await db.message.findUnique({
      where: { id: assistantMessageId },
      select: { status: true, content: true, error: true, model: true },
    });
    if (!msg) break;
    const st = String(msg.status ?? "done");
    if (TERMINAL.has(st)) {
      if (st === "failed") {
        // 402 provider-funding وكل فشل المزوّد بيوصل هنا — رسالة أمينة بشكل OpenAI
        // PHASE1-409 (2026-11-15) — D3: strip the [stage:class] code;
        // the API client sees the Arabic text only.
        return oaError(502, stripTurnErrorCode(msg.error) || "فشل توليد الرد", "api_error", "turn_failed");
      }
      if (st === "cancelled") {
        return oaError(502, "الدور اتلغى", "api_error", "turn_cancelled");
      }
      const content = String(msg.content ?? "");
      const promptTokens = approxTokens(text);
      const completionTokens = approxTokens(content);
      return NextResponse.json(
        {
          id: completionId,
          object: "chat.completion",
          created: createdEpoch,
          model: msg.model || modelEcho,
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          },
          // مفاتيح إضافية للتتبع (عملاء OpenAI بيتسامحوا مع مفاتيح زيادة)
          selena: { sessionId, messageId: assistantMessageId },
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    if (Date.now() - startedAt > timeoutMs) {
      return oaError(
        502,
        "الرد لسه بيولد في الخلفية (أطول من 240 ثانية) — استخدم stream:true للمتابعة الحية",
        "api_error",
        "timeout_running"
      );
    }
  }
  return oaError(502, "الرسالة اختفت أثناء التوليد", "api_error", "message_lost");
}
