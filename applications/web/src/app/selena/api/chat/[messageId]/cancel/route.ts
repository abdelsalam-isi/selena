import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { cancelTurn } from "@/lib/selena/engine";
// PHASE2-CONT: the 200/409 response mapping lives in this pure module
// so the cancel race branch is unit-testable (see cancel-race-and-limit.test.ts).
import { cancelRouteResponse } from "@/lib/selena/cancel-response";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// V29 (أمر المالك نقطة ١٨): فصل Stop/Cancel عن الانتظار —
// إلغاء حقيقي بيتم فقط لما المستخدم نفسه يضغط زرار الإيقاف.
// POST /selena/api/chat/:messageId/cancel
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { messageId } = await params;

  // ملكية الرسالة: صاحب الجلسة بس هو اللي يقدر يلغي الدور
  const msg = await db.message.findUnique({ where: { id: messageId } }).catch(() => null);
  if (!msg || msg.role !== "assistant") {
    return NextResponse.json({ error: { code: 404, message: "الرسالة مش موجودة" } }, { status: 404 });
  }
  const session = await db.chatSession.findUnique({ where: { id: msg.sessionId } }).catch(() => null);
  const uid = ownerFilterUserId(user);
  // AUDIT-SYNTHESIS: ownership applies to everyone, including superadmin —
  // previously a superadmin could cancel another user's turn, unlike every
  // other user-data route. Admin support must use an explicitly documented
  // admin path, not a silent bypass on the user route.
  if (session && (session.userId ? session.userId !== uid : isProdBackend())) {
    return NextResponse.json({ error: { code: 403, message: "مش رسالتك" } }, { status: 403 });
  }

  try {
    const out = await cancelTurn(messageId);
    // CANCEL-409-FIX: لا 409 أبدًا عندما توقّف الدور داخل Hermes.
    // pinCompleted=false تعني أن الإيقاف الداخلي نجح لكن تثبيت
    // الحالة النهائية لم يكتمل لأن الدور انتهى في نفس اللحظة —
    // تُبلَّغ بصراحة مع 200، لا تُخفى ولا تُقلب إلى فشل.
    // (Mapping verbatim in cancel-response.ts; the 409 below fires
    // only when cancelTurn() itself throws, i.e. a genuinely-finished
    // or non-cancellable turn.)
    const res = cancelRouteResponse(out);
    return NextResponse.json(res.body, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 409, message: (err as Error).message ?? "المهمة مش قابلة للإلغاء" } },
      { status: 409 }
    );
  }
}
