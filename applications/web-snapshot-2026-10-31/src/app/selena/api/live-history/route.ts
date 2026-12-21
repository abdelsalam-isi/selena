import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isLiveS2s } from "@/lib/selena/live-auth";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// GET ?sessionId= — سجل المحادثة للوضع الحي (السياق اللي محرك الصوت
// بياخده). P0.7: S2S بالسر (+userId) أو كوكي الجلسة — جلسة حد تاني
// مفيش لها أي مسار قراءة هنا.
// ═══════════════════════════════════════════════════════════════════
export async function GET(req: NextRequest) {
  // ── هوية الموثوقية الأولًا (حتى مع sessionId فاضي — مفيش 200 للمجهول)
  let authUid: string | null = null;
  if (isLiveS2s(req)) {
    const rawUid = req.nextUrl.searchParams.get("userId") ?? "";
    authUid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "") || null;
  }
  // ── المسار (2): كوكي الجلسة ──
  if (!authUid) {
    const user = await resolveUser(req);
    if (user.authenticated) authUid = ownerFilterUserId(user);
    if (!authUid && isProdBackend()) {
      return NextResponse.json({ error: { code: 401, message: "مصدر غير موثوق" } }, { status: 401 });
    }
  }
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!sessionId) return NextResponse.json({ messages: [] });
  const uid = authUid ?? "dev";

  const session = await db.chatSession.findUnique({ where: { id: sessionId } });
  if (!session) return NextResponse.json({ messages: [] });
  // جلسة حد تاني → 404 بدون تسريب
  if (session.userId ? session.userId !== uid : isProdBackend()) {
    return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
  }
  const messages = await db.message.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    take: 40,
  });
  return NextResponse.json(
    {
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
        emotion: m.emotion,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
