import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { fastForbiddenBody } from "@/lib/selena/fast-gate";

export const dynamic = "force-dynamic";

// GET — قايمة المحادثات (متعددة في نفس الوقت — لكل مستخدم؛ ?mode=chat|fast|work|live للتصفية)
// P0.1: ملكية صارمة — جلسات المستخدم نفسه فقط. صفوف userId:null
// اليتيمة (من مسارات قديمة) ما بقتش تظهر لأي حد في الإنتاج.
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  // PARITY-B4 (§1): fast تجربة مستقلة ليها محادثاتها الخاصة
  const modeFilter = ["chat", "fast", "work", "live"].includes(req.nextUrl.searchParams.get("mode") ?? "")
    ? (req.nextUrl.searchParams.get("mode") as string)
    : null;
  const sessions = await db.chatSession.findMany({
    where: {
      userId: uid,
      ...(modeFilter ? { mode: modeFilter } : {}),
      archived: false,
    },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    take: 200,
  });
  return NextResponse.json(
    {
      conversations: sessions.map((s) => ({
        id: s.id,
        title: s.title,
        pinned: s.pinned,
        mode: s.mode,
        updatedAt: s.updatedAt.toISOString(),
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// POST — محادثة جديدة (لازم جلسة)
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  // C4 — fast server-side: إنشاء محادثة fast للسوبر أدمن فقط (fail-closed).
  if (body.mode === "fast" && user.role !== "superadmin") {
    return NextResponse.json(fastForbiddenBody(), { status: 403 });
  }
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 80) : "محادثة جديدة";
  // PARITY-B4 (§1): fast تجربة مستقلة (chat | fast | work | live)
  const mode = ["chat", "fast", "work", "live"].includes(body.mode) ? body.mode : "chat";
  const session = await db.chatSession.create({
    data: { title, mode, userId: uid },
  });
  return NextResponse.json({ id: session.id, title: session.title, mode: session.mode });
}
