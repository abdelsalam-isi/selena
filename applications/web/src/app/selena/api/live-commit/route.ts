import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isLiveS2s } from "@/lib/selena/live-auth";
import { sanitizeAssistantOutput } from "@/lib/selena/output-sanitize"; // FIX-A 2026-11-18 — Live-Mode transcript is model output: same output-side guard as chat turns
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// ═══════════════════════════════════════════════════════════════════
// POST — الالتزام من محرك الوضع الحي (live-engine بيده هنا).
// P0.7 (أمر المالك): مساران موثوقان فقط —
//   (1) خدمة→خدمة: هيدر x-selena-s2s بالسر + userId في الجسم
//       (المحرك الحي بياخد التذكرة من المتصفح وبيعرف هوية المستخدم)
//   (2) كوكي جلسة المستخدم مباشرة
// في الاتنين: الجلسة المرجعية لازم تكون مملوكة لنفس المستخدم،
// والجلسة الجديدة بتتكتب باسمه — user B ما يقدريش يكتب في جلسة
// user A، والمجهول مفيش عنده مسار خالص.
// ═══════════════════════════════════════════════════════════════════
export async function POST(req: NextRequest) {
  // V34 — فحص المصدر قبل التحقق من المدخلات: المجهول بياخد 401 دايمًا
  // مش 400 (ترتيب أمانة الاستجابات). S2S له الأولوية، وبعده الكوكي.
  const s2s = isLiveS2s(req);
  let earlyUid: string | null = null;
  if (!s2s) {
    const user = await resolveUser(req);
    if (!user.authenticated && isProdBackend()) {
      return NextResponse.json({ error: { code: 401, message: "مصدر غير موثوق" } }, { status: 401 });
    }
    if (user.authenticated) earlyUid = ownerFilterUserId(user);
  }

  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  const role = body.role === "assistant" ? "assistant" : "user";
  // FIX-A 2026-11-18 — assistant text here is the live model's spoken reply
  // transcript (model output, same as a chat turn): run the same
  // output-side guard. User text is never rewritten. No display
  // name is in scope on this path, so a banned vocative is dropped,
  // not replaced with a name.
  const cleanText = role === "assistant" ? sanitizeAssistantOutput(text) : text;
  if (!text) {
    return NextResponse.json({ error: { code: 400, message: "النص مطلوب" } }, { status: 400 });
  }

  // ── المسار (1): S2S من المحرك الحي ──
  let uid: string | null = null;
  if (s2s) {
    const rawUid = typeof body.userId === "string" ? body.userId.slice(0, 64) : "";
    uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "") || null;
  }

  // ── المسار (2): كوكي الجلسة ──
  if (!uid) {
    uid = earlyUid;
    // في الإنتاج: بدون S2S وبدون كوكي = مرفوض (حتى لو النص موجود).
    // في السندبوكس (معاينة بلا مستخدمين حقيقيين) بنسمح بجلسات dev.
    if (!uid && isProdBackend()) {
      return NextResponse.json({ error: { code: 401, message: "مصدر غير موثوق" } }, { status: 401 });
    }
    if (!uid) uid = "dev";
  }

  let sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : "";
  if (sessionId) {
    const session = await db.chatSession.findUnique({ where: { id: sessionId } });
    if (!session) sessionId = "";
    // جلسة حد تاني — ممنوع الكتابة فيها (404 بدون تسريب)
    if (session && (session.userId ? session.userId !== uid : isProdBackend())) {
      return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
    }
  }
  if (!sessionId) {
    const created = await db.chatSession.create({
      data: { title: text.replace(/\s+/g, " ").slice(0, 42) || "وضع حي", mode: "live", userId: uid },
    });
    sessionId = created.id;
  }

  const message = await db.message.create({
    data: {
      sessionId,
      role,
      content: cleanText.slice(0, 20000),
      status: "done",
      mode: "live",
      emotion: typeof body.emotion === "string" ? body.emotion.slice(0, 30) : null,
      gesture: typeof body.gesture === "string" ? body.gesture.slice(0, 30) : null,
      gaze: typeof body.gaze === "string" ? body.gaze.slice(0, 30) : null,
      intensity: Number.isFinite(Number(body.intensity)) ? Number(body.intensity) : null,
    },
  });

  // title from first exchange
  const count = await db.message.count({ where: { sessionId } });
  if (count <= 1 && role === "user") {
    await db.chatSession
      .update({ where: { id: sessionId }, data: { title: text.replace(/\s+/g, " ").slice(0, 42) || "وضع حي" } })
      .catch(() => undefined);
  }

  return NextResponse.json({ sessionId, messageId: message.id });
}

// GET — support engine fetch of history (unused by live engine v2 but harmless)
// نفس قواعد الملكية: S2S أو كوكي — والمجهول 401 قبل أي قرا حتى بدون sessionId.
export async function GET(req: NextRequest) {
  // ── هوية الموثوقية الأولًا (حتى مع sessionId فاضي — مفيش 200 للمجهول)
  let authUid: string | null = null;
  if (isLiveS2s(req)) {
    const rawUid = req.nextUrl.searchParams.get("userId") ?? "";
    authUid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "") || null;
  }
  if (!authUid) {
    const user = await resolveUser(req);
    if (user.authenticated) authUid = ownerFilterUserId(user);
  }
  if (!authUid && isProdBackend()) {
    return NextResponse.json({ error: { code: 401, message: "مصدر غير موثوق" } }, { status: 401 });
  }
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!sessionId) return NextResponse.json({ messages: [] });
  const uid = authUid ?? "dev";
  const session = await db.chatSession.findUnique({ where: { id: sessionId } });
  if (!session) return NextResponse.json({ messages: [] });
  if (session.userId ? session.userId !== uid : isProdBackend()) {
    return NextResponse.json({ error: { code: 404, message: "الجلسة مش موجودة" } }, { status: 404 });
  }
  const messages = await db.message.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    take: 40,
    select: { role: true, content: true, emotion: true, createdAt: true },
  });
  return NextResponse.json({ messages });
}
