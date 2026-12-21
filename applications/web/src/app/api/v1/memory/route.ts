// /api/v1/memory — ذاكرة الحساب: قراءة/إضافة/حذف (عزل كامل بالملكية)
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "memory");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const rows = await db.memoryNote.findMany({
    where: { userId: uid },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return NextResponse.json(
    {
      total: rows.length,
      notes: rows.map((r) => ({
        id: r.id,
        topic: r.topic,
        content: r.content,
        origin: r.origin ?? "agent",
        createdAt: r.createdAt.toISOString(),
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const auth = await authenticateApiRequest(req, "memory");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const body = (await req.json().catch(() => ({}))) as { topic?: string; content?: string };
  const topic = String(body.topic ?? "").trim().slice(0, 120);
  const content = String(body.content ?? "").trim().slice(0, 4000);
  if (!content) {
    return NextResponse.json({ error: { code: 400, message: "content مطلوب" } }, { status: 400 });
  }
  const row = await db.memoryNote.create({
    data: { userId: uid, topic: topic || "ملاحظة API", content, origin: "user" },
  });
  return NextResponse.json({ note: { id: row.id, topic: row.topic, createdAt: row.createdAt.toISOString() } }, { status: 201 });
}
