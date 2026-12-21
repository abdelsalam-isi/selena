import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { probeSessionClose } from "@/lib/selena/hermes-agent";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// INTERRUPT-TEST — فحص تشخيصي فقط، محكوم بمتغير البيئة
// SELENA_ALLOW_TEST_ROUTES=1 (غائب افتراضيًا = 404 دائمًا).
// يحاول session.close بـ {session_id} وحده على WS الدور الحي
// ويعيد النتيجة الخام، دون إغلاق WS أو تثبيت رسالة أو هجر.
// المتوقع للمستخدم العادي: رفض method_not_allowed.
// يجب إزالة هذا المسار (ومسار interrupt-only) أو إبقاء المتغير
// غائبًا قبل أي نشر.
// POST /selena/api/chat/:messageId/close-probe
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
  if (msg.status !== "streaming" && msg.status !== "waiting") {
    return NextResponse.json(
      { error: { code: 409, message: "المهمة دي مش شغالة أصلاً" } },
      { status: 409 }
    );
  }
  const probe = await probeSessionClose(msg.sessionId);
  return NextResponse.json({ ok: true, attempted: probe.attempted, closeOk: probe.ok, detail: probe.detail });
}
