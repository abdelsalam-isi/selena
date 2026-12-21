import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { llmComplete } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ═══ V35 (§24): الاقتراحات الذكية للخطوة الجاية ═══
// بعد رد مفيد، سيلينا بتقترح خطوات جاية مولّدة من سياق المحادثة الفعلي
// (مش قايمة ثابتة). النداء بيتم بعد اكتمال الرد (من العميل) — مش بيعطّل
// التوليد، ومفيش تنفيذ تلقائي لمجرد العرض: الضغطة بتملأ الكومبوزر بس.

// كاش بسيط لكل رسالة (TTL 30 دقيقة) — التحديث مبيعيدش يولد تاني
const cache = new Map<string, { at: number; suggestions: string[] }>();
const TTL = 30 * 60 * 1000;

interface SuggestBody {
  sessionId?: string;
  messageId?: string;
}

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const uid = ownerFilterUserId(user);
  const rl = rateLimit(`suggest:${rateKey(req, uid)}`, 10, 60_000);
  if (!rl.ok) return tooMany(rl);

  const body = (await req.json().catch(() => ({}))) as SuggestBody;
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
  if (!sessionId || !messageId) {
    return NextResponse.json(
      { error: { code: 400, message: "sessionId و messageId مطلوبين" } },
      { status: 400 }
    );
  }

  // ملكية الجلسة (نفس نمط مسار الشات) — اقتراحات جلسة غيرك ممنوعة
  const session = await db.chatSession.findUnique({ where: { id: sessionId } });
  if (!session || (session.userId ? session.userId !== uid : true)) {
    return NextResponse.json({ error: { code: 404, message: "مش موجودة" } }, { status: 404 });
  }

  const cacheKey = `${uid}:${messageId}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) {
    return NextResponse.json({ suggestions: hit.suggestions, cached: true });
  }

  // آخر المحادثة (٦ رسايل) — سياق التوليد الفعلي
  const tail = await db.message.findMany({
    where: { sessionId },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { role: true, content: true },
  });
  if (!tail.length) {
    return NextResponse.json({ suggestions: [] });
  }
  const transcript = tail
    .reverse()
    .map((m) => `${m.role === "user" ? "المستخدم" : "سيلينا"}: ${m.content.split("[[")[0].slice(0, 600)}`)
    .join("\n")
    .slice(0, 4000);

  // HERMES-FIRST (2026-10-05): اقتراحات من موديل هيرمس (مصدر واحد)
  try {
    const { gatewayCall } = await import("@/lib/selena/gateway");
    const r = await gatewayCall(
      "dashboard",
      "/api/selena/lab/suggest",
      "POST",
      { transcript, count: 3 },
      undefined,
      req.headers.get("cookie") ?? "",
      65000
    );
    const b = r.data as { ok?: boolean; suggestions?: unknown } | undefined;
    if (r.ok && b?.ok && Array.isArray(b.suggestions)) {
      const sugg = (b.suggestions as unknown[])
        .filter((x): x is string => typeof x === "string" && x.trim().length > 2)
        .map((x) => x.trim().slice(0, 120))
        .slice(0, 3);
      if (sugg.length) {
        cache.set(cacheKey, { at: Date.now(), suggestions: sugg });
        return NextResponse.json({ suggestions: sugg, source: "hermes" });
      }
    }
  } catch {
    // هيرمس وقع → الفولباك المحلي تحت
  }

  try {
    const out = await llmComplete({
      model: null, // الموديل الافتراضي — مهمة صغيرة
      messages: [
        {
          role: "system",
          content:
            'من سياق المحادثة دي، اقترحي ٢-٣ خطوات جاية منطقية للمستخدم (كل واحدة سطر قصير بصيغة أمر مباشر بالعربي — زي "كمّلي المهمة دي" أو "اعملي ملف بالمحتوى ده في مكتبتي" أو "ابحثي عن معلومات إضافية عن X"). رد JSON بس: {"suggestions":["…","…","…"]} — بلا أي نص تاني.',
        },
        { role: "user", content: transcript },
      ],
    });
    let suggestions: string[] = [];
    const m = out.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const parsed = JSON.parse(m[0]) as { suggestions?: unknown };
        if (Array.isArray(parsed.suggestions)) {
          suggestions = parsed.suggestions
            .filter((s): s is string => typeof s === "string" && s.trim().length > 2)
            .map((s) => s.trim().slice(0, 120))
            .slice(0, 3);
        }
      } catch {
        // JSON معطوب → نرجّع فاضي بصدق
      }
    }
    cache.set(cacheKey, { at: Date.now(), suggestions });
    return NextResponse.json({ suggestions });
  } catch {
    // فشل التوليد → فاضي صادق (مش قايمة وهمية)
    return NextResponse.json({ suggestions: [] });
  }
}
