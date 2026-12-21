// Track 5 — GET /selena/api/chat/queue?sessionId=…
// حالة طابور الرسائل المؤجلة في محادثة (للمتابعة بعد 202 queued +
// إظهار خطأ تشغيل مؤجل). IDs وحالات فقط — بلا محتوى رسائل ولا كوكيز.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { getQueueSnapshot } from "@/lib/selena/turn-queue";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const uid = ownerFilterUserId(user);
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!sessionId) {
    return NextResponse.json(
      { error: { code: 400, message: "sessionId مطلوب" } },
      { status: 400 }
    );
  }
  const session = await db.chatSession.findUnique({ where: { id: sessionId } });
  if (!session || (session.userId ? session.userId !== uid : isProdBackend())) {
    return NextResponse.json(
      { error: { code: 404, message: "المحادثة مش موجودة" } },
      { status: 404 }
    );
  }
  // MMWAIT-20261115 — اللقطة async (بتحسب elapsed/ETA من DB).
  return NextResponse.json({ sessionId, items: await getQueueSnapshot(sessionId) });
}
