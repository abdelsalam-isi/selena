import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
// LAST100 — stale-stream recovery here is a turn-failure write path too.
import { stripTurnErrorCode } from "@/lib/selena/turn-error";
// PHASE2-CONT: limit parsing lives in this pure module so the
// Number(null)===0 regression is unit-guarded (see cancel-race-and-limit.test.ts).
import { resolveConversationLimit } from "@/lib/selena/conversation-limit";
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
  // FIXES-8-9 + PHASE2 (limit default): Number(null) === 0، فالغياب كان
  // يعطي limit=1 بدل 500 الموثقة — أي تفاصيل بلا ?limit= كانت تعيد
  // أحدث رسالة فقط. الغياب الآن = 500 فعلًا كما يقول التعليق.
  const rawLimitParam = req.nextUrl.searchParams.get("limit");
  const limit = resolveConversationLimit(rawLimitParam);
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
  // FLICKER-FIX (2026-11-09): a row the live buffer already finished
  // is DONE even if its finalize write failed under DB lock — persist
  // the buffer text now instead of healing it to failed. The buffer
  // is the source of truth for a completed turn.
  for (const m of messages) {
    if (m.status !== "streaming") continue;
    const st = getStream(m.id);
    if (st?.status !== "done") continue;
    const doneText = st.text.split("[[SELENA_META]]")[0].trim();
    if (!doneText) continue;
    await db.message
      .update({ where: { id: m.id }, data: { status: "done", content: doneText, error: null } })
      .catch(() => undefined);
    m.status = "done";
    m.content = doneText;
    m.error = null;
  }
  const stale = messages.filter(
    (m) => m.status === "streaming" && !getStream(m.id) && Date.now() - m.createdAt.getTime() > 120000
  );
  for (const m of stale) {
    // FLICKER-FIX (2026-11-09): plain Arabic only — no [stage:class]
    // code, no infrastructure words. The code stays in server logs.
    const staleErr = "انقطع الاتصال لحظة — جرّب تاني";
    // LAST200 — this write used to leave Message.engine NULL. Preserve
    // the row's engine when it has one; otherwise record "unknown"
    // explicitly (the executing engine of a dead turn is unknowable —
    // explicit unknown, not missing data, and never a real engine name).
    await db.message
      .update({ where: { id: m.id }, data: { status: "failed", error: staleErr, engine: m.engine ?? "unknown" } })
      .catch(() => undefined);
    m.status = "failed";
    m.error = staleErr;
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
      messages: await Promise.all(messages.map(async (m) => {
        // T8 — استخدام هيرمس + نَص التفكير من moaMeta (moaMeta نفسه
        // بيفضل داخليًا — بترجع الحقول المشتقة بس)
        const derived = deriveMetaFields(m.moaMeta);
        return {
          id: m.id,
          role: m.role,
          content: m.content,
          status: m.status ?? "done",
          // FLICKER-FIX (2026-11-09): strip any stored [stage:class]
          // code (old rows) so it can never render in the UI.
          error: stripTurnErrorCode(m.error) || undefined,
          model: m.model ?? null,
          thinking: m.thinking ?? null,
          // Track 5 — threading: رد المساعد مربوط برسالة المستخدم
          // (parentMessageId)، ورد المستخدم الصريح على رسالة معينة.
          parentMessageId: m.parentMessageId ?? null,
          replyToMessageId: m.replyToMessageId ?? null,
          // SURVEY-REPLY-TO-CHAT — رسالة رد فريق سيلينا على الاستطلاع
          // (engine داخلي — بيرجع علم boolean بس، بلا أي معرّف داخلي).
          surveyReply: m.engine === "survey-reply",
          usage: derived.usage,
          thinkingText: derived.thinkingText,
          delegation: derived.delegation ?? undefined,
          isTask: m.isTask,
          emotion: m.emotion ?? null,
          gesture: m.gesture ?? null,
          gaze: m.gaze ?? null,
          intensity: m.intensity ?? null,
          createdAt: m.createdAt.toISOString(),
          attachments: await Promise.all(
            m.attachments.map(async (a) => {
              // DBLWRITE-20261116 (fix #1): rows written after the fix
              // carry no inline blob (dataBase64="") — the bytes live
              // once, in LibraryItem, reachable by fileId through
              // readFileBytes (disk first, else the DB fallback). The
              // chat renders images ONLY from dataUrl, so resolve it
              // here and keep the API shape (and the frontend) exactly
              // as before. Inline bytes, when present, still win; a
              // file that resolves nowhere keeps dataUrl undefined,
              // exactly as a missing file did before.
              let dataUrl: string | undefined = a.dataBase64
                ? `data:${a.mime};base64,${a.dataBase64}`
                : undefined;
              if (!dataUrl && a.fileId) {
                try {
                  if (session?.userId) {
                    const { readFileBytes } = await import("@/lib/selena/user-files");
                    const raw = await readFileBytes(session.userId, a.fileId);
                    if (raw && raw.buf.length > 0) {
                      dataUrl = `data:${raw.mime || a.mime};base64,${raw.buf.toString("base64")}`;
                    }
                  }
                  // DBLWRITE-20261116 v2: readFileBytes can return null
                  // even when the single DB copy exists — its path
                  // containment check refuses rows whose stored disk
                  // path lies outside the current files root (migrated
                  // rows, a moved root, or a seeded copy) BEFORE the DB
                  // fallback runs. The LibraryItem twin is the durable
                  // single copy, so resolve from it directly here; the
                  // lookup is ownership-safe (findOwned already proved
                  // this session belongs to the caller, and the twin
                  // shares the attachment's fileId).
                  if (!dataUrl) {
                    const lib = await db.libraryItem.findFirst({
                      where: { fileId: a.fileId },
                      select: { dataBase64: true, mime: true },
                    });
                    if (lib?.dataBase64) {
                      dataUrl = `data:${lib.mime || a.mime};base64,${lib.dataBase64}`;
                    }
                  }
                } catch {
                  /* unresolvable — dataUrl stays undefined */
                }
              }
              return {
                id: a.id,
                name: a.name,
                mime: a.mime,
                size: a.size,
                dataUrl,
                fileId: a.fileId ?? undefined,
              };
            }),
          ),
        };
      })),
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
