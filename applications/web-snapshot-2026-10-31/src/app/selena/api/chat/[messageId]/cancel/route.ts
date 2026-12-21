import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { cancelTurn } from "@/lib/selena/engine";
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
  if (session && (session.userId ? session.userId !== uid : isProdBackend()) && user.role !== "superadmin") {
    return NextResponse.json({ error: { code: 403, message: "مش رسالتك" } }, { status: 403 });
  }

  try {
    const result = await cancelTurn(messageId);
    return NextResponse.json({
      ok: true,
      result, // "cancelled" (خلص الإلغاء فورًا — كان منتظر) | "requested" (هيننفذ في أقرب نقطة أمان)
      messageAr:
        result === "cancelled"
          ? "اتلغت المهمة"
          : "طلب الإلغاء اتبعت — هيتنفذ في أقرب لحظة آمنة",
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 409, message: (err as Error).message ?? "المهمة مش قابلة للإلغاء" } },
      { status: 409 }
    );
  }
}
