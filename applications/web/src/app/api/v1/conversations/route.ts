// GET /api/v1/conversations — محادثات واجهة سيلينا (Prisma) + الرسائل
// ?limit= &offset= &id=<conversationId> (رسائلها) — عزل كامل بالملكية
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
// PHASE1-409 (2026-11-15) — D3: strip the [stage:class] measurement
// code from Message.error at this egress (same leak as /api/v1/chat:
// the raw coded value was served to API consumers, which render it
// verbatim). The coded value stays in the DB for the LAST100
// measurement; only what leaves the server is cleaned.
import { stripTurnErrorCode } from "@/lib/selena/turn-error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "conversations");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const sp = req.nextUrl.searchParams;
  const convId = sp.get("id");

  // تفاصيل محادثة واحدة + رسائلها
  if (convId) {
    const conv = await db.chatSession.findUnique({ where: { id: convId } });
    if (!conv || conv.userId !== uid) {
      return NextResponse.json({ error: { code: 404, message: "المحادثة مش موجودة" } }, { status: 404 });
    }
    const messages = await db.message.findMany({
      where: { sessionId: convId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, role: true, content: true, status: true, model: true,
        thinking: true, error: true, createdAt: true,
      },
      take: 500,
    });
    return NextResponse.json(
      {
        conversation: {
          id: conv.id, title: conv.title, mode: conv.mode,
          pinned: conv.pinned, createdAt: conv.createdAt, updatedAt: conv.updatedAt,
        },
        // PHASE1-409 (2026-11-15) — D3: strip the [stage:class] code
        // from every served error (see the import comment above).
        messages: messages.map((m) => ({
          ...m,
          error: typeof m.error === "string" && m.error ? stripTurnErrorCode(m.error) || null : null,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const limit = Math.min(Math.max(Number(sp.get("limit")) || 30, 1), 100);
  const offset = Math.max(Number(sp.get("offset")) || 0, 0);
  const [rows, total] = await Promise.all([
    db.chatSession.findMany({
      where: { userId: uid, archived: false },
      orderBy: { updatedAt: "desc" },
      take: limit,
      skip: offset,
      select: { id: true, title: true, mode: true, pinned: true, createdAt: true, updatedAt: true },
    }),
    db.chatSession.count({ where: { userId: uid, archived: false } }),
  ]);
  return NextResponse.json(
    { conversations: rows, total, limit, offset },
    { headers: { "Cache-Control": "no-store" } }
  );
}
