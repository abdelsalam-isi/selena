// ═══════════════════════════════════════════════════════════════════
// T2-BUILD-SESSIONS — فتح جلسة هيرمس الحقيقية داخل شات سيلينا:
// POST /selena/api/sessions/{hermesSid}/open
//
// • لو فيه خريطة موجودة (ChatSession.hermesSid لنفس المستخدم) →
//   مزامنة العنوان بس ورجوع conversationId فورًا.
// • لو لأ → إنشاء ChatSession جديد + تعبئة الرسائل من هيرمس
//   (لحد ٢٠٠ رسالة أقدم-أولا — أدوار user/assistant بس) عشان
//   المحادثة تفتح في الشات بالتاريخ الكامل.
//
// الملكية: هرمس بيفرض ملكية الجلسة بالكوكي (guard_rest_session —
// 403/404 لجلسة حد تاني) وكل قراءات/كتابات Prisma هنا مقيدة
// بـ userId (findFirst/findFirst فيها userId).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { effectiveHermesCookie, hermesAgentActive } from "@/lib/selena/hermes-agent";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

function cleanSid(raw: string): string {
  return String(raw ?? "").trim().slice(0, 120);
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const sid = cleanSid(id);
  // معرّف جلسة هيرمس: أرقام/شرطات/حروف — ممنوع مسارات أو نقاط
  if (!sid || /[\/\\]|\.\./.test(sid)) {
    return err(400, "معرّف جلسة غير صالح");
  }

  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const uid = ownerFilterUserId(user);
  if (!uid) return err(401, "سجّل الدخول الأول");

  if (!hermesAgentActive()) {
    return err(503, "جسر هيرمس مش متاح دلوقتي — جرّب تاني بعدين");
  }
  const cookie = effectiveHermesCookie(req.headers.get("cookie"));

  // ١) التحقق من الجلسة + العنوان/الموديل — الملكية بيفرضها هرمس بالكوكي
  let detail: Record<string, unknown> | null = null;
  try {
    const r = await fetch(`${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
      headers: { ...(cookie ? { cookie } : {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 403 || r.status === 404) {
      return err(404, "الجلسة غير موجودة أو غير متاحة");
    }
    if (!r.ok) {
      return err(502, `بوابة هيرمس رجّعت ${r.status}`);
    }
    detail = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return err(502, "تعذر الوصول لبوابة هيرمس دلوقتي");
  }
  if (!detail || typeof detail !== "object") {
    return err(502, "رد تفاصيل الجلسة مش سليم");
  }

  const hermesTitle =
    typeof detail.title === "string" && detail.title.trim() ? detail.title.trim() : "جلسة هيرمس";
  const title = hermesTitle.slice(0, 80);
  const model = typeof detail.model === "string" && detail.model ? detail.model : null;

  // ٢) خريطة موجودة لنفس المستخدم؟ → مزامنة العنوان لو اتغير وخلاص
  const existing = await db.chatSession.findFirst({
    where: { hermesSid: sid, userId: uid },
  });
  if (existing) {
    if (existing.title !== title) {
      await db.chatSession
        .update({ where: { id: existing.id }, data: { title } })
        .catch(() => undefined);
    }
    return NextResponse.json({ conversationId: existing.id, created: false });
  }

  // ٣) إنشاء الخريطة + تعبئة الرسائل (أقدم-أولا، لحد ٢٠٠)
  let wireMessages: Record<string, unknown>[] = [];
  try {
    const r = await fetch(
      `${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}/messages?limit=200&order=oldest`,
      {
        headers: { ...(cookie ? { cookie } : {}) },
        cache: "no-store",
        signal: AbortSignal.timeout(25000),
      }
    );
    if (r.ok) {
      const j = (await r.json().catch(() => null)) as { messages?: unknown } | null;
      if (j && Array.isArray(j.messages)) {
        wireMessages = j.messages.filter(
          (m) => m !== null && typeof m === "object"
        ) as Record<string, unknown>[];
      }
    }
    // فشل الرسائل مش بيوقف الفتح — المحادثة تتفتح فاضية والتعبة تفشل بصمت
  } catch {
    /* نفس المعاملة */
  }

  const conv = await db.chatSession.create({
    data: {
      id: crypto.randomUUID(),
      title,
      mode: "work",
      userId: uid,
      hermesSid: sid,
    },
  });

  let messageCount = 0;
  for (const m of wireMessages) {
    const role = String(m.role ?? "");
    if (role !== "user" && role !== "assistant") continue; // صفوف tool خارج تعادل الشات
    const content = String(m.content ?? "");
    if (!content.trim()) continue; // كوابيس استدعاء الأدوات الفاضية
    const ts = Number(m.timestamp);
    await db.message
      .create({
        data: {
          id: crypto.randomUUID(),
          sessionId: conv.id,
          role,
          content: content.slice(0, 20000),
          status: "done",
          model,
          createdAt: new Date(
            Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now()
          ),
        },
      })
      .catch(() => undefined);
    messageCount++;
  }

  return NextResponse.json(
    { conversationId: conv.id, created: true, messageCount },
    { headers: { "Cache-Control": "no-store" } }
  );
}
