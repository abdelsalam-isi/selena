import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { sseFor } from "@/lib/selena/buffer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// GET /selena/api/chat/stream?messageId=... — SSE لحالة التوليد الحية.
// لو العميل فصل ورجع، الـ replay بيبعت النص المتراكم، والتوليد مكمل
// على السيرفر بغض النظر عن الاتصال.
// P0.8 (أمر المالك): الاشتراك في البث لازم يكون لمالك الرسالة نفسه —
// User B/مجهول بـ messageId بتاع User A = 404 بدون تسريب.
export async function GET(req: NextRequest) {
  // V34 — التحقق من الهوية قبل التحقق من المدخلات: المجهول بياخد 401
  // دايمًا مش 400 (ترتيب أمانة الاستجابات)
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return new Response(JSON.stringify({ error: { code: 401, message: "سجّل الدخول الأول" } }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return new Response(JSON.stringify({ error: { code: 401, message: "سجّل الدخول الأول" } }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const messageId = req.nextUrl.searchParams.get("messageId") ?? "";
  if (!messageId) {
    return new Response(JSON.stringify({ error: { code: 400, message: "messageId مطلوب" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  // ملكية الرسالة عبر جلستها: messageId → session.userId === uid
  const msg = await db.message.findUnique({
    where: { id: messageId },
    select: { sessionId: true },
  });
  if (!msg) {
    return new Response(JSON.stringify({ error: { code: 404, message: "الرسالة مش موجودة" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const session = await db.chatSession.findUnique({
    where: { id: msg.sessionId },
    select: { userId: true },
  });
  // جلسات الإنتاج كلها مملوكة؛ null مسموح بس للسندبوكس (legacy preview)
  const isProd = isProdBackend();
  if (!session || (session.userId ? session.userId !== uid : isProd)) {
    return new Response(JSON.stringify({ error: { code: 404, message: "الرسالة مش موجودة" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const stream = sseFor(messageId);
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
