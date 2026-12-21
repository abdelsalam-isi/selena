// ═══════════════════════════════════════════════════════════════════
// متجر سيلينا (zustand) — حالة الواجهة كلها: العرض، الشات المتدفق،
// المهام، الإعدادات، الثيم. السوكت بتاع الوضع الحي خارج المتجر
// (singleton على مستوى الموديول) عشان مايتعملش serialization للحالة.
// ═══════════════════════════════════════════════════════════════════
import { create } from "zustand";
import { toast } from "@/hooks/use-toast";
import { MODEL_ROSTER, TASK_ENGINES } from "./models";
import {
  selenaApi,
  sseSubscribe,
  SelenaApiError,
  IS_PROD_BACKEND,
  type Capabilities,
  type ConversationSummary,
  type HermesCatalogUi,
  type PetProfileUi,
  type RosterEntry,
  type SelenaSettings,
  type ThinkingLevel,
  type ToolEventUi,
  type UiAttachment,
  type UiMessage,
  type UiTask,
  type VoiceOption,
} from "./client";
import type { PlatformUser } from "./types";
import type { AnnouncementState } from "./announcement-gate-logic";
import {
  parseClarifyRequest,
  type ClarifyConfirmPayload,
  type ClarifyRequest,
  type ClarifySettledReceipt,
} from "./clarify";
import {
  hermesStatusText,
  hermesToolEventRecord,
  mergeHermesToolEvent,
  applyDelegationEvent,
  mergeDelegationRoster,
  delegationHasLive,
  type DelegationState,
  type SubagentSseEvent,
} from "./hermes-tool-labels";
import {
  applySupervisorEvents,
  supervisorEventCursor,
  type SupervisorChild,
  type SupervisorChildResult,
  type SupervisorRun,
  type SupervisorTokens,
} from "./supervisor-tasks";
import { DUPLICATE_LIVE_TURN_AR, isDuplicateLiveTurnError, stripTurnErrorCode } from "./turn-error";
import { isDuplicateOfLiveTurn } from "./duplicate-send";
import { migrateLegacyAccentKey } from "./theme-catalog";


// ERR-AR (أمر المالك 2026-10-07): ممنوع أي رسالة إنجليزية خام من المزوّد
// تظهر للمستخدم — كل خطأ يتترجم لرسالة عربية قصيرة ومفيدة.
function friendlyError(raw: string): string {
  // FLICKER-FIX (2026-11-09): a [stage:class] measurement code must
  // never reach the user — strip it before any mapping below.
  const t = stripTurnErrorCode(raw);
  if (!t) return "حصلت مشكلة مؤقتة — جرّب تاني بعد لحظات";
  if (/402|credit|billing|insufficient|requires available credits|wallet|payment/i.test(t))
    return "الموديل ده مش متاح للحظة (رصيد المزوّد) — بنحوّلك تلقائيًا لموديل شغال. جرّب تاني 👌";
  if (/429|rate.?limit|too many requests/i.test(t)) return "استنى شوية وجرّب تاني ⏳";
  if (/timeout|timed out|ETIMEDOUT|aborted|ECONNRESET/i.test(t)) return "الرد اتأخر شوية — جرّب تاني";
  if (/401|403|unauthor|forbidden|invalid api key/i.test(t)) return "محاولة الدخول انتهت — سجّل دخول من جديد";
  if (/no usable api key|missing .*key|api key/i.test(t)) return "في إعداد ناقص عندنا — تم إبلاغ الإدارة";
  if (/empty completion|no result/i.test(t)) return "الموديل مرجّعش رد — جرّب تاني";
  if (/access denied|do not have permission|forbidden|permission denied|not authorized|403/i.test(t)) return "المزوّد رفض الطلب (صلاحية/رصيد) — بحوّلك لموديل تاني تلقائيًا. جرّب تاني 👌";
  // TEMP-ERROR-FIX (2026-11-08): رسالة مكررة أثناء دور حي — مش فشل
  // حقيقي؛ الرد الأول لسه شغال. لازم تتفحص قبل الـcatch-all اللي تحت
  // (أي خطأ إنجليزي خام كان بيتحوّل لـ«حصلت مشكلة مؤقتة — جرّب تاني»).
  if (isDuplicateLiveTurnError(t)) return DUPLICATE_LIVE_TURN_AR;
  if (/[A-Za-z]{4,}/.test(t) && !/[؀-ۿ]/.test(t)) return "حصلت مشكلة مؤقتة — جرّب تاني";
  return t.length > 160 ? t.slice(0, 160) + "…" : t;
}

export type SelenaView = "chat" | "tasks";
// PARITY-B4 (§1 — فصل Chat/Fast/Work): ثلاث تجارب منفصلة للمستخدم.
// chat = مساعد سيلينا الكامل (أدوات خفيفة + سياق ضخم)
// fast = ردود سريعة خفيفة (سياق صغير — بلا حلقة أدوات)
// work = شات الشغل (كل قدرات هيرمس: أدوات/مهارات/MCP/MoA)
// البنية المشتركة تحت (جسر هيرمس نفسه) ≠ دمج التجارب فوق.
export type ChatMode = "chat" | "fast" | "work"; // B5-PATCH ٤: "chat" قيمة قديمة للتوافق بس — الواجهة سريع/شغل

// HIDE-QUICK-CHAT (2026-11-09 — أمر المالك: إخفاء وضع السريع نهائيًا):
// الوضع السريع (fast — وخليفته القديم chat) للسوبر أدمن فقط. أي مستخدم
// عادي — أو غياب المستخدم — يبقى في وضع الشغل. Fail-closed.
function fastAllowedFor(user: PlatformUser | null): boolean {
  return user?.role === "superadmin";
}
export type SelenaOverlay = "rpc" | "library" | "settings" | null;

export const DRAFT_KEY = "__draft__";

// stream closers live outside the store (messageId → close fn)
const streamClosers = new Map<string, () => void>();

// PROMPT3-FINAL — استعادة آخر جلسة: الحفظ مقفول حتى تُطبَّق الاستعادة
// في الإقلاع، وإلا كان اختيار الإقلاع الافتراضي يطمس السجل قبل قراءته.
// الحفظ fire-and-forget ولا يحظر أي إجراء أبدًا.
let lastSessionPersistEnabled = false;
function persistLastSession(patch: Record<string, unknown>) {
  if (!lastSessionPersistEnabled) return;
  void selenaApi.saveLastSession(patch);
}

function staticRoster(paying: boolean): RosterEntry[] {
  return MODEL_ROSTER.map((m) => ({ ...m, unlocked: !m.paidOnly || paying }));
}

function staticEngines(): Capabilities["taskEngines"] {
  return TASK_ENGINES.map((e) => ({ ...e }));
}

function applyTheme(theme: "dark" | "light") {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.classList.toggle("dark", theme === "dark");
  el.classList.toggle("light", theme === "light");
}

export interface SendAttachment {
  name: string;
  mime: string;
  dataBase64: string;
  dataUrl: string;
  // (UPLOAD-POLICY 2026-10-05) المعرّف بعد الرفع على مساحة المستخدم —
  // ⚠ الرسالة متتبعتش غير لما كل المرفقات تاخد fileId (العدّاد).
  fileId?: string;
  // حجم البايتات الأصلي (لحساب الإجمالي مقابل سقف الطلب 200MB)
  size?: number;
}

/** IMPL-A1 (2026-10-18) — باقة مختارة للدفع من صفحة الاشتراكات.
 *  السعر مستخرج من نص priceAr الجاي من plans API (مش hardcoded). */
export interface PlanPaymentIntent {
  planId: string;
  planNameAr: string;
  priceEgp: number | null;
  /** OFFER-50: السعر الأصلي قبل الخصم (null = بلا عرض) + وصف العرض. */
  originalPriceEgp?: number | null;
  offerLabelAr?: string | null;
}

interface SelenaStore {
  // ── shell ──
  booted: boolean;
  /** FIXES-8-9 (boot): last boot failure message, or null. The UI shows
   *  an error + retry instead of an infinite splash when boot fails. */
  bootError: string | null;
  view: SelenaView;
  chatMode: ChatMode; // سريع | شغل — تجربتان منفصلتان (B5-PATCH ٤: الشات العادي اتشال)
  page: string | null; // صفحة المنصة المفتوحة (overlay)
  // ANNOUNCE-2026-11-15 (CANDIDATE): إعلان العرض داخل الشات — الحالة
  // يعيّنها AnnouncementGate من /selena/api/announcements/status،
  // ويرسمها ChatView فوق الـComposer. null = لا بطاقة.
  announcement: AnnouncementState | null;
  setAnnouncement: (a: AnnouncementState | null) => void;
  clearAnnouncement: () => void;
  // IMPL-A1 (2026-10-18): نية دفع باقة اشتراك (ephemeral) — صفحة الاشتراكات
  // بتحطها قبل openPage("topup") وtopup بياخدها مرة واحدة عند الفتح (take)
  // ويشتغل وضع «دفع باقة»؛ أي دخول تاني للصفحة = شحن كريدتس عادي.
  planPayment: PlanPaymentIntent | null;
  // V2-BUILD — تعبئة صفحة فيديوهات الشرح من ملفاتي (تُؤخذ مرة واحدة)
  videoPrefill: { fileId: string; fileName: string } | null;
  setVideoPrefill: (v: { fileId: string; fileName: string } | null) => void;
  takeVideoPrefill: () => { fileId: string; fileName: string } | null;
  overlay: SelenaOverlay;
  sidebarOpen: boolean;
  sidebarCollapsed: boolean;
  liveOpen: boolean;
  /** SCREEN-IN-SELENA (2026-11-09): طبقة الشاشة مفتوحة؟ (سوبر أدمن بس). */
  screenOpen: boolean;
  setScreenOpen: (open: boolean) => void;
  /** BETA-GATE 2026-10-19 (أمر المالك): نافذة «الوضع الحي لسه بيتا» */
  liveBetaNotice: boolean;
  theme: "dark" | "light";

  // ── user + roster + settings ──
  user: PlatformUser | null;
  roster: RosterEntry[];
  paying: boolean;
  chatModel: string | null;
  workModel: string | null; // موديل شات الشغل — السوبر أدمن بس (أمر المالك V25)
  // T5 — كتالوج هيرمس الحقيقي (كل الموديلات/المزودين + توفّر المستخدم)
  catalog: HermesCatalogUi | null;
  // T5 — مزوّد هيرمس المختار مع الموديل (slug أو null — التدوير الذكي)
  chatModelProvider: string | null;
  workModelProvider: string | null;
  settings: SelenaSettings;
  voices: VoiceOption[];
  thinkingLevel: ThinkingLevel; // V26 — زرار التفكير جوه الصندوق (أي مستخدم)
  // WELCOME-50 (أمر المالك 2026-10-19): المتبقي من الرسايل الترحيبية
  // (٥٠ بلا أي قيود غير الملفات) — null = منتهية/غير معروفة.
  welcomeRemaining: number | null;
  welcomeToastShown: boolean;
  capabilities: Capabilities | null;
  // VAULT-PROMPT (2026-10-07) — برومبت سيرفر→عميل (خزنة/كود)
  promptRequest: { requestId: string; method: string; params: Record<string, unknown> } | null;
  answerPrompt: (value: string | null) => Promise<void>;
  // ASK-AND-CHOOSE (W08/F7 2026-11-15) -- كارت الاختيار (سيرفر->عميل):
  // clarifyRequest بيوصل من SSE clarify.request؛ answerClarify بتبعت
  // الإجابات المهيكلة لمسار الـprompt وبتـرجّع إيصال التسوية (أو null
  // لو فشلت -- الكارت بيفضل حي والخطأ بيظهر جواه بالعربي). skipClarify
  // بتسوّي من غير إجابات (التقرير الافتراضي) وبتـرجّع الإيصال برضه.
  clarifyRequest: ClarifyRequest | null;
  clarifyError: string | null;
  answerClarify: (payload: ClarifyConfirmPayload) => Promise<ClarifySettledReceipt | null>;
  skipClarify: () => Promise<ClarifySettledReceipt | null>;
  capEngines: Capabilities["taskEngines"];
  // B5-PATCH (٥-٦): رؤية صفحات المنصة — المصدر: GET /selena/api/
  // pages-visibility (جدول Setting — بقا عبر إعادة التشغيل). السوبر
  // أدمن بيشوف المخفي دايمًا؛ العادي مش بيشوفه في التنقل ولا يفتحه.
  hiddenPages: string[];
  setPageHidden: (pageId: string, hidden: boolean) => Promise<void>;

  // ── conversations ──
  conversations: ConversationSummary[];
  conversationsLoading: boolean;
  activeConversationId: string | null;
  messages: Record<string, UiMessage[]>;
  messagesLoading: boolean;
  // EXECUTION-R3: F6 metadata per conversation (total/truncated from
  // GET /selena/api/conversations/[id]); absent = not loaded / not cut.
  conversationMeta: Record<string, { total: number; truncated: boolean }>;
  // PARITY-B3 (§21-30 — concurrent tasks): الحالة الشغّالة بقت لكل
  // محادثة مستقلة — streamingConvId اتشال كقفل عالمي. مصدر الحقيقة هو
  // حالة رسايل كل محادثة (streaming/waiting). أي محادثة تانية (أو شات
  // جديد) تقدر تبعت فورًا والدور الشغال في الأولى بيكمل server-side.
  isConversationStreaming: (convKey: string | null) => boolean;
  streamingConversations: () => string[];

  // ── V29-PET — البتكس في الشات (نقاط ٤٠-٤٤) ──
  petProfile: PetProfileUi | null; // بروفايل بتكس المستخدم (per-user)
  petState: string | null; // آخر حالة بتكس من أحداث السيرفر (type:"pet")
  speakingMessageId: string | null; // التشغيل الصوتي لرسالة شغال (زرار السبيكر)
  // SURVEY-REPLY-TO-CHAT — الرد الصريح على رسالة رد الاستطلاع: الرسالة
  // المستهدفة + مقتطفها (لشريحة «ردًا على…» فوق الصندوق).
  replyTarget: { conversationId: string; messageId: string; excerpt: string } | null;

  // ── tasks ──
  tasks: UiTask[];
  tasksLoading: boolean;
  activeTaskId: string | null;
  // PROMPT3-FINAL — استعادة آخر جلسة (مصدر DB عبر /last-session):
  // مصدر الاستعادة الأخيرة + تعارض الرابط المباشر + حالة آخر مهمة
  // (لعرض "انتهت أثناء غيابك" بدل استعادة مهمة منتهية كنشطة).
  lastSessionSource: string | null;
  lastSessionConflict: string | null;
  lastTaskStatus: string | null;

  // ── Phase 4 (Selena like Muse) C-5 — مهام المشرف / الأبناء ─────
  // شريحة المتجر لعرض المشرف: التشغيلات + أبناء كل تشغيل + نتائجهم +
  // رموزهم. التحديث الحي عبر مؤشر أحداث `muse_events` (after_id) —
  // نفس مسار أحداث التفويض (applyDelegationEvent): تُجلَب الأحداث
  // الجديدة من المسار الرفيع /selena/api/muse-tasks وتُطبَّق بالمخفّض
  // النقي applySupervisorEvents، مع إعادة تحميل كاملة عند أحداث
  // الولادة/النهاية حتى لا يفوت العرض أي طفل. لا صفحة جديدة هنا —
  // العرض داخل صفحة المهام الموجودة فقط.
  supervisorRuns: SupervisorRun[];
  supervisorRunsLoading: boolean;
  supervisorChildren: Record<string, SupervisorChild[]>;
  supervisorResults: Record<string, SupervisorChildResult | null>;
  supervisorTokens: Record<string, SupervisorTokens | null>;
  supervisorEventsCursor: Record<string, number>;
  supervisorLoading: boolean;
  supervisorError: string | null;

  // ── actions ──
  boot: () => Promise<void>;
  refreshUser: () => Promise<void>; // V26 — تحديث الباقة فورًا بعد قبول طلب الدفع
  setView: (v: SelenaView) => void;
  setChatMode: (m: ChatMode) => Promise<void>;
  openPage: (id: string) => void;
  closePage: () => void;
  // IMPL-A1 — شحن/دفع باقة (شوف PlanPaymentIntent فوق)
  startPlanPayment: (p: PlanPaymentIntent) => void;
  takePlanPayment: () => PlanPaymentIntent | null;
  openOverlay: (o: Exclude<SelenaOverlay, null>) => void;
  closeOverlay: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setLiveOpen: (open: boolean) => void;
  /** فتح/قفل تنبيه البيتا بتاع الوضع الحي */
  setLiveBetaNotice: (open: boolean) => void;
  toggleTheme: () => void;
  logout: () => Promise<void>;

  refreshConversations: () => Promise<void>;
  refreshRoster: () => Promise<void>;
  refreshConversationMessages: (convId: string) => Promise<void>;
  selectConversation: (id: string) => Promise<void>;
  newConversation: () => void;
  renameConversation: (id: string, title: string) => Promise<void>;
  togglePinConversation: (id: string, pinned: boolean) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;

  sendMessage: (
    text: string,
    attachments?: SendAttachment[],
    // V35 (§8) — ملفات مكتبة مختارة صراحةً: بتوصل كـIDs (الملكية
    // بتتحقق على السيرفر) وبتحدد نطاق المهمة.
    libraryFiles?: { fileId: string; name: string; mime: string }[],
    // Track 5 — خيارات الرسائل المتعددة: رد صريح على رسالة معينة
    opts?: { replyToMessageId?: string | null }
  ) => Promise<void>;
  retryLast: (convId: string) => Promise<void>;
  // V29 — إلغاء الدور الشغال (زرار الإيقاف في الكومبوزر/جنب الرسالة)
  cancelActiveRun: () => Promise<void>;

  // (IMPL-20261017 · W2-A) تحكم الوكلاء الفرعيين — النداءات بتوصل لجسر
  // هيرمس الحي عبر /selena/api/rpc (subagent.interrupt/steer على WS الدور
  // نفسه). الرجوع false = فشل (التوست العربي بيطلع من هنا) — الكارت
  // بيتحكم في حالة الانتظار بنفسه.
  subagentStop: (convId: string, subagentId: string) => Promise<boolean>;
  subagentSteer: (convId: string, subagentId: string, text: string) => Promise<boolean>;

  setChatModel: (modelId: string | null, provider?: string | null) => Promise<void>;
  setWorkModel: (modelId: string | null, provider?: string | null) => Promise<void>;
  setVoice: (voice: string) => Promise<void>;
  setThinkingLevel: (level: ThinkingLevel) => Promise<void>;
  refreshVoices: () => Promise<void>; // V26 — أصوات المزود الافتراضي الجديد
  refreshCapabilities: () => Promise<void>;
  refreshPageVisibility: () => Promise<void>; // B5-PATCH (٥): حالة رؤية الصفحات من السيرفر

  // V29-PET — البتكس في الشات
  setSpeakingMessage: (messageId: string | null) => void; // بيتنادى من message-item
  setReplyTarget: (t: { conversationId: string; messageId: string; excerpt: string } | null) => void; // SURVEY-REPLY-TO-CHAT — بيتنادى من message-item
  loadPetProfile: () => Promise<void>;
  savePetProfile: (patch: Partial<PetProfileUi>) => Promise<void>;

  loadTasks: () => Promise<void>;
  createTask: (goal: string, engine: string, models: string[]) => Promise<void>;
  selectTask: (id: string | null) => void;
  cancelTask: (id: string) => Promise<void>;

  // Phase 4 C-5 — مهام المشرف (الواجهة: قائمة/توجيه/إلغاء/انتظار/قراءة نتيجة)
  loadSupervisorRuns: () => Promise<void>;
  loadSupervisorChildren: (runId: string) => Promise<void>;
  loadSupervisorResult: (childId: string) => Promise<SupervisorChildResult | null>;
  loadSupervisorTokens: (runId: string) => Promise<void>;
  pollSupervisorEvents: (runId: string) => Promise<void>;
  refreshSupervisorRun: (runId: string) => Promise<void>;
  sendSupervisorMessage: (childId: string, runId: string, message: string) => Promise<boolean>;
  cancelSupervisorChild: (childId: string, runId: string, reason?: string) => Promise<boolean>;
  waitSupervisorChild: (childId: string, runId: string) => Promise<SupervisorChildResult | null>;
}

function upsertMessage(
  messages: Record<string, UiMessage[]>,
  convId: string,
  msg: UiMessage
): Record<string, UiMessage[]> {
  const list = messages[convId] ?? [];
  const idx = list.findIndex((m) => m.id === msg.id);
  const next = idx >= 0 ? list.map((m) => (m.id === msg.id ? msg : m)) : [...list, msg];
  return { ...messages, [convId]: next };
}

function patchMessage(
  messages: Record<string, UiMessage[]>,
  convId: string,
  messageId: string,
  patch: Partial<UiMessage>
): Record<string, UiMessage[]> {
  const list = messages[convId];
  if (!list) return messages;
  return {
    ...messages,
    [convId]: list.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
  };
}

export const useSelena = create<SelenaStore>((set, get) => ({
  booted: false,
  bootError: null,
  view: "chat",
  // أمر المالك (2026-10-07): «شغل» هو الوضع الوحيد — السريع اتشال
  chatMode: "work",
  page: null,
  announcement: null, // ANNOUNCE-2026-11-15 (CANDIDATE)
  planPayment: null, // IMPL-A1 — نية دفع باقة (بتتاخد مرة واحدة من topup)
  videoPrefill: null,
  overlay: null,
  sidebarOpen: false,
  sidebarCollapsed: false,
  liveOpen: false,
  screenOpen: false,
  liveBetaNotice: false,
  theme: "light",

  user: null,
  roster: staticRoster(false),
  paying: false,
  chatModel: null,
  workModel: null,
  catalog: null, // T5 — بيتحط من /models عند الإقلاع
  chatModelProvider: null,
  workModelProvider: null,
  settings: { lang: "ar", voice: "tongtong", chatModel: null, thinkingLevel: "none" },
  voices: [
    { id: "tongtong", labelAr: "صوت سيلينا الأساسي" },
    { id: "xiaochen", labelAr: "صوت هادئ" },
  ],
  thinkingLevel: "none",
  // WELCOME-50 (أمر المالك 2026-10-19): المتبقي من الرسايل الترحيبية
  // (٥٠ بلا أي قيود غير الملفات) — null = منتهية/غير معروفة.
  welcomeRemaining: null,
  welcomeToastShown: false,
  capabilities: null,
  promptRequest: null,
  clarifyRequest: null,
  clarifyError: null,
  capEngines: staticEngines(),
  // B5-PATCH (٥): كل الصفحات ظاهرة افتراضيًا — الأدمن ممكن يخفي
  hiddenPages: [],

  conversations: [],
  conversationsLoading: false,
  activeConversationId: null,
  messages: {},
  messagesLoading: false,
  conversationMeta: {},

  // PARITY-B3 — محددات الحالة لكل محادثة (بدل القفل العالمي)
  isConversationStreaming: (convKey) => {
    if (!convKey) return false;
    const list = get().messages[convKey] ?? [];
    return list.some((m) => m.role === "assistant" && m.status === "streaming");
  },
  streamingConversations: () => {
    const out: string[] = [];
    for (const [key, list] of Object.entries(get().messages)) {
      if (list.some((m) => m.role === "assistant" && m.status === "streaming")) out.push(key);
    }
    return out;
  },

  // V29-PET — البتكس في الشات
  petProfile: null,
  petState: null,
  speakingMessageId: null,
  replyTarget: null,

  tasks: [],
  tasksLoading: false,
  activeTaskId: null,
  lastSessionSource: null,
  lastSessionConflict: null,
  lastTaskStatus: null,

  // Phase 4 C-5 — مهام المشرف (ابتداءً: لا تشغيلات ولا أبناء)
  supervisorRuns: [],
  supervisorRunsLoading: false,
  supervisorChildren: {},
  supervisorResults: {},
  supervisorTokens: {},
  supervisorEventsCursor: {},
  supervisorLoading: false,
  supervisorError: null,

  // ── boot (spec §11) ──
  boot: async () => {
    // theme first (no flash)
    // DEFAULT-LIGHT (owner order 2026-11-08): no stored mode -> light.
    // migrateLegacyAccentKey() runs first: the accent id used to share the
    // `selena-theme` key, and a stored "dark" must never be clobbered by it.
    if (typeof window !== "undefined") {
      migrateLegacyAccentKey();
      const saved = window.localStorage.getItem("selena-theme");
      const theme = saved === "dark" ? "dark" : "light";
      applyTheme(theme);
      set({ theme });
    }
    let me: PlatformUser | null = null;
    try {
      me = await selenaApi.me();
    } catch {
      // P0-B (20261002): in production the boot is FAIL-CLOSED — a network
      // error must never drop the visitor into an anonymous guest chat
      // (the old behavior). One quick retry, then the honest login page.
      if (IS_PROD_BACKEND) {
        try {
          await new Promise((r) => setTimeout(r, 900));
          me = await selenaApi.me();
        } catch {
          me = null;
        }
      } else {
        me = null;
      }
    }
    if (IS_PROD_BACKEND && (!me || me.authenticated === false)) {
      window.location.href = "/login?next=/";
      return;
    }
    const user: PlatformUser =
      me && me.authenticated !== false
        ? me
        : {
            authenticated: true,
            userId: "guest",
            displayName: "ضيف",
            role: "user",
            plan: "free",
            paying: false,
            credits: null,
            usesLeft: null,
            dailyLeft: null,
          };
    set({ user });
    // WELCOME-50 (أمر المالك 2026-10-19): شارة الرسايل الترحيبية من
    // لحظة دخول المنصة — /api/auth/me بيرجّع welcome للمستخدم العادي.
    if (me?.welcome && typeof me.welcome.remaining === "number" && me.welcome.remaining > 0) {
      set({ welcomeRemaining: me.welcome.remaining });
    }
    // FIXES-8-9 (boot): the boot Promise.all previously had no try/catch,
    // so any one of the four calls failing left `booted` false forever
    // and the page stuck on the splash with no error or retry. Now a
    // failure records bootError and returns, so the UI can show it.
    // Individual selenaApi.* calls already fall back to empty data on
    // error (see client.ts), so this catch is for unexpected throws.
    let models, convs, settings, caps;
    try {
      [models, convs, settings, caps] = await Promise.all([
        selenaApi.models(),
        selenaApi.conversations(),
        selenaApi.settings(),
        selenaApi.capabilities(),
      ]);
    } catch {
      set({ bootError: "تعذّر تحميل بيانات البداية — تحقق من الاتصال ثم جرّب مجددًا." });
      return;
    }
    set({ bootError: null });
    const roster = models.roster.length
      ? models.roster
      : staticRoster(user.paying);
    const capEngines = caps.taskEngines.length ? caps.taskEngines : staticEngines();
    // T5 — التحقق بقى اسمي (نص غير فاضي ≤ ٢٠٠ حرف): معرّفات كتالوج
    // هيرمس (glm-5.3-flash على zai مثلًا) مش في التشكيلة القديمة — لازم
    // تنجو من الترطيب. المزوّد بنفس الشكل (slug صغير/شرطات).
    const validModelId = (v: unknown): string | null =>
      typeof v === "string" && v.trim() && v.length <= 200 ? v : null;
    const validProviderSlug = (v: unknown): string | null =>
      typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : null;
    const chatModel = validModelId(settings.settings.chatModel);
    // موديل شات الشغل (السوبر أدمن بيلبس موديل مختلف لكل وضع — أمر المالك V25)
    const workModel = validModelId(settings.settings.workModel);
    const chatModelProvider = validProviderSlug(settings.settings.chatModelProvider);
    const workModelProvider = validProviderSlug(settings.settings.workModelProvider);
    set({
      roster,
      paying: models.paying || user.paying,
      catalog: models.catalog ?? null,
      chatModel,
      workModel,
      chatModelProvider,
      workModelProvider,
      // B5-PATCH (٤ — إزالة الشات العادي): chatKind قديم ("chat" أو
      // أي قيمة) بيتخرّط على السريع — التجربة الوحيدة غير الشغل. القيمة
      // بتتحفظ زي ما هي في الداتابيز (توافق خلفي) بس مفيش واجهة ليها.
      // أمر المالك (2026-10-07): شغل هو الوضع الوحيد
      chatMode: "work",
      settings: {
        ...settings.settings,
        chatModel,
        workModel,
        chatModelProvider,
        workModelProvider,
      },
      voices: settings.voices,
      thinkingLevel: settings.settings.thinkingLevel ?? "none",
      capabilities: caps,
      capEngines,
      conversations: convs,
      conversationsLoading: false,
      booted: true,
    });
    // PROMPT3-FINAL — استعادة آخر جلسة من مصدر DB (/last-session)
    // بدل "أحدث محادثة في الوضع الحالي". السلوك القديم كان يفتح
    // الأحدث دائمًا، ولو حُذفت آخر محادثة كان يفتح غيرها تلقائيًا.
    // الآن: سجل صالح → مكانه بالضبط (محادثة/وضع/عرض/صفحة/مهمة)؛
    // سجل لمحادثة محذوفة → مسودة (لا محادثة قديمة بالخطأ)؛ رابط
    // مباشر صالح → يفوز على السجل؛ Live → يُستعاد بلا تسجيل تلقائي
    // أبدًا (liveOpen يبقى false — الفتح يتطلب ضغطة من المستخدم).
    // فشل الاستعادة → مسودة، لا حظر للإقلاع.
    let restored: Awaited<ReturnType<typeof selenaApi.lastSession>> = null;
    try {
      const search = typeof window !== "undefined" ? window.location.search : "";
      restored = await selenaApi.lastSession(search || undefined);
    } catch {
      restored = null;
    }
    const target = restored?.target ?? null;
    const restoredMode: ChatMode =
      target && (target.chatMode === "chat" || target.chatMode === "fast" || target.chatMode === "work")
        ? target.chatMode
        : "work";
    // HIDE-QUICK-CHAT: استعادة جلسة سريعة (أو رابط مباشر لمحادثة سريعة)
    // لا تفتح السريع لمستخدم عادي — يرجع لوضع الشغل.
    const chatMode: ChatMode =
      (restoredMode === "fast" || restoredMode === "chat") && !fastAllowedFor(user) ? "work" : restoredMode;
    set({
      chatMode,
      lastSessionSource: restored?.source ?? "failed",
      lastSessionConflict: restored?.conflict ?? null,
      lastTaskStatus: target?.lastTaskStatus ?? null,
      activeTaskId: target?.activeTaskId ?? null,
    });
    lastSessionPersistEnabled = true;
    const restoreId = target?.conversationId ?? null;
    if (restoreId && convs.some((c) => c.id === restoreId)) {
      set({ activeConversationId: restoreId });
      void get().selectConversation(restoreId);
      // selectConversation يفرض view=chat؛ استعادة عرض المهام/صفحة
      // تُطبَّق بعده (المحادثة تبقى نشطة في الخلفية).
      if (target?.view === "tasks") set({ view: "tasks" });
      if (target?.page) set({ page: target.page, sidebarOpen: false });
    } else if (target?.view === "tasks") {
      set({ view: "tasks", activeConversationId: null });
      if (target?.page) set({ page: target.page, sidebarOpen: false });
    } else if (target?.page) {
      set({ page: target.page, sidebarOpen: false });
    } else {
      set({ messages: { ...get().messages, [DRAFT_KEY]: [] } });
    }
    // إعادة تأكيد العرض/الصفحة المستعادة بعد حفظ selectConversation
    // (الذي يسجّل view=chat افتراضيًا) — آخر كتابة تفوز.
    if (target?.view === "tasks") persistLastSession({ view: "tasks" });
    if (target?.page) persistLastSession({ page: target.page });
    // V29-PET — بروفايل البتكس في الشات (best-effort — مش بيأخر الإقلاع)
    void get().loadPetProfile();
    // B5-PATCH (٥) — رؤية الصفحات من السيرفر (best-effort — فلترة التنقل)
    void get().refreshPageVisibility();
  },

  setView: (v) => {
    set({ view: v });
    persistLastSession({ view: v });
  },

  // V26 — تحديث الباقة فورًا: بعد قبول طلب الاشتراك (الأدمن) لازم
  // الخطة تتغير عند المستخدم بدون إعادة تحميل — كل اللي بيتحدث:
  // /auth/me (الباقة) + /models (التشكيلة المقفولة/المفتوحة).
  refreshUser: async () => {
    try {
      const me = await selenaApi.me();
      if (me && me.authenticated !== false) {
        const models = await selenaApi.models().catch(() => ({ roster: [], paying: false, plan: "free", catalog: null }));
        const roster = models.roster.length ? models.roster : get().roster;
        set({
          user: me,
          paying: models.paying || me.paying,
          roster,
        });
      }
    } catch {
      // best-effort — الجلسة قديمة أو الشبكة وقعت
    }
  },

  // B5-PATCH (٤): تبديل التجربة (سريع ⇄ شغل) — كل تجربة لها محادثاتها
  // وواجهتها وسلوكها. الشات العادي مش تجربة معروضة — chatKind بيتكتب
  // "fast" دايمًا (المخزّن القديم "chat" بيتقرأ سريع في الإقلاع).
  setChatMode: async (m) => {
    // HIDE-QUICK-CHAT: السريع للسوبر أدمن فقط — طلب مستخدم عادي يُتجاهل،
    // ولو كان في السريع لأي سبب يرجع للشغل.
    if ((m === "fast" || m === "chat") && !fastAllowedFor(get().user)) {
      if (get().chatMode !== "work") {
        set({ chatMode: "work", activeConversationId: null, sidebarOpen: false });
        persistLastSession({ chatMode: "work", mode: "work", conversationId: null });
      }
      return;
    }
    if (get().chatMode === m) return;
    set({ chatMode: m, activeConversationId: null, sidebarOpen: false });
    persistLastSession({ chatMode: m, mode: m, conversationId: null });
    try {
      await selenaApi.saveSettings({
        workMode: m === "work",
        chatKind: "fast",
      });
    } catch {
      // best-effort persistence
    }
    // افتح أحدث محادثة في الوضع الجديد
    const wanted = m;
    const first = get().conversations.find((c) => c.mode === wanted);
    if (first) {
      await get().selectConversation(first.id);
    } else {
      set({ messages: { ...get().messages, [DRAFT_KEY]: [] } });
    }
  },

  openPage: (id) => {
    set({ page: id, sidebarOpen: false });
    persistLastSession({ page: id });
  },
  closePage: () => {
    set({ page: null });
    persistLastSession({ page: null });
  },
  // ANNOUNCE-2026-11-15 (CANDIDATE): حالة إعلان العرض.
  setAnnouncement: (a) => set({ announcement: a }),
  clearAnnouncement: () => set({ announcement: null }),
  // IMPL-A1 (2026-10-18) — نية دفع باقة: بتتحط من صفحة الاشتراكات
  // (pickPlan) قبل openPage("topup")، وtopup بياخدها مرة واحدة عند
  // الفتح — بعد كده أي فتح تاني للصفحة يرجع لوضع شحن الكريدتس.
  setVideoPrefill: (v) => set({ videoPrefill: v }),
  takeVideoPrefill: () => {
    const v = get().videoPrefill;
    if (v) set({ videoPrefill: null });
    return v;
  },
  startPlanPayment: (p) => set({ planPayment: p }),
  takePlanPayment: () => {
    const p = get().planPayment;
    if (p) set({ planPayment: null });
    return p;
  },
  openOverlay: (o) => set({ overlay: o }),
  closeOverlay: () => set({ overlay: null }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setLiveOpen: (open) => set({ liveOpen: open }),
  setScreenOpen: (open) => set({ screenOpen: open }),
  setLiveBetaNotice: (open) => set({ liveBetaNotice: open }),

  toggleTheme: () => {
    const next = get().theme === "dark" ? "light" : "dark";
    applyTheme(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("selena-theme", next);
    }
    set({ theme: next });
  },

  logout: async () => {
    try {
      await selenaApi.logout();
    } catch {
      // best-effort — redirect regardless
    }
    window.location.href = "/login";
  },

  // ── conversations ──
  refreshConversations: async () => {
    const convs = await selenaApi.conversations();
    set({ conversations: convs });
  },

  // إعادة جلب التشكيلة (بعد تثبيت/حذف موديل من كتالوج OpenRouter) —
  // T5: بنجدد الكتالوج كمان (تغيّر الباقة = قفل/فتح موديلات الكتالوج)
  refreshRoster: async () => {
    const models = await selenaApi.models();
    const roster = models.roster.length ? models.roster : get().roster;
    set({ roster, paying: models.paying || (get().paying ?? false), catalog: models.catalog ?? null });
  },

  refreshConversationMessages: async (convId) => {
    try {
      const detail = await selenaApi.conversationDetail(convId);
      const msgs = detail.messages;
      const meta = { total: detail.total, truncated: detail.truncated };
      const cur = get().messages[convId];
      // ═══════════════════════════════════════════════════════════════
      // IMG-REFRESH-FIX 2026-10-19 (شكوى المالك: الصور مش بتظهر في الشات
      // غير بعد قفل/فتح التطبيق).
      //
      // السبب الجذري: السطر القديم كان `if (cur.length > msgs.length) return`
      // — يعني لو عندنا صف محلي زيادة (صف متفائل/فاشل) كنا بنرفض تحديث
      // **القائمة كلها**، والمرفقات (attachments) بتيجي من السيرفر بس،
      // فالصورة اللي ولّدها/بعتها المساعد ماكانتش بتظهر أبدًا لحد ما
      // المستخدم يعمل remount للتطبيق (load كامل من الصفر).
      //
      // الحل: مانرفضش التحديث الكامل — ندمج: بنحدّث الحقول الجاية من
      // السيرفر (خصوصًا attachments) على الصفوف الموجودة بنفس الـid،
      // وبنحتفظ بالصفوف المحلية اللي مش على السيرفر (المتفائلة/الفاشلة)
      // عشان ما نمسحش رسالة المستخدم وهو شايفها.
      // ═══════════════════════════════════════════════════════════════
      if (cur && cur.length > msgs.length) {
        const byId = new Map(msgs.map((m) => [m.id, m]));
        const merged = cur.map((m) => {
          const fresh = byId.get(m.id);
          if (!fresh) return m; // صف محلي مش على السيرفر — نسيبه زي ما هو
          // نأخد نسخة السيرفر (بتشمل attachments الحقيقية) ونسيب أي
          // حالة محلية عابرة اتحسّنت بالفعل (content أطول مثلًا)
          // FLICKER-FIX (2026-11-09): a locally-terminal row (done /
          // failed / cancelled) is NEVER overwritten by a stale
          // non-terminal server row — the server row can lag the live
          // buffer (a finalize write can fail under DB lock) and the
          // overwrite made a completed reply vanish, while the
          // re-subscribe below replayed the done buffer, so the reply
          // flashed on/off. Server terminal rows still win (they may
          // carry attachments/usage the local row lacks).
          if (
            (m.status === "done" || m.status === "failed" || m.status === "cancelled") &&
            fresh.status !== "done" && fresh.status !== "failed" && fresh.status !== "cancelled"
          ) {
            return { ...fresh, status: m.status, content: m.content || fresh.content, error: m.error ?? fresh.error };
          }
          return {
            ...fresh,
            content: fresh.content || m.content,
            toolEvents: m.toolEvents?.length ? m.toolEvents : fresh.toolEvents,
          };
        });
        // أي رسالة على السيرفر ولسه مش عندنا محليًا (رد وصل بعدنا) تتضاف
        const have = new Set(cur.map((m) => m.id));
        for (const m of msgs) if (!have.has(m.id)) merged.push(m);
        set((s) => ({
          messages: { ...s.messages, [convId]: merged },
          conversationMeta: { ...s.conversationMeta, [convId]: meta },
        }));
        return;
      }
      // FLICKER-FIX (2026-11-09): the old full replace trusted stale
      // server rows over a locally-terminal message — a completed reply
      // (server row still streaming + empty content while the live
      // buffer was already done) was wiped on every refresh, and the
      // re-subscribe below replayed the done buffer, so the reply
      // flashed on/off 6–7 times in 8s (owner video 2026-11-09).
      // A locally-terminal row now always wins over a non-terminal
      // server row; everything else still takes the server version.
      const mergedMsgs = msgs.map((m) => {
        const local = cur?.find((l) => l.id === m.id);
        if (
          local &&
          (local.status === "done" || local.status === "failed" || local.status === "cancelled") &&
          m.status !== "done" && m.status !== "failed" && m.status !== "cancelled"
        ) {
          return { ...m, status: local.status, content: local.content || m.content, error: local.error ?? m.error };
        }
        return m;
      });
      set((s) => ({
        messages: { ...s.messages, [convId]: mergedMsgs },
        conversationMeta: { ...s.conversationMeta, [convId]: meta },
      }));
      // V29 — أي دور شغال أو منتظر: بنتوصل بالبث تاني (reconnect recovery)
      for (const m of msgs) {
        if (m.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) {
          // FLICKER-FIX: the client already saw this turn finish — do
          // NOT re-subscribe: sseFor would replay the done buffer and
          // onDone would fire refresh again, looping forever.
          const local = get().messages[convId]?.find((l) => l.id === m.id);
          if (local && (local.status === "done" || local.status === "failed" || local.status === "cancelled")) continue;
          subscribeToStream(convId, m.id, set, get);
        }
      }
    } catch {
      // network hiccup — keep whatever we have
    }
  },

  selectConversation: async (id) => {
    set({ activeConversationId: id, view: "chat", sidebarOpen: false, replyTarget: null });
    const conv = get().conversations.find((c) => c.id === id);
    // HIDE-QUICK-CHAT: اختيار محادثة سريعة (رابط مباشر/استعادة) لا يسجّل
    // وضعًا سريعًا لمستخدم عادي — السجل يبقى على الشغل. live يبقى live.
    const persistedMode = conv ? conv.mode : null;
    const clampedMode =
      persistedMode !== null && (persistedMode === "fast" || persistedMode === "chat") && !fastAllowedFor(get().user)
        ? "work"
        : persistedMode;
    persistLastSession({
      conversationId: id,
      view: "chat",
      ...(clampedMode ? { mode: clampedMode, chatMode: clampedMode === "live" ? "work" : clampedMode } : {}),
    });
    if (get().messages[id]) {
      // already cached — still check for orphaned streaming/waiting turns
      const list = get().messages[id];
      for (const m of list) {
        if (m.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) {
          subscribeToStream(id, m.id, set, get);
        }
      }
      return;
    }
    set({ messagesLoading: true });
    try {
      const detail = await selenaApi.conversationDetail(id);
      const msgs = detail.messages;
      set((s) => ({
        messages: { ...s.messages, [id]: msgs },
        conversationMeta: { ...s.conversationMeta, [id]: { total: detail.total, truncated: detail.truncated } },
        messagesLoading: false,
      }));
      // V29 — نفس المعاملة للدورات المنتظرة (المؤشر بيفضل شغال)
      for (const m of msgs) {
        if (m.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) {
          subscribeToStream(id, m.id, set, get);
        }
      }
    } catch {
      set({ messages: { ...(get().messages), [id]: [] }, messagesLoading: false });
    }
  },

  newConversation: () => {
    set({
      activeConversationId: null,
      view: "chat",
      sidebarOpen: false,
      replyTarget: null,
      messages: { ...get().messages, [DRAFT_KEY]: [] },
    });
    persistLastSession({ conversationId: null, view: "chat" });
  },

  renameConversation: async (id, title) => {
    const clean = title.trim().slice(0, 80);
    if (!clean) return;
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? { ...c, title: clean } : c)),
    }));
    try {
      await selenaApi.renameConversation(id, clean);
    } catch {
      toast({ title: "تعذر تعديل اسم المحادثة", variant: "destructive" });
    }
  },

  togglePinConversation: async (id, pinned) => {
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? { ...c, pinned } : c)),
    }));
    try {
      await selenaApi.pinConversation(id, pinned);
    } catch {
      toast({ title: "تعذر التثبيت", variant: "destructive" });
    }
  },

  deleteConversation: async (id) => {
    try {
      await selenaApi.deleteConversation(id);
    } catch {
      toast({ title: "تعذر حذف المحادثة", variant: "destructive" });
      return;
    }
    const s = get();
    const rest = { ...s.messages };
    delete rest[id];
    const restMeta = { ...s.conversationMeta };
    delete restMeta[id];
    set({
      conversations: s.conversations.filter((c) => c.id !== id),
      messages: rest,
      conversationMeta: restMeta,
      activeConversationId: s.activeConversationId === id ? null : s.activeConversationId,
    });
    // حذف آخر محادثة مسجلة → تفريغها من السجل (لا بديل قديم).
    if (s.activeConversationId === id) persistLastSession({ conversationId: null });
  },

  // ── chat ──
  sendMessage: async (text, attachments, libraryFiles, opts) => {
    const s = get();
    const trimmed = text.trim();
    // Track 5 — multi-message: مفيش بلوك إرسال أثناء دور شغال في نفس
    // المحادثة — السيرفر بيقبل الرسالة في الطابور (202 queued) بدل
    // 409. البلوك القديم (targetBusy، PARITY-B3 §21-23) اتشال؛ الدور
    // الشغال في محادثة تانية كان مسموحًا أصلًا، ودلوقتي نفس المحادثة
    // كمان. busy بقى مؤشر عرض بس (زرار الإيقاف في الكومبوزر).
    const convKey = s.activeConversationId ?? DRAFT_KEY;
    if (!trimmed) return;
    // PARITY-B4 (§1): الوضع = التجربة نفسها (chat/fast/work) — بلا تحويل
    const mode: ChatMode = s.chatMode;
    const now = new Date().toISOString();
    const replyToMessageId = opts?.replyToMessageId ?? null;
    // FIX-RESEND (2026-11-08): نص مطابق لنص دور حي/مؤجل في نفس
    // المحادثة — لا يُرسَل مرة ثانية أبدًا (لا فقاعة مكررة ولا POST
    // للسيرفر: لا دور مكرر ولا رفض 4009 ولا صف فاشل). المستخدم يُبلَّغ
    // بنفس نص TEMP-ERROR-FIX، والرد الأول لسه شغال وهيوصله. نص مختلف
    // أو مرفقات/ملفات مكتبة أو رد صريح (replyTo) بيكمل عادي للطابور.
    if (
      !replyToMessageId &&
      !(attachments?.length) &&
      !(libraryFiles?.length) &&
      isDuplicateOfLiveTurn(trimmed, get().messages[convKey] ?? [])
    ) {
      toast({ title: DUPLICATE_LIVE_TURN_AR });
      return;
    }
    const optimisticUser: UiMessage = {
      id: `tmp-user-${Date.now()}`,
      role: "user",
      content: trimmed,
      status: "done",
      createdAt: now,
      // Track 5 — threading: الربط بيتبعت للسيرفر وبيظهر في الشريحة
      replyToMessageId,
      attachments: [
        ...(attachments ?? []).map(
          (a): UiAttachment => ({ name: a.name, mime: a.mime, dataUrl: a.dataUrl })
        ),
        // V35 — أسماء ملفات المكتبة المختارة بتظهر كشرايح للمستخدم
        ...(libraryFiles ?? []).map(
          (f): UiAttachment => ({ name: f.name, mime: f.mime, dataUrl: "" })
        ),
      ],
      toolEvents: [],
    };
    set({
      messages: upsertMessage(s.messages, convKey, optimisticUser),
    });
    try {
      const res = await selenaApi.chat({
        sessionId: s.activeConversationId ?? undefined,
        message: trimmed,
        // الموديل حسب الوضع: الشات/السريع موديلهم والشغل موديله المنفصل
        // (السوبر أدمن بس هو اللي بيختار — أمر المالك V25)
        model: (mode === "work" ? s.workModel : s.chatModel) || null,
        // T5 — مزوّد هيرمس المختار مع الموديل (نفس مرآة الموديل فوق)
        modelProvider: (mode === "work" ? s.workModelProvider : s.chatModelProvider) || null,
        mode,
        // V26 — مستوى التفكير من زرار الصندوق (أي مستخدم)
        thinking: s.thinkingLevel,
        attachments: attachments?.map((a) => ({
          name: a.name,
          mime: a.mime,
          dataBase64: a.dataBase64,
        })),
        // V35 (§8) — الملفات المختارة من المكتبة: نطاق المهمة
        fileIds: libraryFiles?.map((f) => f.fileId),
        // Track 5 — threading
        replyToMessageId: replyToMessageId ?? undefined,
      });
      // Track 5 — 202 queued: الدور لم يبدأ بعد. علّم الرسالة المتفائلة
      // «في الانتظار» وابدأ متابعة الطابور (poll) لحد ما دورها يبدأ
      // فنشترك في بثه؛ الرد نفسه بيوصل مربوطًا برسالتها (parentMessageId).
      if (res.queued) {
        let realKey = convKey;
        if (convKey === DRAFT_KEY && res.sessionId) {
          const draft = get().messages[DRAFT_KEY] ?? [];
          const msgs = { ...get().messages, [res.sessionId]: draft };
          delete msgs[DRAFT_KEY];
          set({ messages: msgs, activeConversationId: res.sessionId });
          realKey = res.sessionId;
          persistLastSession({ conversationId: realKey, view: "chat" });
        }
        set((st) => ({
          messages: upsertMessage(st.messages, realKey, {
            ...optimisticUser,
            status: "queued",
          }),
        }));
        if (res.isFast) {
          toast({ title: "رسالة سريعة في الانتظار ⚡ — هترد قبل الطويلة" });
        } else if (res.queuePosition && res.queuePosition > 1) {
          toast({ title: `في الانتظار ⏳ — رقم ${res.queuePosition} في الطابور` });
        }
        void pollQueuedTurn(realKey, optimisticUser.id, res.queueId ?? "", trimmed, now, set, get);
        void get().refreshConversations();
        return;
      }
      // WELCOME-50 (أمر المالك 2026-10-19): المتبقي من الرسايل الترحيبية
      // (٥٠ بلا قيود غير الملفات) — تنبيه فرحة أول رسالة ترحيبية بس.
      if (res.welcome && typeof res.welcome.remaining === "number") {
        const isFirstWelcome =
          !get().welcomeToastShown &&
          get().welcomeRemaining === null &&
          res.welcome.remaining >= res.welcome.total - 1;
        set({ welcomeRemaining: res.welcome.remaining });
        if (isFirstWelcome) {
          set({ welcomeToastShown: true });
          toast({
            title: "🎁 رسايل ترحيبية هدية!",
            description: `عندك ${res.welcome.total} رسالة بلا أي قيود — مفيش انتظار ولا رصيد ولا حصص. استمتع!`,
          });
        }
      } else {
        set({ welcomeRemaining: null });
      }
      // resolve the real conversation (draft → server id)
      let realKey = convKey;
      if (convKey === DRAFT_KEY) {
        let sid: string | null = res.sessionId ?? null;
        if (!sid) {
          // the backend may only return {messageId} — discover the fresh
          // conversation from the refreshed list (it's the newest update)
          await get().refreshConversations();
          const newest = get().conversations[0]?.id ?? null;
          if (newest && newest !== s.activeConversationId) sid = newest;
        }
        if (sid) {
          const draft = get().messages[DRAFT_KEY] ?? [];
          const msgs = { ...get().messages, [sid]: draft };
          delete msgs[DRAFT_KEY];
          set({
            messages: msgs,
            activeConversationId: sid,
          });
          realKey = sid;
        }
      }
      // PROMPT3-FINAL — رسالة جديدة = آخر جلسة جديدة (ومسودة تحوّلت
      // لمحادثة حقيقية تُسجَّل بمعرفها، لا تُترك مسودة).
      if (realKey !== DRAFT_KEY) persistLastSession({ conversationId: realKey, view: "chat" });
      const assistant: UiMessage = {
        id: res.messageId,
        role: "assistant",
        content: "",
        status: "streaming",
        model: (mode === "work" ? s.workModel : s.chatModel) || null,
        createdAt: now,
        attachments: [],
        toolEvents: [],
      };
      set((st) => ({ messages: upsertMessage(st.messages, realKey, assistant) }));
      subscribeToStream(realKey, res.messageId, set, get);
      void get().refreshConversations();
    } catch (err) {
      const apiErr = err instanceof SelenaApiError ? err : null;
      const rawMsg = err instanceof Error ? err.message : "فشل الإرسال";
      const status = apiErr?.status ?? 0;
      const code = apiErr?.code ?? 0;
      const isLimit = status === 429 || code === 429;
      const isPlan = status === 402 || status === 403 || code === 402 || code === 403;
      // LIMIT-UX (أمر المالك 2026-10-07): حد الباقة/فاصل الرسايل مش «فشل=
      // بلوك أحمر» — تنبيه ودّي بس، ورسالة المستخدم بتفضل مكانها عشان
      // يعيد الإرسال بعد ما الوقت يخلص.
      if (isLimit || isPlan) {
        const wait = rawMsg.match(/استنى\s*(\d+)/)?.[1];
        toast({
          title: isLimit
            ? (wait ? `استنى ${wait} ثانية ⏳` : "استنى شوية ⏳")
            : "الميزة دي مش في باقتك 🔒",
          description: isLimit
            ? "باقتك الحالية بتسمح برسالة كل فترة. جرّب تاني بعد ما الوقت يخلص، أو طوّر باقتك من الاشتراكات."
            : rawMsg.slice(0, 160),
        });
        return;
      }
      const msg = rawMsg.length > 200 ? rawMsg.slice(0, 200) + "…" : rawMsg;
      const failed: UiMessage = {
        id: `tmp-fail-${Date.now()}`,
        role: "assistant",
        content: "",
        status: "failed",
        error: msg,
        createdAt: now,
        attachments: [],
        toolEvents: [],
      };
      set((st) => ({
        messages: upsertMessage(st.messages, convKey, failed),
      }));
      toast({ title: "الرسالة معرفتش توصل", description: msg, variant: "destructive" });
    }
  },

  retryLast: async (convId) => {
    const s = get();
    // PARITY-B3 — البلوك للمحادثة دي بس (مش عالمي)
    if (s.isConversationStreaming(convId)) return;
    const list = s.messages[convId] ?? [];
    let lastUser: UiMessage | null = null;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "user") {
        lastUser = list[i];
        break;
      }
    }
    if (!lastUser) return;
    // mark the failed attempt as superseded by removing it, then resend
    const withoutFailed = list.filter(
      (m) => !(m.role === "assistant" && m.status === "failed")
    );
    set({ messages: { ...s.messages, [convId]: withoutFailed } });
    await get().sendMessage(lastUser.content);
  },

  // V29 — إلغاء الدور الشغال: بيدور على آخر رسالة assistant حالة
  // streaming/waiting في المحادثة النشطة وبيلغيها في الباك-إند.
  // PARITY-B3 (§26): الإلغاء مرتبط بالمحادثة/الرسالة المحددة — مش flag عالمي.
  cancelActiveRun: async () => {
    const convId = get().activeConversationId;
    if (!convId) return;
    const list = get().messages[convId] ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) {
        try {
          await selenaApi.cancelRun(m.id);
        } catch {
          // الحالة النهائية هتوصل من الـSSE/DB في كل الأحوال
        }
        return;
      }
    }
  },

  // ── (IMPL-20261017 · W2-A) تحكم الوكلاء الفرعيين ──
  // النداءات بتركب على جسر هيرمس الحي (WS الدور) عبر /selena/api/rpc.
  // كل فشل → توست عربي + false؛ عمره ما بيكسر الشات.
  subagentStop: async (convId, subagentId) => {
    if (!convId || !subagentId) return false;
    try {
      const res = await selenaApi.rpc("subagent.interrupt", {
        sessionId: convId,
        subagentId,
      }) as { found?: boolean } | null;
      if (res && res.found === false) {
        toast({ title: "الوكيل الفرعي خلص قبل ما يتوقف" });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر إيقاف الوكيل الفرعي";
      toast({ title: "تعذر إيقاف الوكيل الفرعي", description: msg.slice(0, 200), variant: "destructive" });
      return false;
    }
  },

  subagentSteer: async (convId, subagentId, text) => {
    const clean = text.trim();
    if (!convId || !subagentId || !clean) return false;
    try {
      const res = await selenaApi.rpc("subagent.steer", {
        sessionId: convId,
        subagentId,
        text: clean,
      }) as { status?: string } | null;
      // queued ≠ وصل: بيتسلم مع أقرب نتيجة أداة (W1-K §11.4) — علّمنا
      // الرقاقة عشان المستخدم يشوف إن التوجيه في الطابور.
      if (!res || res.status === "rejected") {
        toast({ title: "التوجيه اترفض", description: "الوكيل الفرعي مش بيستقبل توجيه دلوقتي", variant: "destructive" });
        return false;
      }
      markChildSteerQueued(set, convId, subagentId, clean);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر توجيه الوكيل الفرعي";
      toast({ title: "تعذر توجيه الوكيل الفرعي", description: msg.slice(0, 200), variant: "destructive" });
      return false;
    }
  },

  // ── settings ──
  // T5 — الموديل + مزوّده بيتحفظوا مع بعض: معرّفات كتالوج هيرمس محتاجة
  // المزوّد عشان التنفيذ الصح على البوابة (نفس الـslug من الكتالوج).
  setChatModel: async (modelId, provider) => {
    const chatModelProvider = provider ?? null;
    set({ chatModel: modelId, chatModelProvider, settings: { ...get().settings, chatModel: modelId, chatModelProvider } });
    try {
      await selenaApi.saveSettings({ chatModel: modelId, chatModelProvider });
    } catch {
      toast({ title: "تعذر حفظ الموديل", variant: "destructive" });
    }
  },

  // موديل شات الشغل — منفصل عن موديل الشات العادي (أمر المالك V25)
  setWorkModel: async (modelId, provider) => {
    const workModelProvider = provider ?? null;
    set({ workModel: modelId, workModelProvider, settings: { ...get().settings, workModel: modelId, workModelProvider } });
    try {
      await selenaApi.saveSettings({ workModel: modelId, workModelProvider });
    } catch {
      toast({ title: "تعذر حفظ موديل الشغل", variant: "destructive" });
    }
  },

  setVoice: async (voice) => {
    set({ settings: { ...get().settings, voice } });
    try {
      await selenaApi.saveSettings({ voice });
    } catch {
      toast({ title: "تعذر حفظ الصوت", variant: "destructive" });
    }
  },

  // V26 — زرار التفكير جوه الصندوق: أي مستخدم يفتح/يقفل/يغير المستوى
  setThinkingLevel: async (level) => {
    set({ thinkingLevel: level, settings: { ...get().settings, thinkingLevel: level, thinking: level !== "none" } });
    try {
      await selenaApi.saveSettings({ thinkingLevel: level });
    } catch {
      // best-effort — المحلي كفاية للجلسة دي
    }
  },

  // V26 — أصوات المزود الافتراضي (بعد ما الأدمن يثبت مزود جديد، كل
  // أصواته بتظهر لكل المستخدمين — بنحدث القائمة فورًا)
  refreshVoices: async () => {
    try {
      const s = await selenaApi.settings();
      set({ voices: s.voices, settings: { ...get().settings, voice: s.settings.voice } });
    } catch {
      // best-effort
    }
  },

  refreshCapabilities: async () => {
    const caps = await selenaApi.capabilities();
    set({
      capabilities: caps,
      capEngines: caps.taskEngines.length ? caps.taskEngines : get().capEngines,
    });
  },

  // B5-PATCH (٥) — رؤية الصفحات من السيرفر (المصدر الواحد: جدول Setting)
  refreshPageVisibility: async () => {
    try {
      const v = await selenaApi.pageVisibility();
      set({ hiddenPages: v.hidden });
    } catch {
      // best-effort — الافتراضي كل الصفحات ظاهرة
    }
  },

  // B5-PATCH (٥) — سوبر أدمن بس (الباك-إند بيرفض غيره) — التحديث
  // الفوري في الحالة المحلية + الرسالة بتوصل للباقي مع البوت/التحديث
  setPageHidden: async (pageId, hidden) => {
    const v = await selenaApi.setPageHidden(pageId, hidden);
    set({ hiddenPages: v.hidden });
  },

  // ── V29-PET — البتكس في الشات ──
  // التشغيل الصوتي لرسالة: message-item بيناديها لما السبيكر يشتغل/يقف —
  // البتكس بيدخل حالة «بيتكلم» (بس بناءً على حالة حقيقية مش مؤقت وهمي)
  setSpeakingMessage: (messageId) => {
    if (get().speakingMessageId === messageId) return;
    set({ speakingMessageId: messageId });
  },

  setReplyTarget: (t) => {
    set({ replyTarget: t });
  },

  loadPetProfile: async () => {
    try {
      const profile = await selenaApi.petProfile();
      set({ petProfile: profile });
    } catch {
      // best-effort — البتكس مش أساسي للشات
    }
  },

  savePetProfile: async (patch) => {
    try {
      const profile = await selenaApi.savePetProfile(patch);
      set({ petProfile: profile });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر حفظ إعدادات البتكس";
      toast({ title: "تعذر حفظ إعدادات البتكس", description: msg, variant: "destructive" });
    }
  },

  // ── tasks ──
  loadTasks: async () => {
    set({ tasksLoading: true });
    const tasks = await selenaApi.tasks();
    set({ tasks, tasksLoading: false });
    // PROMPT3-FINAL — مهمة مستعادة انتهت أثناء الغياب: تُسقط من النشطة
    // فقط عندما تظهر في القائمة بحالة نهائية. تنبيه: حالة الواجهة
    // (UiTask.status) لا تحتوي "running" أبدًا — الخادم "running" يُترجم
    // لـ "executing" (normalizeTask) — لذلك الفحص على rawStatus
    // (الحالة الخام من الخادم)، وإلا أُسقطت كل مهمة شغالة بالخطأ.
    // الغياب من القائمة وحده لا يكفي (قد يكون ترقيمًا) فلا نُسقط بالظن.
    const activeId = get().activeTaskId;
    if (activeId) {
      const found = tasks.find((t) => t.id === activeId);
      const terminal = ["done", "complete", "completed", "success", "failed", "error", "cancelled", "canceled", "aborted"];
      if (found && terminal.includes(found.rawStatus)) {
        set({ activeTaskId: null, lastTaskStatus: found.rawStatus });
        persistLastSession({ activeTaskId: null });
      }
    }
  },

  createTask: async (goal, engine, models) => {
    try {
      const res = await selenaApi.createTask({ goal, engine, models });
      toast({ title: "المهمة انطلقت 🚀", description: goal.slice(0, 80) });
      await get().loadTasks();
      if (res?.taskId || res?.id) {
        // prefer the swarm task id — the tasks list is keyed by it
        set({ activeTaskId: res.taskId ?? res.id ?? null });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "فشل إنشاء المهمة";
      toast({ title: "المهمة معرفتش تنطلق", description: msg, variant: "destructive" });
    }
  },

  selectTask: (id) => {
    set({ activeTaskId: id });
    persistLastSession({ activeTaskId: id });
  },

  cancelTask: async (id) => {
    try {
      await selenaApi.cancelTask(id);
      set((s) => ({
        tasks: s.tasks.map((t) => (t.id === id ? { ...t, status: "cancelled" } : t)),
      }));
      toast({ title: "اتلغت المهمة" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر إلغاء المهمة";
      toast({ title: "تعذر إلغاء المهمة", description: msg, variant: "destructive" });
    }
  },

  // ── Phase 4 C-5 — مهام المشرف / الأبناء ─────────────────────────
  // التحديث الحي: استطلاع مؤشر أحداث `muse_events` (after_id) عبر
  // المسار الرفيع، وتطبيق الأحداث بالمخفّض النقي
  // applySupervisorEvents (نفس نمط applyDelegationEvent) — بلا SSE
  // جديد، بلا منطق خلفية في الواجهة. الإلغاء متفائل (علّم cancelling
  // فورًا) لأن الإلغاء تعاوني: الطفل يتوقف عند أقرب نقطة تفتيش.
  loadSupervisorRuns: async () => {
    set({ supervisorRunsLoading: true });
    try {
      const runs = await selenaApi.supervisorRuns();
      set({ supervisorRuns: runs, supervisorRunsLoading: false, supervisorError: null });
      for (const run of runs) {
        void get().loadSupervisorChildren(run.id);
        void get().loadSupervisorTokens(run.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر تحميل مهام المشرف";
      set({ supervisorRunsLoading: false, supervisorError: msg });
    }
  },

  loadSupervisorChildren: async (runId) => {
    if (!runId) return;
    set({ supervisorLoading: true });
    try {
      const children = await selenaApi.supervisorChildren(runId);
      set((s) => ({
        supervisorChildren: { ...s.supervisorChildren, [runId]: children },
        supervisorLoading: false,
        supervisorError: null,
      }));
      // النتائج للمنتهين فقط — الجاري لا نتيجة له بعد (القراءة لا تحظر)
      for (const child of children) {
        if (child.status === "done" || child.status === "failed" || child.status === "cancelled") {
          if (!get().supervisorResults[child.id]) {
            void get().loadSupervisorResult(child.id);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر تحميل الأبناء";
      set({ supervisorLoading: false, supervisorError: msg });
    }
  },

  loadSupervisorResult: async (childId) => {
    if (!childId) return null;
    try {
      const result = await selenaApi.supervisorChildResult(childId);
      if (result) {
        set((s) => ({
          supervisorResults: { ...s.supervisorResults, [childId]: result },
        }));
      }
      return result;
    } catch {
      return get().supervisorResults[childId] ?? null;
    }
  },

  loadSupervisorTokens: async (runId) => {
    if (!runId) return;
    try {
      const tokens = await selenaApi.supervisorChildTokens(runId);
      if (tokens) {
        set((s) => ({
          supervisorTokens: { ...s.supervisorTokens, [runId]: tokens },
        }));
      }
    } catch {
      // الرموز عرض ثانوي — فشل تحميلها لا يكسر العرض
    }
  },

  pollSupervisorEvents: async (runId) => {
    if (!runId) return;
    try {
      const afterId = get().supervisorEventsCursor[runId] ?? 0;
      const { events, lastId } = await selenaApi.supervisorChildEvents(runId, afterId);
      if (events.length === 0) return;
      const kinds = new Set(events.map((e) => e.kind));
      set((s) => ({
        supervisorChildren: {
          ...s.supervisorChildren,
          [runId]: applySupervisorEvents(s.supervisorChildren[runId] ?? [], events),
        },
        supervisorEventsCursor: {
          ...s.supervisorEventsCursor,
          [runId]: Math.max(s.supervisorEventsCursor[runId] ?? 0, lastId, supervisorEventCursor(events)),
        },
      }));
      // ولادة/نهاية طفل = أعد تحميل القائمة + الرموز حتى لا يفوت العرض
      // أي طفل، واقرأ نتيجة المنتهي فورًا (مراجع الملفات + الرموز).
      const structural = ["child:spawn", "child:done", "child:cancelled", "child:failed", "child:interrupted"];
      if (structural.some((k) => kinds.has(k))) {
        await get().loadSupervisorChildren(runId);
        await get().loadSupervisorTokens(runId);
      }
    } catch {
      // الاستطلاع فشل مؤقتًا — الجولة التالية تعيد المحاولة من المؤشر نفسه
    }
  },

  refreshSupervisorRun: async (runId) => {
    if (!runId) return;
    await get().loadSupervisorChildren(runId);
    await get().loadSupervisorTokens(runId);
    await get().pollSupervisorEvents(runId);
  },

  sendSupervisorMessage: async (childId, runId, message) => {
    const text = message.trim();
    if (!text) return false;
    try {
      await selenaApi.supervisorSendMessage(childId, text);
      toast({ title: "وصل التوجيه للطفل ✅" });
      await get().pollSupervisorEvents(runId);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر إرسال التوجيه";
      toast({ title: "التوجيه موصلش", description: msg, variant: "destructive" });
      return false;
    }
  },

  cancelSupervisorChild: async (childId, runId, reason = "") => {
    // تفاؤل فوري: علّم cancelling حتى يرد الخادم (الإلغاء تعاوني)
    set((s) => ({
      supervisorChildren: {
        ...s.supervisorChildren,
        [runId]: (s.supervisorChildren[runId] ?? []).map((c) =>
          c.id === childId ? { ...c, cancelling: true } : c
        ),
      },
    }));
    try {
      await selenaApi.supervisorCancelChild(childId, reason);
      toast({ title: "طلب الإلغاء اتبعت — الطفل هيوقف عند أقرب نقطة" });
      await get().pollSupervisorEvents(runId);
      await get().loadSupervisorChildren(runId);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر إلغاء الطفل";
      toast({ title: "الإلغاء موصلش", description: msg, variant: "destructive" });
      // ألغِ العلم المتفائل — الحالة الحقيقية من الخادم
      await get().loadSupervisorChildren(runId);
      return false;
    }
  },

  waitSupervisorChild: async (childId, runId) => {
    // انتظار محدود (٣٠ جولة × ثانيتان كحد أقصى) — الانتظار لا يقتل الطفل أبدًا
    for (let i = 0; i < 30; i++) {
      const result = await get().loadSupervisorResult(childId);
      if (result && (result.status === "done" || result.status === "failed" || result.status === "cancelled")) {
        await get().loadSupervisorChildren(runId);
        await get().loadSupervisorTokens(runId);
        return result;
      }
      await get().pollSupervisorEvents(runId);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return get().supervisorResults[childId] ?? null;
  },
  // VAULT-PROMPT — إجابة البرومبت (value نص، null = رفض) عبر المسار
  answerPrompt: async (value) => {
    const p = get().promptRequest;
    if (!p) return;
    set({ promptRequest: null });
    try {
      await fetch("/selena/api/chat/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: p.requestId, value }),
      });
    } catch { /* الجسر بيقفل لوحده لو الاتصال راح */ }
  },
  // ASK-AND-CHOOSE — تسوية كارت الاختيار عبر مسار الـprompt نفسه
  // (POST /selena/api/chat/prompt {requestId, clarify:{parkId, answers}}).
  // فشل الشبكة/السيرفر بيخلّي الكارت حي وبيحط الخطأ جواه (عربي).
  answerClarify: async (payload) => {
    const req = get().clarifyRequest;
    if (!req) return null;
    set({ clarifyError: null });
    try {
      const res = await fetch("/selena/api/chat/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: payload.requestId,
          clarify: { parkId: payload.parkId, answers: payload.answers },
        }),
      });
      const data: unknown = await res.json().catch(() => null);
      const d = (data ?? {}) as Record<string, unknown>;
      if (!res.ok || d.ok !== true) {
        set({ clarifyError: typeof d.error === "string" && d.error ? d.error : "حصل خطأ — جرّب تاني." });
        return null;
      }
      set({ clarifyRequest: null, clarifyError: null });
      return {
        requestId: String(d.request_id ?? payload.requestId),
        parkId: String(d.park_id ?? payload.parkId),
        settlement: (d.settlement as ClarifySettledReceipt["settlement"]) ?? "answered",
        format: typeof d.format === "string" ? d.format : undefined,
        report: typeof d.report === "string" ? d.report : undefined,
        resumeNote: typeof d.resume_note === "string" ? d.resume_note : undefined,
        chosen: typeof d.chosen === "string" ? d.chosen : null,
      };
    } catch {
      set({ clarifyError: "الاتصال وقع — جرّب تاني." });
      return null;
    }
  },
  // ASK-AND-CHOOSE — تخطّي الكارت: تسوية من غير إجابات (التقرير
  // الافتراضي). الفشل هنا صامت -- الكارت بيتقفل والدور بيكمّل لوحده
  // على مهلة الـ5 دقايق.
  skipClarify: async () => {
    const req = get().clarifyRequest;
    if (!req) return null;
    try {
      const res = await fetch("/selena/api/chat/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: req.requestId,
          clarify: { parkId: req.parkId, answers: [] },
        }),
      });
      const data: unknown = await res.json().catch(() => null);
      const d = (data ?? {}) as Record<string, unknown>;
      if (!res.ok || d.ok !== true) return null;
      set({ clarifyRequest: null, clarifyError: null });
      return {
        requestId: String(d.request_id ?? req.requestId),
        parkId: String(d.park_id ?? req.parkId),
        settlement: (d.settlement as ClarifySettledReceipt["settlement"]) ?? "answered",
        format: typeof d.format === "string" ? d.format : undefined,
        report: typeof d.report === "string" ? d.report : undefined,
        resumeNote: typeof d.resume_note === "string" ? d.resume_note : undefined,
        chosen: typeof d.chosen === "string" ? d.chosen : null,
      };
    } catch {
      return null;
    }
  },
}));

// ── SSE streaming loop (module-level helper) ──────────────────────
type SetFn = (partial: Partial<SelenaStore> | ((s: SelenaStore) => Partial<SelenaStore>)) => void;
type GetFn = () => SelenaStore;

// ═══════════════════════════════════════════════════════════════════
// (IMPL-20261017 · W2-A) مساعدات التفويض (module-level) — نفس أنماط
// patchMessage/mergeHermesToolEvent فوق: نسخ غير قابلة للتغيير + كل
// الوصول دفاعي. الأحداث بتيجي من SSE (hermes.subagent) حية أو replay.
// ═══════════════════════════════════════════════════════════════════

/** تطبيق دالة على حالة تفويض رسالة معينة (patch دفاعي — الدالة بترجع
 *  null لمسح الحالة / undefined لتجاهل التحديث). */
function patchDelegation(
  messages: Record<string, UiMessage[]>,
  convId: string,
  messageId: string,
  fn: (d: DelegationState | null | undefined) => DelegationState | null | undefined,
): Record<string, UiMessage[]> {
  const list = messages[convId];
  if (!list) return messages;
  let touched = false;
  const next = list.map((m) => {
    if (m.id !== messageId) return m;
    const before = m.delegation ?? null;
    const after = fn(before);
    if (after === undefined) return m;
    touched = true;
    return { ...m, delegation: after };
  });
  return touched ? { ...messages, [convId]: next } : messages;
}

/** علّم وكيلًا فرعيًا إن توجيهه اتطبق (steerQueued) — بندور على
 *  الرسالة اللي فيها deleg.state للمعرف ده في المحادثة كلها. */
function markChildSteerQueued(
  set: SetFn,
  convId: string,
  subagentId: string,
  text: string,
): void {
  set((st) => {
    const list = st.messages[convId];
    if (!list) return {};
    const idx = list.findIndex((m) =>
      m.delegation?.tasks?.some((t) => t.subagent_id === subagentId)
    );
    if (idx < 0) return {};
    const msg = list[idx];
    if (!msg.delegation) return {};
    return {
      messages: patchDelegation(st.messages, convId, msg.id, (d) => {
        if (!d) return undefined;
        return {
          ...d,
          tasks: d.tasks.map((t) =>
            t.subagent_id === subagentId
              ? { ...t, steerQueued: true, error: undefined }
              : t
          ),
        };
      }),
    };
  });
  void text; // النص بيتسجل عند هيرمس نفسه — هنا بس العلم
}

/** تطبيق حدث subagent واحد على المحادثة: أحداث الطفل والـroster بتعدّل
 *  رسالة الاشتراك نفسها · delegation_complete بيدور على الرسالة
 *  الصاحبة للـdelegation_id (بيوصل على stream رسالة أحدث). */
function applySubagentEventToConversation(
  set: SetFn,
  convId: string,
  messageId: string,
  ev: SubagentSseEvent,
): void {
  set((st) => {
    const list = st.messages[convId];
    if (!list) return {};
    // علامة اكتمال الوحدات الخلفية — دوّر على الرسالة الأصلية للتفويض
    if (ev.event === "delegation_complete") {
      const wanted = ev.delegation_id || null;
      let target: UiMessage | null = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (m.role !== "assistant" || !m.delegation?.tasks?.length) continue;
        if (wanted ? m.delegation.id === wanted : true) {
          target = m;
          break;
        }
      }
      if (!target) return {}; // مفيش كارت أصلاً — دفاعي
      return {
        messages: patchDelegation(st.messages, convId, target.id, (d) =>
          d ? applyDelegationEvent(d, ev) : undefined
        ),
      };
    }
    // أحداث الطفل/الـroster — على رسالة الاشتراك مباشرة
    return {
      messages: patchDelegation(st.messages, convId, messageId, (d) =>
        applyDelegationEvent(d, ev)
      ),
    };
  });
}

// ── توفيق إعادة الاتصال: subagent.list مرة واحدة لكل محادثة (٥ ثواني
// cooldown) — بترجّع الأبناء الحيين من بوابة هيرمس (السجل الحي بينسى
// المنتهين؛ الدمج مش بيمسح). دفاعي بالكامل: أي خطأ بيتجاهل.
const delegationReconcileAt = new Map<string, number>();
const DELEGATION_RECONCILE_COOLDOWN_MS = 5000;

function reconcileDelegations(convId: string, get: GetFn, set: SetFn): void {
  if (!convId || convId === DRAFT_KEY) return;
  const now = Date.now();
  const last = delegationReconcileAt.get(convId) ?? 0;
  if (now - last < DELEGATION_RECONCILE_COOLDOWN_MS) return;
  delegationReconcileAt.set(convId, now);
  void (async () => {
    try {
      // في هدف؟ (رسالة شغالة أو رسالة عندها كارت تفويض)
      const list = get().messages[convId] ?? [];
      let target: UiMessage | null = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (m.role !== "assistant") continue;
        if (m.status === "streaming" || m.status === "waiting") {
          target = m;
          break;
        }
        if (!target && m.delegation?.tasks?.length) target = m;
      }
      if (!target) return;
      const res = (await selenaApi.rpc("subagent.list", { sessionId: convId })) as
        | { subagents?: unknown }
        | null;
      const rows = res?.subagents;
      if (!Array.isArray(rows) || !rows.length) return;
      const liveIds = new Set(
        rows
          .map((r) =>
            r && typeof r === "object"
              ? String((r as Record<string, unknown>).subagent_id ?? "")
              : ""
          )
          .filter(Boolean)
      );
      // مفيش حاجة حية وكل الكوارت القديمة نهائية؟ مفيش لزوم للتحديث
      const cur = get().messages[convId]?.find((m) => m.id === target?.id)?.delegation;
      if (
        cur &&
        !delegationHasLive(cur.tasks) &&
        !cur.tasks.some((t) => liveIds.has(t.subagent_id))
      ) {
        return;
      }
      set((st) => ({
        messages: patchDelegation(st.messages, convId, target?.id ?? "", (d) =>
          mergeDelegationRoster(d, rows)
        ),
      }));
    } catch {
      // بوابة أقدم / مفيش دور شغال / شبكة — تجاهل صامت (توفيق best-effort)
    }
  })();
}

// ── Track 5 — متابعة رسالة مؤجلة (202 queued) ─────────────────────
// بيسأل كل 3 ثوانٍ (حد 10 دقائق): لما دور الرسالة يبدأ، رسالة
// المستخدم الحقيقية بتظهر في تفاصيل المحادثة ورد المساعد بيبقى
// streaming ومربوط بيها (parentMessageId) — بنستبدل الـtmp بيها
// وبنشترك في البث. فشل التشغيل المؤجل (فوترة/غيره) بيتعرض بتوست
// عربي والرسالة المتفائلة بترجع done عشان المستخدم يعيد إرسالها.
// ملاحظة: الـpoll ده best-effort — لو المستخدم قفل المتصفح، الدور
// بيكمل server-side والرد بيكون في المحادثة عند العودة (refresh).
async function pollQueuedTurn(
  convId: string,
  tmpUserId: string,
  queueId: string,
  text: string,
  sentAtIso: string,
  set: SetFn,
  get: GetFn
): Promise<void> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 200; i++) {
    await sleep(3000);
    // المستخدم ساب المحادثة؟ كمّل متابعة برضه — الدور server-side.
    try {
      const q = await selenaApi.queueStatus(convId);
      const item = q.items.find((x) => x.queueId === queueId);
      if (item?.status === "failed") {
        toast({
          title: "الرسالة المؤجلة فشلت",
          description: (item.lastError ?? "تعذّر التشغيل").slice(0, 160),
          variant: "destructive",
        });
        set((st) => ({
          messages: {
            ...st.messages,
            [convId]: (st.messages[convId] ?? []).map((m) =>
              m.id === tmpUserId ? { ...m, status: "done" as const } : m
            ),
          },
        }));
        return;
      }
      // MMWAIT-20261115 — حدّث شارة الانتظار بأرقام حية (موضع/منقضي/
      // تقدير تقريبي للبدء) من اللقطة — بلا انتظار لبدء الدور. الأرقام
      // اختيارية: غيابها بيخلّي الشارة على نصها الثابت القديم.
      if (item && (item.status === "queued" || item.status === "blocked")) {
        set((st) => ({
          messages: {
            ...st.messages,
            [convId]: (st.messages[convId] ?? []).map((m) =>
              m.id === tmpUserId
                ? {
                    ...m,
                    status: "queued" as const,
                    queuePosition: item.position,
                    queueElapsedMs: item.elapsedMs,
                    queueEtaMs: item.etaMs ?? null,
                  }
                : m
            ),
          },
        }));
      }
      const detail = await selenaApi.conversationDetail(convId);
      const realUser = detail.messages.find(
        (m) =>
          m.role === "user" &&
          m.content === text &&
          m.createdAt >= sentAtIso &&
          !m.id.startsWith("tmp-")
      );
      if (realUser) {
        const reply = detail.messages.find(
          (m) =>
            m.role === "assistant" &&
            m.parentMessageId === realUser.id &&
            (m.status === "streaming" || m.status === "waiting" || m.status === "done")
        );
        if (reply) {
          // استبدل الـtmp بالحقيقي + اشترك في بث الرد (replay يغطي done)
          set((st) => ({
            messages: {
              ...st.messages,
              [convId]: (st.messages[convId] ?? [])
                .map((m) => (m.id === tmpUserId ? { ...realUser, status: "done" as const } : m))
                .filter((m, idx, arr) => arr.findIndex((x) => x.id === m.id) === idx),
            },
          }));
          if (reply.status === "streaming" || reply.status === "waiting") {
            set((st) => ({
              messages: upsertMessage(st.messages, convId, { ...reply, content: reply.content ?? "" }),
            }));
            subscribeToStream(convId, reply.id, set, get);
          } else {
            await get().refreshConversationMessages(convId);
          }
          return;
        }
      }
      // الطابور فاضي والرسالة مش لاقية دور ولا رد — خلصت قبل ما نلحق؟
      // (دور سريع جدًا). جرّب refresh أخير قبل الاستسلام.
      if (item === undefined && i > 3) {
        const detail2 = await selenaApi.conversationDetail(convId);
        const done = detail2.messages.some(
          (m) => m.role === "assistant" && m.status === "done" && m.content
        );
        if (done) {
          await get().refreshConversationMessages(convId);
          return;
        }
      }
    } catch {
      // network hiccup — keep polling
    }
  }
  toast({
    title: "الرسالة المؤجلة لسه ما بدأتش",
    description: "افتح المحادثة تاني — الرد هيكون موجود لما دورها ييجي.",
  });
}

function subscribeToStream(convId: string, messageId: string, set: SetFn, get: GetFn): void {
  streamClosers.get(messageId)?.();
  let retries = 0;

  const attach = () => {
    // (IMPL-20261017 · W2-A) توفيق الوكلاء الفرعيين عند (إعادة) الاتصال:
    // subagent.list مرة واحدة لكل محادثة (cooldown) — بيرجّع الأبناء
    // الحيين من بوابة هيرمس عشان الكارت يرجع صادق بعد أي انقطاع.
    reconcileDelegations(convId, get, set);
    const close = sseSubscribe(messageId, {
      onState: (s) => {
        const toolEvents: ToolEventUi[] = [];
        // T8 — أحداث هيرمس من الـreplay: أدوات (بنفس دمج البث الحي) +
        // تفكير + استرداد + حالة — إعادة الاتصال بترجّع الحالة كاملة
        let hermesTools: ToolEventUi[] = [];
        let thinkingText = "";
        let recovering = false;
        let recoveringAttempt: number | undefined;
        let statusText: string | undefined;
        // WORKER-C — stall state rebuilt from replay like recovering:
        // a hermes.stalled event in the buffered events means the turn
        // was already flagged stalled when this client (re)connected.
        let stalled = false;
        let stalledSilentS: number | undefined;
        let stalledSource: "hermes" | "client-silence" | undefined;
        // W2-A — إعادة بناء حالة التفويض من replay بنفس الردّيوسر الحي
        let delegation: DelegationState | null = null;
        for (const raw of s.events) {
          try {
            const ev = JSON.parse(raw) as Record<string, unknown>;
            if (!ev || typeof ev.type !== "string") continue;
            if (ev.type === "tool" && typeof ev.labelAr === "string") {
              toolEvents.push({
                tool: String(ev.tool ?? ""),
                status:
                  ev.status === "running" ? "running" : ev.status === "failed" ? "failed" : "done",
                labelAr: String(ev.labelAr),
                detail: typeof ev.detail === "string" ? ev.detail : undefined,
              });
            } else if (ev.type === "hermes.tool" && typeof ev.name === "string") {
              hermesTools = mergeHermesToolEvent(
                hermesTools,
                hermesToolEventRecord(
                  String(ev.name),
                  ev.phase === "start" ? "start" : "complete",
                  ev.args,
                ),
              );
            } else if (ev.type === "hermes.thinking" && typeof ev.text === "string") {
              thinkingText += ev.text;
            } else if (ev.type === "hermes.recovering") {
              recovering = true;
              if (typeof ev.attempt === "number") recoveringAttempt = ev.attempt;
            } else if (ev.type === "hermes.recovered") {
              recovering = false;
            } else if (ev.type === "hermes.stalled") {
              stalled = true;
              if (typeof ev.silentS === "number") stalledSilentS = ev.silentS;
              stalledSource = ev.source === "hermes" ? "hermes" : "client-silence";
            } else if (ev.type === "hermes.status") {
              const t = hermesStatusText(ev.payload);
              if (t) statusText = t;
            } else if (
              ev.type === "hermes.subagent" &&
              typeof ev.event === "string" && ev.event
            ) {
              const sev: SubagentSseEvent = {
                type: "hermes.subagent",
                event: ev.event as SubagentSseEvent["event"],
              };
              // حقول نصية/رقمية دفاعية (نفس فك sseSubscribe بس من الـreplay)
              for (const [k, v] of Object.entries(ev)) {
                if (k === "type" || k === "event") continue;
                if (typeof v === "string" || typeof v === "number") {
                  (sev as unknown as Record<string, unknown>)[k] = v;
                } else if (Array.isArray(v) && k === "subagents") {
                  sev.subagents = v;
                }
              }
              delegation = applyDelegationEvent(delegation, sev);
            }
          } catch {
            // skip malformed replay entries
          }
        }
        // V29 — حالة waiting من replay بتتفسر صح (مش streaming)
        const replayStatus: "streaming" | "waiting" | "done" | "failed" | "cancelled" =
          s.status === "waiting"
            ? "waiting"
            : s.status === "done"
              ? "done"
              : s.status === "failed"
                ? "failed"
                : s.status === "cancelled"
                  ? "cancelled"
                  : "streaming";
        set((st) =>
          patchMessage(st.messages, convId, messageId, {
            content: s.text,
            toolEvents: [...toolEvents, ...hermesTools],
            status: replayStatus,
            // T8 — استعادة حالة هيرمس من الـreplay (نص التفكير بسقف
            // الترسيخ ٨٠٠٠ + الاسترداد + آخر حالة عابرة)
            thinkingText: thinkingText ? thinkingText.slice(0, 8000) : undefined,
            recovering,
            recoveringAttempt: recovering ? recoveringAttempt : undefined,
            statusText,
            // WORKER-C — replayed stall state (banner gates on
            // streaming anyway, so a terminal replay never shows it).
            stalled: stalled || undefined,
            stalledSilentS,
            stalledSource,
            // W2-A — كارت التفويض كامل من الـreplay (نفس دمج البث الحي)
            delegation: delegation ?? null,
          })
        );
      },
      onDelta: (text) => {
        // absolute text — the backend sends the full visible content so the
        // meta tag / tool tags never leak into the UI
        // WORKER-C — new activity clears a stall banner (turn resumed).
        set((st) => {
          const list = st.messages[convId];
          if (!list) return {};
          return {
            messages: {
              ...st.messages,
              [convId]: list.map((m) => (m.id === messageId ? { ...m, content: text, stalled: false } : m)),
            },
          };
        });
      },
      onToolEvent: (ev) => {
        set((st) => {
          const list = st.messages[convId];
          if (!list) return {};
          return {
            messages: {
              ...st.messages,
              [convId]: list.map((m) =>
                m.id === messageId ? { ...m, toolEvents: [...m.toolEvents, ev] } : m
              ),
            },
          };
        });
      },
      onReset: () => {
        // tool round finished — the model re-answers from scratch
        set((st) => {
          const list = st.messages[convId];
          if (!list) return {};
          return {
            messages: {
              ...st.messages,
              [convId]: list.map((m) => (m.id === messageId ? { ...m, content: "" } : m)),
            },
          };
        });
      },
      // T8 — أدوات هيرمس الحية: رقاقة حقيقية (إضافة عند البدء · قلب
      // running→done عند الاكتمال) — نفس منطق ترسيخ الجسر بالظبط
      onHermesToolEvent: (ev) => {
        set((st) => {
          const list = st.messages[convId];
          if (!list) return {};
          return {
            messages: {
              ...st.messages,
              [convId]: list.map((m) =>
                m.id === messageId
                  ? { ...m, toolEvents: mergeHermesToolEvent(m.toolEvents, ev) }
                  : m
              ),
            },
          };
        });
      },
      // T8 — تفكير هيرمس الحي: بنضيف النص للكلابس (سقف ٨٠٠٠ زي الترسيخ)
      // WORKER-C — thinking activity also clears a stall banner.
      onThinkingDelta: (text) => {
        set((st) => {
          const list = st.messages[convId];
          if (!list) return {};
          return {
            messages: {
              ...st.messages,
              [convId]: list.map((m) =>
                m.id === messageId
                  ? { ...m, thinkingText: ((m.thinkingText ?? "") + text).slice(0, 8000), stalled: false }
                  : m
              ),
            },
          };
        });
      },
      // (IMPL-20261017 · W2-A) الوكلاء الفرعيون الحيون: spawn/start/tool/
      // progress/thinking/complete + roster + delegation_complete — نفس
      // الردّيوسر المشترك اللي الجسر بيترسّخ بيه (الحي = المُرسّخ).
      onSubagentEvent: (ev) => {
        applySubagentEventToConversation(set, convId, messageId, ev);
      },
      // T8 — استرداد النقل: الدور شغال على هيرمس والجسر بناستنى
      onRecovering: (attempt) => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            recovering: true,
            recoveringAttempt: attempt,
          }),
        }));
      },
      // T8 — النقل رجع والرد اكتمل — بشّر الاسترداد
      onRecovered: () => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            recovering: false,
            recoveringAttempt: undefined,
          }),
        }));
      },
      // T8 — نص حالة هيرمس العابر (status.update الحقيقي)
      // VAULT-PROMPT — برومبت من البوابة: نعرض كارت ونسجل الطلب
      onPrompt: (pr) => {
        set({ promptRequest: { requestId: pr.requestId, method: pr.method, params: pr.params } });
      },
      // ASK-AND-CHOOSE — كارت الاختيار من البوابة: نعرض الكارت؛
      // clarify.settled من جلسة تانية بيقفل الكارت لو لسه مفتوح؛
      // clarify.request.cancel بيلغيه (انتهت المهلة / اتلغى).
      onClarifyRequest: (raw) => {
        const parsed = parseClarifyRequest(raw);
        if (parsed) set({ clarifyRequest: parsed, clarifyError: null });
      },
      onClarifySettled: (raw) => {
        const d = (raw ?? {}) as Record<string, unknown>;
        const rid = typeof d.requestId === "string" ? d.requestId : "";
        const cur = get().clarifyRequest;
        if (cur && (!rid || rid === cur.requestId)) {
          set({ clarifyRequest: null, clarifyError: null });
        }
      },
      onClarifyCancelled: (raw) => {
        const d = (raw ?? {}) as Record<string, unknown>;
        const rid = typeof d.requestId === "string" ? d.requestId : "";
        const cur = get().clarifyRequest;
        if (cur && (!rid || rid === cur.requestId)) {
          set({ clarifyRequest: null, clarifyError: null });
        }
      },
      onStatusText: (text) => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            statusText: text,
          }),
        }));
      },
      // WORKER-C — stall signal: set the banner state. Any later
      // activity (delta/thinking) clears it below, so a resumed
      // turn stops showing stalled; terminal handlers clear it too.
      onStalled: (info) => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            stalled: true,
            stalledSilentS: info.silentS,
            stalledSource: info.source,
          }),
        }));
      },
      // V29-PET — أحداث البتكس (type:"pet") على نفس الخط: بنسجّل آخر
      // حالة سيرفر بس (petState) — الواجهة بتستنبط المعروض من الرسايل
      // الحية نفسها (derivePetState) — مش mirror أعمى للسيرفر
      onPetEvent: (ev) => {
        if (ev.event === "PET_STATE_CHANGED") {
          set({ petState: ev.state });
        }
      },
      // V29 — WAITING: المهمة شغالة في الخلفية — المؤشر بيفضل ظاهر
      // على الرسالة نفسها + الكومبوزر بيفضل متاح (BACKGROUND ACTIVE)
      onWaiting: () => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            status: "waiting",
          }),
        }));
      },
      // V29 — RESUMED: الدور رجع شغال — المؤشر بيرجع streaming
      onResumed: () => {
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            status: "streaming",
          }),
        }));
      },
      onDone: (text) => {
        streamClosers.delete(messageId);
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            content: text,
            status: "done",
            // T8 — تنظيف الحالة العابرة عند الإنجاز (الاسترداد خلص)
            recovering: false,
            recoveringAttempt: undefined,
            statusText: undefined,
            // WORKER-C — stall state is terminal-cleared too.
            stalled: false,
            // V29-PET — لحظة الانتهاء الفعلية (محليًا) عشان «خلص! 🎉»
            // خلال آخر ٦٠ ثانية في derivePetState
            doneAt: new Date().toISOString(),
          }),
        }));
        void get().refreshConversations();
        void get().refreshConversationMessages(convId);
        // IMG-REFRESH-FIX 2026-10-19 (شكوى المالك: الصور مش بتظهر في الشات
        // غير بعد قفل/فتح التطبيق). السبب: المرفقات اللي المساعد بيبعت
        // ملفاتها بتتكتب في الداتابيز بعد نهاية الدور بشويّة، فـrefresh
        // واحد لحظة onDone ممكن يسبقها ويلاقي القائمة من غير مرفقات.
        // الحل: إعادة محاولة متأخرة (بس للمحادثة دي) — إصلاح بدون
        // ما نحتاج المستخدم يقفل التطبيق.
        for (const delay of [1200, 3500]) {
          window.setTimeout(() => {
            // ما نعملش refresh لو المستخدم ساب المحادثة
            if (get().activeConversationId === convId) {
              void get().refreshConversationMessages(convId);
            }
          }, delay);
        }
      },
      onFailed: (error) => {
        streamClosers.delete(messageId);
        // TEMP-ERROR-FIX (2026-11-08): رسالة مكررة أثناء دور حي —
        // بتتفحص على الخطأ الخام قبل الترجمة، وبتتسجّل كإشعار هادي
        // (duplicateOfLiveTurn) مش كخطأ أحمر، ومن غير زر إعادة محاولة.
        // الدور الحي الأول مكمل ورده هو الإجابة.
        const duplicateOfLiveTurn = isDuplicateLiveTurnError(error);
        error = friendlyError(error);
        if (/not found|404/i.test(error)) {
          // the stream finished while we were away — just refetch
          void get().refreshConversationMessages(convId);
          return;
        }
        set((st) => ({
          messages: patchMessage(st.messages, convId, messageId, {
            status: "failed",
            error,
            // TEMP-ERROR-FIX (2026-11-08) — إشعار مكرر هادي، مش خطأ أحمر.
            duplicateOfLiveTurn: duplicateOfLiveTurn || undefined,
            // T8 — نفس التنظيف عند الفشل
            recovering: false,
            recoveringAttempt: undefined,
            statusText: undefined,
            // WORKER-C — stall state is terminal-cleared too.
            stalled: false,
          }),
        }));
      },
      onDisconnect: () => {
        streamClosers.delete(messageId);
        // maybe the stream finished while we were away — refetch to check
        const list = get().messages[convId];
        const msg = list?.find((m) => m.id === messageId);
        if (msg && msg.status === "streaming") {
          void get().refreshConversationMessages(convId);
          if (retries < 3) {
            retries += 1;
            window.setTimeout(() => {
              const still = get().messages[convId]?.find((m) => m.id === messageId);
              if (still && still.status === "streaming") {
                attach();
              }
            }, 1600);
          } else {
            // gave up retrying — mark stale row as failed so UI isn't stuck
            set((st) =>
              patchMessage(st.messages, convId, messageId, {
                status: "failed",
                error: "انقطع البث — جرّب إعادة المحاولة",
              })
            );
            // V35 (§18): الدور بيكمل detached على السيرفر بعد انقطاع
            // البث عند العميل — بدل ما نخلي العلامة المحلية «failed»
            // نهائية مغلوطة، بنوفّق مع مصدر الحقيقة (صف الرسالة على
            // السيرفر) في نافذة محدودة: لو خلص/فشل هناك بنعرض حالته
            // الفعلية، ولو لسه streaming بنعرضه صادقًا بتحديث دوري.
            reconcileDetachedTurn(convId, messageId, get);
          }
        } else {
          void get().refreshConversationMessages(convId);
        }
      },
    });
    streamClosers.set(messageId, close);
  };

  attach();
}

// ── V35 (§18): reconciliation loop for a turn that keeps running detached ──
// بعد ما عميل الـSSE يستسلم (3 محاولات)، الدور ممكن يكون لسه شغال على
// السيرفر (void generateAndPersist + SSE replay للواصلين متأخر). الحلقة
// دي بتوفّق حالة الواجهة مع صف الرسالة على السيرفر كل 10 ثواني لمدة
// ≈6 دقائق (نافذة أطول من شفاء السيرفر للـstreaming العالق بـ5 دقايق).
function reconcileDetachedTurn(convId: string, messageId: string, get: GetFn): void {
  const POLL_MS = 10_000;
  const MAX_TRIES = 36; // ≈ 6 دقائق
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    void (async () => {
      try {
        await get().refreshConversationMessages(convId);
      } catch {
        // عارض شبكة — نكمل المحاولات لنهاية النافذة
      }
      const row = get().messages[convId]?.find((m) => m.id === messageId);
      const terminal =
        !row || row.status === "done" || row.status === "failed" || row.status === "cancelled";
      if (terminal || tries >= MAX_TRIES) {
        window.clearInterval(timer);
      }
    })();
  }, POLL_MS);
}
