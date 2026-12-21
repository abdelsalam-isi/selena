// ═══════════════════════════════════════════════════════════════════
// V32 — ذاكرة الوكيلة الدايمة (AI Capability Parity):
// «لو المستخدم قال حاجة نفسك تفضلي فاكراها → احفظيها بنفسك».
// العزل: كل ملاحظة مربوطة بـuserId — مفيش قراءة/كتابة عابرة للمستخدمين.
// الحقن: بداية كل دور (زي عقد مسارات الملفات بالظبط) — آخر ١٥ ملاحظة.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";

const MAX_NOTES_TOTAL = 2000; // سقف أمان لكل مستخدم (أدمنية التنظيف بتجي بعدين)
const CONTEXT_INJECT_LIMIT = 15; // اللي بتتحقن في السياق

export async function saveMemoryNote(opts: {
  userId: string;
  content: string;
  topic?: string;
  origin?: "ai" | "user";
}): Promise<{ id: string }> {
  const content = String(opts.content ?? "").trim().slice(0, 2000);
  if (!content) throw new Error("الملاحظة فاضية");
  const topic = opts.topic ? String(opts.topic).trim().slice(0, 60) : null;
  // سقف أمان: أقدم ملاحظة تتمسح لو عدّى الحد (سياسة ثابتة معلنة)
  const count = await db.memoryNote.count({ where: { userId: opts.userId } });
  if (count >= MAX_NOTES_TOTAL) {
    const oldest = await db.memoryNote.findFirst({
      where: { userId: opts.userId },
      orderBy: { createdAt: "asc" },
    });
    if (oldest) {
      await db.memoryNote.delete({ where: { id: oldest.id } }).catch(() => undefined);
    }
  }
  const row = await db.memoryNote.create({
    data: {
      userId: opts.userId,
      content,
      topic,
      origin: opts.origin === "user" ? "user" : "ai",
    },
  });
  return { id: row.id };
}

export async function searchMemoryNotes(
  userId: string,
  query?: string,
  take = 20
): Promise<
  Array<{ id: string; topic: string | null; content: string; origin: string; createdAt: Date }>
> {
  const q = (query ?? "").trim();
  return db.memoryNote.findMany({
    where: q
      ? { userId, OR: [{ content: { contains: q } }, { topic: { contains: q } }] }
      : { userId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 50),
  });
}

/** تقطيع استعلام/نص إلى كلمات مفتاحية (عربي/إنجليزي/أرقام، طول ≥ 2).
 *  بلا بنية تضمينات في المخطط (لا عمود vector في MemoryNote) — فالترتيب
 *  بالصلة هنا تطابق كلمات داخل العملية، مش بحث دلالي. */
function queryTokens(text: string): string[] {
  const words = String(text ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, 40);
}

/** درجة صلة ملاحظة باستعلام: تطابق الموضوع أثقل من تطابق المحتوى. */
function relevanceScore(topic: string | null, content: string, tokens: string[]): number {
  if (!tokens.length) return 0;
  const t = (topic ?? "").toLowerCase();
  const c = content.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (t.includes(tok)) score += 3;
    if (c.includes(tok)) score += 1;
  }
  return score;
}

/** كتلة السياق اللي بتتحقن في بداية كل دور.
 *  PROMPT3-P4: بدون استعلام، السلوك القديم كما هو (آخر ١٥ ملاحظة).
 *  مع استعلام (نص رسالة المستخدم)، بنجيب أحدث ٢٠٠ ملاحظة للمستخدم
 *  (سقف داخل العملية، بنفس فهرس userId+createdAt) ونرتّبها بالصلة
 *  (تطابق الموضوع/المحتوى) مع كسر التعادل بالأحدث، ثم ناخد أعلى ١٥
 *  فقط — فملاحظة قديمة لكن شديدة الصلة ما تضيعش ورا ١٥ ملاحظة أحدث
 *  غير مرتبطة. العزل كما هو: userId فقط، ولا ملاحظة لمستخدم آخر. */
export async function memoryContextBlock(
  userId: string | null | undefined,
  query?: string
): Promise<string | null> {
  if (!userId) return null;
  try {
    const tokens = queryTokens(query ?? "");
    const notes = await db.memoryNote.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: tokens.length ? 200 : CONTEXT_INJECT_LIMIT,
      select: { topic: true, content: true, createdAt: true },
    });
    if (!notes.length) return null;
    let picked = notes;
    if (tokens.length) {
      const scored = notes.map((n, idx) => ({
        n,
        score: relevanceScore(n.topic, n.content, tokens),
        idx,
      }));
      scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
      // لو ولا ملاحظة طابقت الاستعلام، ارجع للأحدث (سلوك آمن قديم)
      // بدل إرجاع فراغ؛ وإلا خد الأعلى صلة.
      picked = scored[0].score > 0
        ? scored.slice(0, CONTEXT_INJECT_LIMIT).map((s) => s.n)
        : notes.slice(0, CONTEXT_INJECT_LIMIT);
    }
    const lines = picked
      .slice()
      .reverse() // الأقدم الأول — ترتيب زمني طبيعي للقراءة
      .map((n) => `- ${n.topic ? `[${n.topic}] ` : ""}${n.content.slice(0, 240)}`)
      .join("\n");
    return `═══ ذاكرتك الدايمة عن المستخدم (بتتحقن تلقائيًا — محفوظة لحسابه) ═══
${lines}

(دي ملاحظاتك المحفوظة — استخدميها طبيعي في إجاباتك. تحفظي الجديد بأداة memory_save لما يوصلك معلومة تستاهل التذكر: تفضيلات/أسماء/مشاريع/أرقام.)`;
  } catch {
    return null; // الذاكرة تعذرت — الدور بيكمل عادي
  }
}
