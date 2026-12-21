// ═══════════════════════════════════════════════════════════════════
// Turn Recovery — شفاء الدورات المقطوعة (إصلاح «توقف الـAgent» الجذري):
// الدور بيتنفذ detached على السيرفر (void generateAndPersist) — لو
// الخدمة اترستارتت أو العملية اتقتلت والدور شغال، الرسالة بتفضل
// status="streaming" في الداتابيز للأبد، وكان مسار /chat بيرفض أي
// رسالة جديدة بـ409 «فيه رد لسه بيولد» → المحادثة تتقفل نهائيًا
// والوكيل «يتوقف تمامًا» — والمستخدم لما يقوله «كمل» مفيش استجابة.
//
// الحل: أي رسالة streaming بدون stream حي في الذاكرة (أو ساكتة أكتر
// من 5 دقايق) = الدور مات مع العملية → بيتعلم "failed" بملاحظة
// استرداد واضحة، والمحادثة بترجع تقبل رسائل فورًا. السياق محفوظ
// خلاص في الداتابيز فـ«كمّلي» بيكمل من آخر نقطة فعلًا.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { getStream } from "./buffer";

const STALE_STREAM_MS = 5 * 60 * 1000; // ساكت 5 دقايق = ميت (أدوات الترمنال 60ث + تفكير عميق)

/** هل الرسالة الـstreaming دي لسه شغالة فعلًا في الذاكرة؟ */
function isLive(messageId: string): boolean {
  const st = getStream(messageId);
  if (!st) return false; // مفيش بافر → العملية اللي كانت بتكمل ماتت
  if (st.status !== "streaming") return false;
  return Date.now() - st.updatedAt < STALE_STREAM_MS;
}

/**
 * شفاء الرسائل المعلّقة في جلسة (أو كل الجلسات لو sessionId=null).
 * بترجع عدد الرسائل اللي اتعالجت. آمنة للنداء المتكرر.
 */
export async function healStuckStreams(sessionId?: string): Promise<number> {
  const where = {
    role: "assistant" as const,
    status: "streaming" as const,
    ...(sessionId ? { sessionId } : {}),
  };
  const stuck = await db.message.findMany({ where, select: { id: true } }).catch(() => [] as { id: string }[]);
  let healed = 0;
  for (const m of stuck) {
    if (isLive(m.id)) continue; // لسه شغالة بجد — متلمسهاش
    await db.message
      .update({
        where: { id: m.id },
        data: {
          status: "failed",
          error: "الدور اتقطع فجأة (إعادة تشغيل الخدمة) — اكتب «كمّلي» وهكمّل من آخر نقطة وصلتلها.",
        },
      })
      .catch(() => undefined);
    healed += 1;
  }
  return healed;
}
