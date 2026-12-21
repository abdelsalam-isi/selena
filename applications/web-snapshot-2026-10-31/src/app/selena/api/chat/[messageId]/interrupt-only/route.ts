import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { cancelTurn } from "@/lib/selena/engine";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// INTERRUPT-TEST — مسار اختبار فقط، محكوم بمتغير البيئة
// SELENA_ALLOW_TEST_ROUTES=1 (غائب افتراضيًا = 404 دائمًا).
// يلغي الدور عبر session.interrupt بـ {session_id} وحده لكنه
// يتخطى هجر جلسة Hermes، حتى يستأنف الدور التالي الجلسة نفسها
// — وهذا هو شرط الاختبار الحاسم للإيقاف الداخلي. يجب إزالة هذا
// المسار (ومسار close-probe) أو إبقاء المتغير غائبًا قبل أي نشر.
// POST /selena/api/chat/:messageId/interrupt-only
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  if (process.env.SELENA_ALLOW_TEST_ROUTES !== "1") {
    return NextResponse.json({ error: { code: 404, message: "مش موجود" } }, { status: 404 });
  }
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { messageId } = await params;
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
    const result = await cancelTurn(messageId, { skipAbandon: true });
    return NextResponse.json({
      ok: true,
      result,
      interruptOnly: true,
      abandonSkipped: true,
      messageAr: "اتلغت المهمة بمقاطعة فقط — جلسة Hermes محفوظة للاختبار الحاسم",
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 409, message: (err as Error).message ?? "المهمة مش قابلة للإلغاء" } },
      { status: 409 }
    );
  }
}
