import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function findOwned(req: NextRequest, id: string) {
  const user = await resolveUser(req);
  if (!user.authenticated) return { session: null, user, status: 401 as const };
  const uid = ownerFilterUserId(user);
  if (!uid) return { session: null, user, status: 401 as const };
  const session = await db.chatSession.findUnique({ where: { id } });
  if (!session) return { session: null, user, status: 404 as const };
  // صفوف legacy (userId=null): مسموحة للسندبوكس فقط — في الإنتاج مرفوضة لأي مستخدم
  if (session.userId ? session.userId !== uid : isProdBackend()) {
    return { session: null, user, status: 404 as const };
  }
  return { session, user, status: 200 as const };
}

// T8 — الحقول المشتقة من moaMeta (السجل نفسه بيفضل داخليًا):
// usage (استخدام هيرمس الحقيقي) + thinkingText (نَص التفكير الخام).
// ملاحظة: usage بيجي بشكلين من هيرمس — message.complete بيبعت
// {input,output,reasoning,total} (الأسماء القصيرة) واسترداد T7 REST
// بيبعت {input_tokens,output_tokens,reasoning_tokens,total_tokens} —
// بنقبل الاتنين (الأولوية للأسماء الطويلة) ونرجّع شكل واحد موحد.
// (IMPL-20261017 · W2-A) + delegation — صورة الوكلاء الفرعيين المُرسّخة
// من الجسر (نفس اللي الواجهة شافته حيًا) عشان كارت التفويض يرجع بعد
// إعادة التحميل. التطبيع الدفاعي في normalizeDelegationSnapshot (مشترك).
function deriveMetaFields(moaMeta: string | null): {
  usage: {
    input_tokens: number | null;
    output_tokens: number | null;
    reasoning_tokens: number | null;
    total_tokens: number | null;
    model: string | null;
  } | null;
  thinkingText: string | null;
  delegation: Record<string, unknown> | null;
} {
  if (!moaMeta) return { usage: null, thinkingText: null, delegation: null };
  try {
    const meta = JSON.parse(moaMeta) as Record<string, unknown>;
    const u = meta.usage;
    let usage: ReturnType<typeof deriveMetaFields>["usage"] = null;
    if (u && typeof u === "object" && !Array.isArray(u)) {
      const r = u as Record<string, unknown>;
      const num = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? v : null;
      usage = {
        input_tokens: num(r.input_tokens) ?? num(r.input),
        output_tokens: num(r.output_tokens) ?? num(r.output),
        reasoning_tokens: num(r.reasoning_tokens) ?? num(r.reasoning),
        total_tokens: num(r.total_tokens) ?? num(r.total),
        model: typeof r.model === "string" ? r.model : null,
      };
      // مفيش أرقام فعلية → مفيش استخدام (مش صنف فارغ)
      if (
        usage.input_tokens == null &&
        usage.output_tokens == null &&
        usage.reasoning_tokens == null &&
        usage.total_tokens == null
      ) {
        usage = null;
      }
    }
    const thinkingText = typeof meta.thinking === "string" ? meta.thinking : null;
    const delegation =
      meta.delegation && typeof meta.delegation === "object" && !Array.isArray(meta.delegation)
        ? (meta.delegation as Record<string, unknown>)
        : null;
    return { usage, thinkingText, delegation };
  } catch {
    return { usage: null, thinkingText: null, delegation: null };
  }
}

// GET — تفاصيل محادثة + كل الرسائل (مع المرفقات)
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const { session, status } = await findOwned(req, id);
  if (status === 401) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!session) {
    return NextResponse.json({ error: { code: 404, message: "المحادثة مش موجودة" } }, { status: 404 });
  }
  // FIXES-8-9 (read cap): this route previously returned EVERY message
  // of the conversation with full base64 attachments and no limit, so
  // a very long session produced an unbounded payload. Now it returns
  // at most `limit` newest messages (default 500, max 1000, via
  // ?limit=), in ascending order as before, plus `total` and
  // `truncated` so a future client can page backwards. Existing
  // clients ignore the extra fields and keep working; conversations
  // with more than the cap show only their newest messages until
  // pagination is added to the UI (documented in FIXES.md).
  const rawLimit = Number(req.nextUrl.searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 1000) : 500;
  const total = await db.message.count({ where: { sessionId: id } });
  const newestFirst = await db.message.findMany({
    where: { sessionId: id },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { attachments: { select: { id: true, name: true, mime: true, size: true, dataBase64: true, fileId: true } } },
  });
  const messages = newestFirst.reverse();

  // stale-stream recovery: rows stuck in "streaming" with no live buffer
  // (server restarted mid-turn) → mark failed so the UI isn't stuck forever
  const { getStream } = await import("@/lib/selena/buffer");
  const stale = messages.filter(
    (m) => m.status === "streaming" && !getStream(m.id) && Date.now() - m.createdAt.getTime() > 120000
  );
  for (const m of stale) {
    await db.message
      .update({ where: { id: m.id }, data: { status: "failed", error: "التوليد اتقطع بإعادة تشغيل — جرّب تاني" } })
      .catch(() => undefined);
    m.status = "failed";
    m.error = "التوليد اتقطع بإعادة تشغيل — جرّب تاني";
  }

  return NextResponse.json(
    {
      conversation: {
        id: session.id,
        title: session.title,
        pinned: session.pinned,
        mode: session.mode,
        updatedAt: session.updatedAt.toISOString(),
      },
      total,
      truncated: total > messages.length,
      messages: messages.map((m) => {
        // T8 — استخدام هيرمس + نَص التفكير من moaMeta (moaMeta نفسه
        // بيفضل داخليًا — بترجع الحقول المشتقة بس)
        const derived = deriveMetaFields(m.moaMeta);
        return {
          id: m.id,
          role: m.role,
          content: m.content,
          status: m.status ?? "done",
          error: m.error ?? undefined,
          model: m.model ?? null,
          thinking: m.thinking ?? null,
          usage: derived.usage,
          thinkingText: derived.thinkingText,
          delegation: derived.delegation ?? undefined,
          isTask: m.isTask,
          emotion: m.emotion ?? null,
          gesture: m.gesture ?? null,
          gaze: m.gaze ?? null,
          intensity: m.intensity ?? null,
          createdAt: m.createdAt.toISOString(),
          attachments: m.attachments.map((a) => ({
            id: a.id,
            name: a.name,
            mime: a.mime,
            size: a.size,
            dataUrl: a.dataBase64 ? `data:${a.mime};base64,${a.dataBase64}` : undefined,
            fileId: a.fileId ?? undefined,
          })),
        };
      }),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// PATCH — rename / pin / archive
export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const { session, status } = await findOwned(req, id);
  if (status === 401) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!session) {
    return NextResponse.json({ error: { code: 404, message: "المحادثة مش موجودة" } }, { status: 404 });
  }
  const body = await req.json().catch(() => ({}));
  const data: { title?: string; pinned?: boolean; archived?: boolean } = {};
  if (typeof body.title === "string" && body.title.trim()) data.title = body.title.trim().slice(0, 80);
  if (typeof body.pinned === "boolean") data.pinned = body.pinned;
  if (typeof body.archived === "boolean") data.archived = body.archived;
  await db.chatSession.update({ where: { id }, data });
  return NextResponse.json({ ok: true });
}

// DELETE
export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const { session, status } = await findOwned(req, id);
  if (status === 401) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  if (!session) {
    return NextResponse.json({ error: { code: 404, message: "المحادثة مش موجودة" } }, { status: 404 });
  }
  await db.chatSession.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
