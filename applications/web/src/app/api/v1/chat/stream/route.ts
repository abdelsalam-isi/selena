// GET /api/v1/chat/stream?messageId= — استئناف بث رسالة (reconnect آمن:
// ملكية الرسالة عبر جلستها — مفتاح مستخدم تاني = 404 بدون تسريب)
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import { sseFor } from "@/lib/selena/buffer";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "chat", "general");
  if (!auth.ok) {
    return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  }
  const uid = auth.caller.user.userId ? String(auth.caller.user.userId) : "";
  const messageId = req.nextUrl.searchParams.get("messageId") ?? "";
  if (!messageId) {
    return NextResponse.json({ error: { code: 400, message: "messageId مطلوب" } }, { status: 400 });
  }
  const msg = await db.message.findUnique({ where: { id: messageId }, select: { sessionId: true } });
  if (!msg) {
    return NextResponse.json({ error: { code: 404, message: "الرسالة مش موجودة" } }, { status: 404 });
  }
  const session = await db.chatSession.findUnique({ where: { id: msg.sessionId }, select: { userId: true } });
  if (!session || (session.userId ? session.userId !== uid : isProdBackend())) {
    return NextResponse.json({ error: { code: 404, message: "الرسالة مش موجودة" } }, { status: 404 });
  }
  return new Response(sseFor(messageId), {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
