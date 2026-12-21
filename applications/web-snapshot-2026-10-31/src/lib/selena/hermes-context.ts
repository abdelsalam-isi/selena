// ═══════════════════════════════════════════════════════════════════
// PROMPT3-FINAL — محوّل سياق Hermes (persona / memory / conversation)
// ─────────────────────────────────────────────────────────────────────
// ما هو مثبت فعلًا (مقروء من الكود، لا افتراض):
//  • لا يوجد في أي نداء حالي حقل persona/system/memory في
//    session.create أو prompt.submit. الحقول المرسلة حاليًا فقط هي
//    source/title/reasoning_effort/model/provider/cwd (create) و
//    text/model/provider/reasoning_effort (submit).
//  • نسخ Hermes الأقدم ترفض الحقول الإضافية برسالة
//    "Extra inputs are not permitted" (نمط مثبت أصلًا في الجسر عند
//    رفض mode:"live" في prompt.submit — يُعاد استخدامه هنا).
//  • القناة المدعومة فعلًا لسياق المحادثة على الجلسات المستأنفة هي
//    session.resume نفسها (تاريخ Hermes المحفوظ)، لا إعادة إرسال.
// لذلك يعمل هذا المحوّل كالتالي، بلا اختراع ميثود:
//  1) للجلسات الجديدة فقط: يُجرَّب حقل واحد إضافي على session.create
//     هو system_prompt، حاملًا نص سياق مركّبًا (شخصية مختصرة +
//     ملخص محادثة + ذاكرة مرتبة بالصلة). اسم الحقل "محاولة" (probe):
//     عدم رفض البوابة له لا يثبت أن Hermes طبّقه — التطبيق الحي
//     UNVERIFIED حتى اختبار حي مع Hermes.
//  2) إن رفضت البوابة الحقل: إعادة محاولة فورية بنفس معاملات
//     session.create القديمة تمامًا (بلا الحقل)، وتسجيل الوضع
//     المستخدَم في moaMeta والسجل وحدث SSE — والدور يكمل، لا يفشل.
//  3) رسالة المستخدم نفسها لا تُمسّ أبدًا: السياق يذهب في حقل
//     session.create فقط، لا يُلحق بنص prompt.submit.
//  4) العزل: الذاكرة تُجلب بـ userId واحد فقط (عبر memoryContextBlock
//     الموجودة)، والملفات لا تمرّ من هنا أصلًا (مسارها في
//     hermes-agent.ts، للمختارة فقط وبملكية مالكها).
//  5) الشخصية هنا مختصرة ومتوافقة مع وكيل Hermes، وليست نص النظام
//     الكامل للمحرك المحلي: نص المحرك المحلي يعلّم بروتوكول أدوات
//     محليًا لا يملكه وكيل Hermes، فإرساله كما هو سيضلّل الوكيل.
//     المحوّل يرسل الهوية والأسلوب واللغة فقط.
// ─────────────────────────────────────────────────────────────────────
// الحدود المعلنة:
//  • نص السياق الكلي ≤ 12,000 حرف؛ ملخص المحادثة ≤ 6,000 حرف؛
//    رسالة واحدة ≤ 800 حرف؛ آخر 12 رسالة سابقة كحد أقصى.
//  • الجلسات المستأنفة (resume): لا يُرسل سياق Selena إطلاقًا —
//    تاريخ Hermes هو مصدر الحقيقة هناك، وإعادة الإرسال ستكرّره
//    وقد تتعارض معه. وضعها: "resumed_hermes_history".
// ═══════════════════════════════════════════════════════════════════

/** وضع السياق الفعلي للدور — يُسجَّل في moaMeta لكل دور. */
export type HermesContextMode =
  | "none" // لا سياق متاح (لا مستخدم/لا ذاكرة/لا ملخص) — إنشاء عادي
  | "resumed_hermes_history" // جلسة مستأنفة: تاريخ Hermes نفسه
  | "system_prompt_probed" // أُرسل حقل system_prompt ولم ترفضه البوابة
  | "system_prompt_rejected_fallback_plain" // رُفض الحقل وأُعيد الإنشاء بدونه
  | "context_load_failed"; // فشل تحميل السياق — إنشاء عادي بلا سياق

export const HERMES_CONTEXT_MAX_CHARS = 12_000;
export const HERMES_CONTEXT_SUMMARY_MAX_CHARS = 6_000;
export const HERMES_CONTEXT_MESSAGE_MAX_CHARS = 800;
export const HERMES_CONTEXT_RECENT_MESSAGES = 12;

/** هل هذا خطأ رفض حقل إضافي من البوابة (نمط extra=forbid)؟ */
export function isExtraInputsError(err: unknown): boolean {
  return /Extra inputs are not permitted/i.test(String((err as Error)?.message ?? err ?? ""));
}

/** هل حالة رسالة قابلة للإلغاء (غير نهائية)؟ — حارس نقي يُستخدم
 *  في cancelHermesTurn حتى لا يحوّل إلغاءٌ متأخرٌ done إلى cancelled. */
export function isCancellableStatus(status: string | null | undefined): boolean {
  return status === "streaming" || status === "waiting";
}

/** شخصية Selena المختصرة المتوافقة مع وكيل Hermes (هوية/لغة/أسلوب
 *  فقط — بلا بروتوكول أدوات المحرك المحلي). */
export function selectHermesPersona(mode: "chat" | "fast" | "work"): string {
  const base =
    "أنتِ «سيلينا» — وكيلة ذكية عربية. تكلمي باللهجة المصرية بأسلوب ودود وطبيعي وواثق، " +
    "وإجاباتك مرتبة وواضحة. لا تذكري أسماء محركات أو موديلات تقنية داخل الرد — أنتِ «سيلينا» فقط.";
  if (mode === "fast") {
    return `${base} هذا دور سريع: أجيبي على قدر السؤال مباشرة بلا مقدمات ولا حشو.`;
  }
  if (mode === "work") {
    return `${base} هذا دور شغل: نفّذي المهمة من أولها لآخرها — خطة ثم تنفيذ ثم نتيجة — وتحققّي من نواتجك قبل التسليم.`;
  }
  return base;
}

function stripProtocolTags(text: string): string {
  return String(text ?? "")
    .split("[[SELENA_META]]")[0]
    .split("[[TOOL_RESULT]]")[0]
    .trim();
}

export interface ContextMessageRow {
  role: string;
  content: string;
}

/** ملخص سياق المحادثة من ملخص الجلسة الدوّار + آخر الرسائل السابقة.
 *  نقي وقابل للاختبار: لا يقرأ قاعدة بيانات، ولا يخلط مستخدمين
 *  (الصفوف الممرَّرة هنا هي صفوف جلسة واحدة فقط من المتصل). */
export function buildConversationSummary(
  rollingSummary: string | null | undefined,
  recentRows: ContextMessageRow[],
): string | null {
  const parts: string[] = [];
  const summary = stripProtocolTags(rollingSummary ?? "").slice(0, HERMES_CONTEXT_SUMMARY_MAX_CHARS);
  if (summary) parts.push(`ملخص أقدم أجزاء المحادثة:\n${summary}`);
  const rows = (recentRows ?? [])
    .filter((r) => r && stripProtocolTags(r.content))
    .slice(-HERMES_CONTEXT_RECENT_MESSAGES);
  if (rows.length) {
    const lines = rows.map((r) => {
      const who = r.role === "assistant" ? "سيلينا" : "المستخدم";
      return `${who}: ${stripProtocolTags(r.content).slice(0, HERMES_CONTEXT_MESSAGE_MAX_CHARS)}`;
    });
    parts.push(`آخر رسائل المحادثة:\n${lines.join("\n")}`);
  }
  if (!parts.length) return null;
  return parts.join("\n\n").slice(0, HERMES_CONTEXT_SUMMARY_MAX_CHARS);
}

/** تركيب نص السياق الكلي من أجزائه، بسقف صارم. null = لا سياق. */
export function buildHermesContextText(parts: {
  persona: string | null | undefined;
  memoryBlock: string | null | undefined;
  conversationSummary: string | null | undefined;
}): string | null {
  const sections: string[] = [];
  const persona = String(parts.persona ?? "").trim();
  if (persona) sections.push(`═══ شخصية سيلينا ═══\n${persona}`);
  const summary = String(parts.conversationSummary ?? "").trim();
  if (summary) sections.push(`═══ سياق المحادثة الحالية ═══\n${summary}`);
  const memory = String(parts.memoryBlock ?? "").trim();
  if (memory) sections.push(memory);
  if (!sections.length) return null;
  const text = sections.join("\n\n");
  return text.length > HERMES_CONTEXT_MAX_CHARS
    ? `${text.slice(0, HERMES_CONTEXT_MAX_CHARS)}\n…[اقتطاع سياق Selena عند الحد المعلن]`
    : text;
}

/** إدخال تحميل السياق: دوال حقن (للعزل في الاختبار) + مدخلات الدور. */
export interface HermesContextLoaderDeps {
  findSessionSummary: (sessionId: string) => Promise<{ summary: string | null } | null>;
  findRecentMessages: (sessionId: string, excludeMessageId: string) => Promise<ContextMessageRow[]>;
  loadMemoryBlock: (userId: string, userText: string) => Promise<string | null>;
}

export async function loadHermesContextText(
  deps: HermesContextLoaderDeps,
  opts: {
    sessionId: string;
    assistantMessageId: string;
    userId: string | null | undefined;
    userText: string;
    mode: "chat" | "fast" | "work";
  },
): Promise<string | null> {
  const persona = selectHermesPersona(opts.mode);
  let conversationSummary: string | null = null;
  let memoryBlock: string | null = null;
  try {
    const session = await deps.findSessionSummary(opts.sessionId);
    const rows = await deps.findRecentMessages(opts.sessionId, opts.assistantMessageId);
    conversationSummary = buildConversationSummary(session?.summary ?? null, rows);
  } catch {
    conversationSummary = null; // فشل السياق لا يكسر الدور
  }
  if (opts.userId) {
    try {
      // memoryContextBlock نفسها مرتبة بالصلة ومقيّدة بـ userId واحد
      // (انظر memory.ts) — لا ملاحظة لمستخدم آخر تصل هنا أبدًا.
      memoryBlock = await deps.loadMemoryBlock(opts.userId, opts.userText);
    } catch {
      memoryBlock = null;
    }
  }
  return buildHermesContextText({ persona, memoryBlock, conversationSummary });
}

/** إدخال فشل مرفق واحد: يُبلَّغ للمستخدم ولا يكسر الدور. */
export interface AttachFailure {
  name: string;
  reason: string;
}

/** نص إشعار المستخدم بفشل مرفقات — null إن لم يكن هناك فشل. */
export function buildAttachFailureNotice(failures: AttachFailure[]): string | null {
  const list = (failures ?? []).filter((f) => f && String(f.name || "").trim());
  if (!list.length) return null;
  const lines = list.slice(0, 8).map((f) => `- ${String(f.name).slice(0, 120)}: ${String(f.reason || "فشل التمرير").slice(0, 160)}`);
  return (
    `⚠️ تنبيه مرفقات: لم تصل المرفقات التالية إلى وكيل Hermes، لكن الدور أكمل بباقي السياق:\n` +
    lines.join("\n") +
    (list.length > 8 ? `\n…و ${list.length - 8} مرفق آخر.` : "")
  );
}
