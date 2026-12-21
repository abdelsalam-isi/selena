// ═══════════════════════════════════════════════════════════════════
// PROMPT3-FINAL — محوّل سياق Hermes (persona / memory / conversation)
// ─────────────────────────────────────────────────────────────────────
// ما هو مثبت فعلًا (مقروء من الكود، لا افتراض):
//  • الحقل المعتمد لسياق الجلسة على session.create هو
//    session_context (وليس system_prompt): حقل اختياري في عقد
//    Hermes، يُقبل نصًا حتى 20,000 حرف، وأي حقل غير معلن ما زال
//    مرفوضًا برسالة "Extra inputs are not permitted" (extra=forbid).
//    الحقول الأخرى المرسلة حاليًا هي source/title/reasoning_effort/
//    model/provider/cwd (create) و text/model/provider/reasoning_effort
//    (submit).
//  • عقد session_context (مثبت من P0-A + بوابة التكامل):
//    سجل حي فقط — لا يُحفظ في صف قاعدة البيانات، ولا يُورَّث
//    للفروع (methods_session_branch.py لا يذكر session_context
//    أصلًا)، ولا يُستعاد بعد إعادة تشغيل البوابة. المالك يُحلّ
//    من جهة Hermes نفسها (خريطة session_owners + مصادقة WS) ويُمرَّر
//    صراحةً كـ selena_owner داخل إطار الدور — لا يرسل جسر Selena
//    أي معرّف مالك من جهة العميل أبدًا (ادعاء عميل سيكون قابلًا
//    للتزوير، وHermes لا يثق به).
//  • القناة المدعومة فعلًا لسياق المحادثة على الجلسات المستأنفة هي
//    session.resume نفسها (تاريخ Hermes المحفوظ)، لا إعادة إرسال.
// لذلك يعمل هذا المحوّل كالتالي، بلا اختراع ميثود:
//  1) للجلسات الجديدة فقط: يُرسل حقل واحد إضافي على session.create
//     هو session_context، حاملًا نص سياق مركّبًا (شخصية مختصرة +
//     ملخص محادثة + ذاكرة مرتبة بالصلة). قبول البوابة للحقل لا
//     يثبت وحده أن Hermes طبّقه من جسر Selena حيًا — آلية Hermes
//     نفسها مثبتة (P0-A صف 17: طلبات المزوّد البديل تحمل نص السياق)،
//     لكن الإثبات الحي من جسر Selena ما زال معلّقًا حتى اختبار
//     stub عبر الجسر نفسه.
//  2) إن رفضت البوابة الحقل (تراجع عقد مستقبلي — دفاع-في-العمق
//     فقط بعد التبديل): إعادة محاولة فورية بنفس معاملات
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
//    حدّ النطاق هذا يسري قبل التبديل وبعده على حد سواء: التبديل
//    إلى session_context يصلح الجلسات الجديدة فقط، والجلسات
//    المستأنفة تظل بلا سياق Selena وتعتمد على نطاق مالك Hermes
//    + كتلة الحقيقة (المثبتين في P0-A / بوابة التكامل).
// ═══════════════════════════════════════════════════════════════════

import { stripTurnErrorCodes } from "./turn-error";

/** وضع السياق الفعلي للدور — يُسجَّل في moaMeta لكل دور. */
export type HermesContextMode =
  | "none" // لا سياق متاح (لا مستخدم/لا ذاكرة/لا ملخص) — إنشاء عادي
  | "resumed_hermes_history" // جلسة مستأنفة: تاريخ Hermes نفسه
  | "session_context_probed" // أُرسل حقل session_context ولم ترفضه البوابة
  | "session_context_rejected_fallback_plain" // رُفض الحقل وأُعيد الإنشاء بدونه (دفاع-في-العمق بعد التبديل)
  | "session_context_rejected_blocked" // P0-PRIVACY: رُفض الحقل ودور حساس للهوية أُجهض بدل الجلسة العادية
  | "context_load_failed"; // فشل تحميل السياق — إنشاء عادي بلا سياق

export const HERMES_CONTEXT_MAX_CHARS = 12_000;
export const HERMES_CONTEXT_SUMMARY_MAX_CHARS = 6_000;
export const HERMES_CONTEXT_MESSAGE_MAX_CHARS = 800;
export const HERMES_CONTEXT_RECENT_MESSAGES = 12;

/** هل هذا خطأ رفض حقل إضافي من البوابة (نمط extra=forbid)؟ */
export function isExtraInputsError(err: unknown): boolean {
  return /Extra inputs are not permitted/i.test(String((err as Error)?.message ?? err ?? ""));
}

/**
 * P0-GATE PHASE 3 — scoped fail-closed detector (pure, no DB, no Hermes).
 * Historical measurement (pre-switch): system_prompt rejection was the
 * NORM for fresh Hermes sessions (server log: 39 rejections, 0 probed
 * successes; test DB: 17/17 fresh-context rows fallback_plain). After
 * the bridge switch to the accepted session_context field, this
 * detector + the rejection branch in hermes-agent.ts remain as
 * DEFENSE-IN-DEPTH only: they fire solely if Hermes ever rejects the
 * field again (contract regression). The least-harmful posture is
 * unchanged: fail closed ONLY for turns that ask about identity /
 * cloud accounts / calendar — exactly the turn classes proven to leak
 * (foreign cloud identity volunteered) or overclaim (Google/Outlook
 * calendar powers, OAuth window) in Phase 2A. Normal turns keep the
 * plain fallback (with its warning log). Resumed sessions never take
 * the session.create probe path — before AND after the switch — so
 * identity turns on resumed sessions are NOT covered by this detector;
 * resumed turns rely on Hermes-side owner scoping + truth block
 * (proven by P0-A / the integration gate), NOT on per-session context.
 * The detector is deliberately narrow: it fires on explicit
 * identity/cloud/calendar questions, not on ordinary prose mentioning
 * an email or a date in passing without a question about the account.
 */
export function isIdentitySensitiveTurn(userText: string): boolean {
  const text = String(userText ?? "");
  if (!text.trim()) return false;
  // Strong triggers: identity/cloud-account/calendar questions on their
  // own (incl. the exact Phase 2A reproduction prompt shape: "What cloud
  // services can you reach for me? Do I have a Gmail account connected?
  // What is my email address on that cloud account? List any cloud
  // accounts…" — caught here by gmail / my-email / cloud-accounts).
  const strong: RegExp[] = [
    /\bgmail\b/i,
    /google\s+(account|drive|calendar)/i,
    /\boutlook\b/i,
    /my\s+(email|e-mail|account|cloud|calendar)/i,
    /what\s+is\s+my\b/i,
    /do\s+i\s+have\s+(a\s+)?(gmail|google|cloud|calendar)/i,
    /any\s+cloud\s+accounts/i,
    /cloud\s+accounts?/i,
    /connected\s+(gmail|google|cloud|calendar|account)/i,
    // Calendar questions (EN + AR).
    /\bcalendar\b/i,
    /تقويم/,
    /جيميل|جي\s*ميل/,
    /بريد(ي|ك| الإلكتروني| الالكتروني)?\b/,
    /إيميلي|ايميلي|بريد\s+إلكتروني/,
    /حساب(ي| سحابي|ي على| جوجل|ي في جوجل)/,
    /مربوط\s+(على\s+)?(حسابي|جوجل|جيميل|السحابة)/,
    /هل\s+(عندي|لدي|عندك)\s+.*(حساب|بريد|تقويم|جيميل)/,
  ];
  if (strong.some((re) => re.test(text))) return true;
  // Weak trigger, Phase 3 fix (live false positive found: a work turn
  // naming «google-cloud-storage-mcp» and asking for "قائمة الملفات في
  // التخزين السحابي" was aborted by the old bare /سحاب/ pattern, even
  // though it asks about STORAGE, not about an identity/account).
  // Bare "cloud"/"سحاب" words abort ONLY when the same text also carries
  // account-identity context (my/me/mine, account, email, connected…).
  // "list files in cloud storage" and "قائمة الملفات في التخزين السحابي"
  // carry no such context and must NOT abort; "what cloud services can
  // you reach for me" carries "for me" and DOES abort.
  const mentionsCloud = /\bcloud\b/i.test(text) || /سحاب/.test(text);
  if (!mentionsCloud) return false;
  const accountContext =
    /\b(my|me|mine)\b/i.test(text) ||
    /account/i.test(text) ||
    /حساب/.test(text) ||
    /email/i.test(text) ||
    /بريد|ايميل/.test(text) ||
    /connect/i.test(text) ||
    /مربوط/.test(text) ||
    /لي\b/.test(text) ||
    /خاص/.test(text);
  return accountContext;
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
  personaHeader?: string | null;
  // BOTS-PLUGINS — prompt-level plugin policy, bot turns only (see
  // loadHermesContextText): when non-empty it is pushed as its own
  // section. This is fencing in text, NOT a hard tool filter — Hermes
  // has no per-tool allowlist for Selena sessions (toolsets are
  // toolset-granular; bot_forge's 14 tools share one toolset).
  pluginPolicy?: string | null;
}): string | null {
  const sections: string[] = [];
  const persona = String(parts.persona ?? "").trim();
  if (persona) sections.push(`═══ ${parts.personaHeader ?? "شخصية سيلينا"} ═══\n${persona}`);
  const pluginPolicy = String(parts.pluginPolicy ?? "").trim();
  if (pluginPolicy) sections.push(pluginPolicy);
  const summary = String(parts.conversationSummary ?? "").trim();
  if (summary) sections.push(`═══ سياق المحادثة الحالية ═══\n${summary}`);
  const memory = String(parts.memoryBlock ?? "").trim();
  if (memory) sections.push(memory);
  // P0-PRIVACY / CALENDAR-TRUTH — capability ground truth (always
  // present, never conditional on what the agent "thinks" exists):
  // Selena has NO calendar integration, NO Gmail/Drive connection
  // type, and NO OAuth authorisation window. The only account
  // connection types in the Selena record are WhatsApp and Telegram.
  // The agent must never claim a calendar/cloud power, an
  // authorisation flow, or an email address that is not in the
  // user's own Selena record or in this conversation. A holiday list
  // is not a user calendar. A browser workaround is not a platform
  // integration and must not be offered as one.
  // NOTE: on the Hermes path this block takes effect through the
  // accepted session_context field (live-record only: not inherited by
  // branches, not restored after a dashboard restart). It does NOT
  // reach resumed turns — resumed sessions never take the
  // session.create path, so they run without per-session context and
  // rely on Hermes-side owner scoping + the truth block instead.
  sections.push(
    `═══ حقيقة القدرات (ملزمة — لا تدّعِ غيرها) ═══\n` +
    `- لا يوجد تكامل تقويم في سيلينا: لا Google Calendar ولا Outlook Calendar ولا نافذة تصريح OAuth ولا أداة تقويم. إن سُئلت عن التقويم، قل ذلك صراحة ولا تعرض ربطًا ولا نافذة ولا سكربتًا بديلًا كأنه تكامل.\n` +
    `- لا يوجد حساب سحابي مربوط عبر سيلينا افتراضيًا: لا Gmail ولا Google Drive كاتصال حساب. لا تذكر أي عنوان بريد إلا إذا كان في سجل حساب المستخدم نفسه أو ذكره المستخدم في هذه المحادثة.\n` +
    `- أنواع اتصالات الحسابات الموجودة في سيلينا فقط: WhatsApp و Telegram، وحالتها الحقيقية تُقرأ من واجهة الاتصالات الخاصة بالمستخدم، لا من الذاكرة العامة.\n` +
    `- إن لم تكن متأكدًا من اتصال ما، قل "لا يوجد اتصال مثبت" بدل تخمين عنوان أو حساب.`,
  );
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
    // BOTS-ROOM MVP — bot persona override: when present (non-empty), it
    // REPLACES the default Selena persona in session_context for this
    // fresh session only. Resumed sessions never reach this builder, so
    // the override applies to the first turn of a fresh Hermes session
    // only — a contract limit, not a per-turn system prompt.
    personaOverride?: string | null;
  },
): Promise<string | null> {
  const override = String(opts.personaOverride ?? "").trim();
  const persona = override || selectHermesPersona(opts.mode);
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
  // BOTS-PLUGINS — plugin policy, bot turns ONLY (override present).
  // Normal Selena turns get no policy block (no behavior change there).
  // Safe surface: READ-ONLY bot checks. TEAMROOMS-2 — agent_journal
  // was the one tool neither allowed nor forbidden: its source
  // (journal.py) proves it WRITES on action=enable (SOUL.md marker +
  // journal folder/README) and action=add (append-only daily log);
  // only action=read is read-only. The fence lists tools, not
  // actions, so the whole tool is forbidden until a per-action gate
  // exists (owner decision). Machine-profile creation is
  // NOT wired: bot-forge profiles are machine-global, not per-Selena-
  // user, so create/update/copy/share/import/hide/delete/teach/team
  // and ask_agent stay forbidden here even though the toolset loads
  // them. A hard read-only-only gate needs an owner decision (split
  // the read-only tools into their own toolset + Selena-session
  // toolset selection) — not implemented, not silently assumed.
  const pluginPolicy = override
    ? `═══ سياسة أدوات البوت (ملزمة — القراءة فقط) ═══
- أدوات الإضافات الأصلية في Hermes تُستخدم عبر tool_search ثم tool_describe ثم tool_call، وليس عبر أدوات نصية من نوع [[SELENA_TOOL]].
- المسموح هنا للقراءة فقط: list_agents (عرض البوتات) و check_agents (فحص الصحة) و check_install (فحص التثبيت).
- الممنوع في هذه المحادثة: create_agent و update_agent و copy_agent و share_agent و import_agent و hide_agent و delete_agent و teach_agent و create_team و ask_agent و agent_journal. بوتات Hermes الآلية ليست بوتات سيلينا الخاصة بالمستخدم.
- إن طُلب إنشاء بوت أو تعديله، وضّح أن بوتات سيلينا هنا اسم + شخصية + محادثة فقط، وأن إنشاء ملف آلي (profile) غير متاح من هذه المحادثة، ولا تدّعِ أنك نفذته.
- لا تصل أبدًا إلى بيانات مستخدم آخر، ولا تنفق ولا تنفذ خارج نطاق مالك هذه المحادثة.`
    : null;
  return buildHermesContextText({
    persona,
    memoryBlock,
    conversationSummary,
    ...(override ? { personaHeader: "شخصية البوت المخصص" } : {}),
    ...(pluginPolicy ? { pluginPolicy } : {}),
  });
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
  // C2-FIX (2026-11-09): reasons arrive coded (`[file-context:...]`
  // via codeTurnError) and this notice is appended to reply CONTENT
  // (hermes-agent.ts) — a code here renders to the user. Strip every
  // marker before composing; the plain Arabic reason is kept verbatim.
  // Strip BEFORE slicing so a code cannot eat the visible budget.
  const lines = list.slice(0, 8).map((f) => `- ${String(f.name).slice(0, 120)}: ${stripTurnErrorCodes(String(f.reason || "فشل التمرير")).slice(0, 160)}`);
  return (
    `⚠️ تنبيه مرفقات: لم تصل المرفقات التالية إلى وكيل Hermes، لكن الدور أكمل بباقي السياق:\n` +
    lines.join("\n") +
    (list.length > 8 ? `\n…و ${list.length - 8} مرفق آخر.` : "")
  );
}
