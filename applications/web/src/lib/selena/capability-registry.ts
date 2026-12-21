// ═══════════════════════════════════════════════════════════════════
// V32 — سجل القدرات الموحّد (Unified Capability Registry)
// أمر المالك: «كل قدرة مشروعة في المنصة لازم تكون AI-addressable،
// discoverable، permission-aware، وقابلة للتأليف» — المستخدم ميفتحش
// صفحة يدوي لما الوكيلة تقدر تعمل نفس العمل بالنيابة عنه.
//
// المبادئ:
//   1. نفس الترخيص: كل قدرة للـAI بتمشي على نفس auth/ownership/plan/
//      credits/quota بتاعة المسار المقابل للمستخدم — مفيش مسار خلفي.
//   2. اكتشاف ديناميكي: الوكيلة تنادي capabilities_list (أداة) أو
//      GET /selena/api/capabilities/catalog (مسار عام للواجهة) — مش
//      قايمة ثابتة متخزنة في البرومت.
//   3. صدق الحالة: كل قدرة بحالتها الفعلية (live | sandbox | blocked |
//      requires-config) — الوكيلة بتشوف الحقيقة زي المستخدم بالظبط.
//   4. أفعال خارجية: message_send (واتساب/تيليجرام) بتتحد بطلب صريح
//      من المستخدم في نفس الدور — الوكيلة مش بتبعت من نفسها.
// ═══════════════════════════════════════════════════════════════════

import { normalizeAr, tokenize } from "./skill-match";

export type CapabilityCategory =
  | "scheduling"
  | "messaging"
  | "files"
  | "library"
  | "research"
  | "media"
  | "vision"
  | "voice"
  | "memory"
  | "agents"
  | "platform"
  | "account"
  | "conversations"
  | "health"
  | "pets";

export type CapabilityStatus = "live" | "sandbox" | "blocked" | "requires-config";

export interface CapabilityParam {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  descriptionAr: string;
}

export interface CapabilityEntry {
  id: string;
  nameAr: string;
  category: CapabilityCategory;
  descriptionAr: string;
  /** قدرة إيه بالظبط (للاكتشاف الدلالي) */
  purposeAr: string;
  params: CapabilityParam[];
  /** نداء الـAI: [[SELENA_TOOL]] <tool> {…} */
  aiTool?: string;
  /** نداء JSON-RPC الداخلي: POST /selena/api/rpc */
  rpcMethod?: string;
  /** الواجهة: فين المستخدم يلاقي نفس القدرة بيده */
  userSurfaceAr?: string;
  auth: "user" | "admin";
  ownership: "userId" | "session" | "none";
  /** استحقاق الباقة (لو موجود) */
  plan?: { minPlan?: string; noteAr?: string };
  /** الفوترة: نفس فعل reserveBillable بتاع مسار المستخدم */
  billing?: {
    action?: string; // BillableAction
    noteAr?: string;
  };
  sideEffect: "read" | "write" | "external" | "destructive";
  /** confirmation: user-request = لازم طلب المستخدم الصريح في نفس الدور */
  confirmation: "none" | "user-request";
  execution: "sync" | "async";
  chainable: boolean;
  /** ينفع تتحط جوه مهمة مجدولة؟ */
  schedulable: boolean;
  status: CapabilityStatus;
  statusNoteAr?: string;
}

// ═══════════════════════════════════════════════════════════════════
// السجل — كل قدرة حقيقية في المنصة (مفيش قدرات وهمية هنا).
// الحالة "live" = شغال على الإنتاج؛ "sandbox" = بيئة المعاينة بس؛
// "blocked" = بيانات اعتماد/إعداد خارجي ناقص (مسجّل بصدق)؛
// "requires-config" = البنية موجودة والتكوين ناقص تفعيله.
// ═══════════════════════════════════════════════════════════════════
export const CAPABILITY_REGISTRY: CapabilityEntry[] = [
  // ── الاكتشاف نفسه (Meta) ──
  {
    id: "capabilities.list",
    nameAr: "اكتشاف القدرات",
    category: "platform",
    descriptionAr: "بحث/استعراض كل قدرات المنصة المتاحة لك بميتاداتا كاملة (باراميترات/استحقاق/فوترة/آثار جانبية)",
    purposeAr: "أي وقت الوكيلة محتاجة تعرف إيه المتاح أو تنفذ حاجة مش عارفة اسم أداتها",
    params: [
      { name: "query", type: "string", required: false, descriptionAr: "كلمة/كلمات البحث (عربي أو إنجليزي)" },
      { name: "category", type: "string", required: false, descriptionAr: "تصنيف: scheduling|messaging|files|library|research|media|vision|voice|memory|agents|platform|account|conversations|health|pets" },
    ],
    aiTool: "capabilities_list",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── الجدولة والأتمتة ──
  {
    id: "schedule.create",
    nameAr: "إنشاء مهمة مجدولة",
    category: "scheduling",
    descriptionAr: "إنشاء مهمة بتشتغل تلقائي (كل فترة/يوميًا/أسبوعيًا/شهريًا) بوكيل حقيقي — النتايج بتتحفظ وترتبط بحسابك",
    purposeAr: "تذكير/متابعة/تقرير دوري/أي شغل متكرر — «فكّرني كل يوم ٩ صباحًا» أو «اعملي تقرير أخبار كل ٦ ساعات»",
    params: [
      { name: "name", type: "string", required: true, descriptionAr: "اسم قصير للمهمة" },
      { name: "prompt", type: "string", required: true, descriptionAr: "الأمر اللي بيتنفذ كل مرة (وصف كامل للشغل)" },
      { name: "scheduleKind", type: "string", required: false, descriptionAr: "interval | daily | weekly | monthly (افتراضي interval)" },
      { name: "intervalMinutes", type: "number", required: false, descriptionAr: "للـinterval: كل كام دقيقة (١-٤٣٢٠٠)" },
      { name: "atTime", type: "string", required: false, descriptionAr: "لليومي/الأسبوعي/الشهري: «09:30»" },
      { name: "atDays", type: "string", required: false, descriptionAr: "أيام الأسبوع «0,1,2» (الأحد=0) أو أيام الشهر «1,15»" },
      { name: "mode", type: "string", required: false, descriptionAr: "chat | work (وضع تنفيذ كل تشغيلة)" },
    ],
    aiTool: "schedule_create",
    userSurfaceAr: "صفحة المهام المجدولة",
    auth: "user",
    ownership: "userId",
    billing: { action: "chat", noteAr: "كل تشغيلة بتحاسب كدورة شات/شغل عادية من حصة اليوم" },
    sideEffect: "write",
    confirmation: "user-request",
    execution: "async",
    chainable: true,
    schedulable: false,
    status: "live",
  },
  {
    id: "schedule.list",
    nameAr: "عرض المهام المجدولة",
    category: "scheduling",
    descriptionAr: "قايمة مهامك المجدولة بحالتها الحقيقية (آخر تشغيل/النتيجة/القادم/عدد التشغيلات)",
    purposeAr: "«مهامي المجدولة إيه؟» / مراجعة حالة التشغيل",
    params: [],
    aiTool: "schedule_list",
    userSurfaceAr: "صفحة المهام المجدولة",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "schedule.delete",
    nameAr: "حذف مهمة مجدولة",
    category: "scheduling",
    descriptionAr: "حذف مهمة من مهامك (بملكيتك بس) — بتقف فورًا وما بتشتغلش تاني",
    purposeAr: "«وقّفي مهمة كذا» / «امسحي التذكير ده»",
    params: [{ name: "id", type: "string", required: true, descriptionAr: "معرف المهمة (من schedule_list)" }],
    aiTool: "schedule_delete",
    userSurfaceAr: "صفحة المهام المجدولة",
    auth: "user",
    ownership: "userId",
    sideEffect: "destructive",
    confirmation: "user-request",
    execution: "sync",
    chainable: false,
    schedulable: false,
    status: "live",
  },

  // ── المراسلة (قنوات خارجية) ──
  {
    id: "message.send.whatsapp",
    nameAr: "إرسال واتساب",
    category: "messaging",
    descriptionAr: "إرسال رسالة واتساب نيابة عنك — عبر بوابة المنصة الحقيقية",
    purposeAr: "«ابعتلي/ابعت لفلان رسالة واتساب…»",
    params: [
      { name: "to", type: "string", required: true, descriptionAr: "رقم الواتساب مع كود الدولة" },
      { name: "text", type: "string", required: true, descriptionAr: "نص الرسالة" },
    ],
    aiTool: "message_send",
    userSurfaceAr: "صفحة الوصلات (WhatsApp)",
    auth: "user",
    ownership: "userId",
    plan: { minPlan: "pro", noteAr: "ربط وإرسال الواتساب متاح لـ Pro/Ultra (زي صفحة الوصلات بالظبط)" },
    sideEffect: "external",
    confirmation: "user-request",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "blocked",
    statusNoteAr: "بوابة الواتساب السحابية غير مهيأة على السيرفر — الإرسال مش متاح فعليًا دلوقتي (الحالة بتتحدث تلقائيًا أول ما البوابة تتهيأ)",
  },
  {
    id: "message.send.telegram",
    nameAr: "إرسال تيليجرام",
    category: "messaging",
    descriptionAr: "إرسال رسالة تيليجرام لحسابك المتواصل مع بوت المنصة — عبر Bot API حقيقي",
    purposeAr: "«ابعتلي على تيليجرام…» بعد ما تربط حسابك من صفحة الوصلات",
    params: [
      { name: "to", type: "string", required: false, descriptionAr: "معرف تيليجرام (اختياري — افتراضيًا حسابك المتواصل)" },
      { name: "text", type: "string", required: true, descriptionAr: "نص الرسالة" },
    ],
    aiTool: "message_send",
    userSurfaceAr: "صفحة الوصلات (Telegram)",
    auth: "user",
    ownership: "userId",
    sideEffect: "external",
    confirmation: "user-request",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "requires-config",
    statusNoteAr: "التوكن موجود على السيرفر — الإرسال الفعلي محتاج اتصال تيليجرام متواصل لحسابك (اربطه من صفحة الوصلات وابعت رسالة أولية للبوت)",
  },

  // ── الملفات والمكتبة ──
  {
    id: "files.list",
    nameAr: "عرض ملفاتي",
    category: "files",
    descriptionAr: "قايمة ملفاتك في مساحتك الدايمة (رفع/متولد/تنزيلات) بالبحث والتصنيف",
    purposeAr: "أي عمل على ملفات المستخدم — «ملفاتي إيه؟» / قبل file_read",
    params: [
      { name: "query", type: "string", required: false, descriptionAr: "بحث بالاسم" },
      { name: "category", type: "string", required: false, descriptionAr: "uploads|generated|library|downloads" },
    ],
    aiTool: "file_list",
    userSurfaceAr: "صفحة ملفاتي",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "files.read",
    nameAr: "قراءة ملف",
    category: "files",
    descriptionAr: "قراءة محتوى ملف من مساحة المستخدم فعليًا (نص/PDF/صورة وصفًا/صوت تفريغًا/بيانات)",
    purposeAr: "«اقرأ/لخّص/حلّل الملف ده» — الملف بيتقرا بملكية المستخدم",
    params: [
      { name: "name", type: "string", required: false, descriptionAr: "اسم الملف" },
      { name: "id", type: "string", required: false, descriptionAr: "معرف الملف" },
    ],
    aiTool: "file_read",
    userSurfaceAr: "الشات (مرفقات) + صفحة ملفاتي",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "library.search",
    nameAr: "بحث المكتبة",
    category: "library",
    descriptionAr: "بحث في مكتبة المستخدم (كل اللي اترفع أو اتولد واتحفظ لحسابه)",
    purposeAr: "استرجاع أصول سابقة بالاسم/المحتوى",
    params: [{ name: "query", type: "string", required: false, descriptionAr: "كلمة البحث" }],
    aiTool: "library_search",
    userSurfaceAr: "صفحة المكتبة",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "library.read",
    nameAr: "قراءة من المكتبة",
    category: "library",
    descriptionAr: "قراءة عنصر من مكتبة المستخدم بالمحتوى",
    purposeAr: "«اقري العنصر ده من مكتبتي»",
    params: [{ name: "id", type: "string", required: true, descriptionAr: "معرف العنصر (من library_search)" }],
    aiTool: "library_read",
    userSurfaceAr: "صفحة المكتبة",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    // V33 — سد ثغرة «الادّعاء بالحفظ» (اختبار B2): قدرة حقيقية للكتابة
    id: "library.write",
    nameAr: "حفظ ملف في المكتبة",
    category: "library",
    descriptionAr: "حفظ ملف نصي حقيقي في مكتبة المستخدم — صف حقيقي بمعرف وحجم (نفس ما بيوصل من الرفع)",
    purposeAr: "«احفظي/سجّلي دي في ملف» / «حط الملخص في مكتبتي» — بدل الوعد الكلامي",
    params: [
      { name: "name", type: "string", required: true, descriptionAr: "اسم الملف بامتداده (مثل ملخص.txt)" },
      { name: "content", type: "string", required: true, descriptionAr: "المحتوى النصي الكامل" },
      { name: "mime", type: "string", required: false, descriptionAr: "نوع نصي اختياري (افتراضي text/plain — text/* بس)" },
    ],
    aiTool: "library_write",
    userSurfaceAr: "صفحة المكتبة (رفع ملف)",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── البحث والقراءة ──
  {
    id: "web.search",
    nameAr: "بحث الإنترنت",
    category: "research",
    descriptionAr: "بحث حقيقي في الإنترنت بنتائج حديثة (نفس محرك بحث المنصة)",
    purposeAr: "أي معلومة ممكن تتغير — أسعار/أخبار/مواعيد/حقائق",
    params: [
      { name: "query", type: "string", required: true, descriptionAr: "كلمات البحث" },
      { name: "num", type: "number", required: false, descriptionAr: "عدد النتائج (٤-١٠)" },
    ],
    aiTool: "web_search",
    auth: "user",
    ownership: "userId",
    billing: { action: "search", noteAr: "حصة بحث يومية (نفس حصة مسار البحث)" },
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "web.read",
    nameAr: "قراءة صفحة",
    category: "research",
    descriptionAr: "قراءة أي رابط بالكامل واستخراج محتواه",
    purposeAr: "«اقري الرابط ده» / تكملة بحث",
    params: [{ name: "url", type: "string", required: true, descriptionAr: "الرابط" }],
    aiTool: "web_read",
    auth: "user",
    ownership: "userId",
    billing: { action: "web_read", noteAr: "حصة قراءة يومية (نفس حصة المسار)" },
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── الوسائط ──
  {
    id: "image.generate",
    nameAr: "توليد صورة",
    category: "media",
    descriptionAr: "توليد صورة حقيقية من وصف (نفس مزود توليد المنصة) — بتتحفظ في مكتبتك",
    purposeAr: "«ارسمي/صممي/ولّدي صورة…»",
    params: [
      { name: "prompt", type: "string", required: true, descriptionAr: "وصف الصورة" },
      { name: "size", type: "string", required: false, descriptionAr: "1024x1024 | 1344x768 | 768x1344" },
    ],
    aiTool: "image_generate",
    auth: "user",
    ownership: "userId",
    billing: { action: "image", noteAr: "حصة صور يومية (نفس حصة مسار توليد الصور)" },
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "vision.describe",
    nameAr: "تحليل صورة",
    category: "vision",
    descriptionAr: "تحليل أي صورة (مرفقة أو من مساحة الملفات) بالإجابة على سؤال",
    purposeAr: "«الصورة دي فيها إيه؟» / قراءة بيانات من صورة",
    params: [
      { name: "question", type: "string", required: false, descriptionAr: "سؤال عن الصورة" },
      { name: "imageBase64", type: "string", required: false, descriptionAr: "الصورة (لو مش مرفقة في الرسالة)" },
    ],
    aiTool: "vision_describe",
    auth: "user",
    ownership: "userId",
    billing: { action: "vision", noteAr: "حصة رؤية يومية (نفس حصة مسار الرؤية)" },
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "audio.transcribe",
    nameAr: "تفريغ صوت",
    category: "voice",
    descriptionAr: "تحويل ملف صوتي (من مساحتك أو مرفق) لنص — نفس محرك التفريغ",
    purposeAr: "«فرّغي الصوت ده» / «اسمعي الفويس نوت» — الوكيلة بتسمع الصوت بالتفريغ",
    params: [
      { name: "name", type: "string", required: false, descriptionAr: "اسم ملف الصوت في مساحتك" },
      { name: "id", type: "string", required: false, descriptionAr: "معرف الملف" },
    ],
    aiTool: "transcribe_audio",
    userSurfaceAr: "زرار الميكروفون + صفحة الصوتيات",
    auth: "user",
    ownership: "userId",
    billing: { action: "asr", noteAr: "حصة تفريغ يومية (نفس حصة مسار التفريغ)" },
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── الذاكرة ──
  {
    id: "memory.save",
    nameAr: "حفظ ذاكرة",
    category: "memory",
    descriptionAr: "حفظ ملاحظة دايمة عن المستخدم/شغله في ذاكرتك الخاصة بيه — بتتحقن تلقائيًا في كل دور جاي",
    purposeAr: "لما يبعتلك معلومة نفسك تفضل فاكراها (اسم/تفضيل/مشروع/رقم) — «افتكريني إني…»",
    params: [
      { name: "content", type: "string", required: true, descriptionAr: "الملاحظة (نص واضح ومكثف)" },
      { name: "topic", type: "string", required: false, descriptionAr: "تصنيف قصير (شخصي/شغل/مشروع-كذا)" },
    ],
    aiTool: "memory_save",
    userSurfaceAr: "الشات (أمر صريح) — بتظهر في بيانات حسابك",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "memory.search",
    nameAr: "بحث الذاكرة",
    category: "memory",
    descriptionAr: "بحث في ذاكرتك الدايمة عن المستخدم (كل الملاحظات المحفوظة)",
    purposeAr: "«افتكرتي إيه عن…؟» / قبل أي إجابة محتاجة سياق شخصي قديم",
    params: [{ name: "query", type: "string", required: false, descriptionAr: "كلمة البحث (فاضي = آخر الملاحظات)" }],
    aiTool: "memory_search",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── الوكلاء والمهام ──
  {
    id: "agents.task.create",
    nameAr: "تشغيل مهمة وكلاء",
    category: "agents",
    descriptionAr: "إطلاق مهمة سوارم حقيقية متعددة الوكلاء (فريق بيتوزع الشغل ويدمج النتايج)",
    purposeAr: "المهام الضخمة/المركبة اللي محتاجة توازي وتخصص",
    params: [
      { name: "goal", type: "string", required: true, descriptionAr: "هدف المهمة الكامل" },
      { name: "engine", type: "string", required: false, descriptionAr: "swarm | sequential | legacy | file" },
    ],
    aiTool: "create_task",
    userSurfaceAr: "وضع الشغل / صفحة المهام",
    auth: "user",
    ownership: "userId",
    billing: { action: "work", noteAr: "من حصة الشغل الأسبوعية" },
    sideEffect: "write",
    confirmation: "none",
    execution: "async",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "terminal.run",
    nameAr: "تنفيذ ترمنال",
    category: "platform",
    descriptionAr: "تنفيذ أمر bash حقيقي على بيئة التنفيذ وترجيع الناتج (وضع الشغل)",
    purposeAr: "أي عملية سيرفر/ملفات/أدوات/سكربتات",
    params: [
      { name: "command", type: "string", required: true, descriptionAr: "الأمر" },
      { name: "timeoutMs", type: "number", required: false, descriptionAr: "مهلة بالمللي (٣٠٠٠-٦٠٠٠٠)" },
    ],
    aiTool: "terminal_run",
    auth: "user",
    ownership: "none",
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
    statusNoteAr: "وضع الشغل فقط",
  },
  {
    id: "browser.action",
    nameAr: "متصفح حقيقي",
    category: "platform",
    descriptionAr: "التحكم في متصفح حقيقي: فتح/تصوير/كليك/تعبئة/تقييم (وضع الشغل)",
    purposeAr: "أي موقع/نموذج/تسجيل دخول ببيانات المستخدم",
    params: [{ name: "action", type: "string", required: true, descriptionAr: "open|snapshot|click|fill|type|press|get|eval|wait|back|reload|close" }],
    aiTool: "browser_action",
    auth: "user",
    ownership: "none",
    sideEffect: "external",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
    statusNoteAr: "وضع الشغل فقط",
  },
  {
    id: "sandbox.run",
    nameAr: "ساندبوكس كود",
    category: "platform",
    descriptionAr: "تنفيذ Python/Node في ساندبوكس Docker كامل بموارد محدودة — المخارج بتتحفظ في مساحتك",
    purposeAr: "تحليل بيانات/معالجة ملفات/كود يحتاج تنفيذ معزول",
    params: [{ name: "command", type: "string", required: true, descriptionAr: "الأمر (مثال: python3 script.py)" }],
    aiTool: "sandbox_run",
    userSurfaceAr: "صفحة الساندبوكس",
    auth: "user",
    ownership: "userId",
    billing: { action: "sandbox", noteAr: "١٢ إنشاء/يوم (نفس حصة المسار)" },
    sideEffect: "write",
    confirmation: "none",
    execution: "async",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "platform.rpc",
    nameAr: "نداء بوابة المنصة",
    category: "platform",
    descriptionAr: "نداء أي ميثود من ميثودز بوابة هيرمس عبر الجسر الموثق (العدّ الكلي للبوابة موثق من جرد 2026-09-27 ولم يُعاد التحقق منه في هذا التمرير)",
    purposeAr: "قدرات المنصة العميقة اللي ليها ميثود RPC — بيفتح كل البوابة بأمانة",
    params: [
      { name: "method", type: "string", required: true, descriptionAr: "اسم الميثود" },
      { name: "params", type: "object", required: false, descriptionAr: "الباراميترات" },
    ],
    aiTool: "rpc_call",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
    statusNoteAr: "الإنتاج فقط (بيئة المعاينة بدون بوابة)",
  },

  // ── AUDIT-B (2026-10-31): قدرات كانت منفذة فعلًا (أداة وكيل أو
  // ميثود RPC) لكنها غائبة من سجل الاكتشاف — أُضيفت هنا بلا اختراع
  // نداء جديد: كل واحدة تشير لتنفيذ موجود فعلًا. ──
  {
    id: "files.metadata",
    nameAr: "بيانات ملف",
    category: "files",
    descriptionAr: "بيانات ملف من مساحتك (النوع/الحجم/الفئة/المصدر/التاريخ/المعرف) بملكية المستخدم",
    purposeAr: "«بيانات الملف ده إيه؟» / قبل قراءة أو مشاركة ملف",
    params: [
      { name: "name", type: "string", required: false, descriptionAr: "اسم الملف" },
      { name: "id", type: "string", required: false, descriptionAr: "معرف الملف" },
    ],
    aiTool: "file_metadata",
    userSurfaceAr: "صفحة ملفاتي",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "sandbox.install",
    nameAr: "تثبيت حزمة في الساندبوكس",
    category: "platform",
    descriptionAr: "تثبيت حزمة Python داخل ساندبوكس المستخدم (عبر sandbox_run نفسه — لا نظام تنفيذ ثانٍ)",
    purposeAr: "«ثبّت حزمة كذا عشان الكود يشتغل» قبل تنفيذ ساندبوكس",
    params: [{ name: "package", type: "string", required: true, descriptionAr: "اسم الحزمة" }],
    aiTool: "sandbox_install",
    userSurfaceAr: "صفحة الساندبوكس",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "browser.login",
    nameAr: "محاولة دخول بمتصفح حقيقي",
    category: "platform",
    descriptionAr: "محاولة دخول حقيقية لموقع ببيانات المستخدم عبر المتصفح (وضع الشغل، جلسة لكل مستخدم)",
    purposeAr: "«ادخل على حسابي في الموقع ده» — بتقرير حقيقي من الصفحة نفسها",
    params: [
      { name: "site", type: "string", required: true, descriptionAr: "اسم الموقع" },
      { name: "url", type: "string", required: false, descriptionAr: "رابط الدخول" },
    ],
    aiTool: "browser_login",
    auth: "user",
    ownership: "none",
    sideEffect: "external",
    confirmation: "user-request",
    execution: "sync",
    chainable: true,
    schedulable: false,
    status: "live",
    statusNoteAr: "وضع الشغل فقط",
  },
  {
    id: "audio.tts",
    nameAr: "نطق نص",
    category: "voice",
    descriptionAr: "تحويل نص لكلام بصوت المستخدم (ميثود RPC — لا توجد أداة [[SELENA_TOOL]] tts في محرك الوكيل المحلي، فالاكتشاف هنا عبر rpcMethod فقط بلا aiTool مخترع)",
    purposeAr: "«انطق النص ده» عبر مسار RPC",
    params: [{ name: "text", type: "string", required: true, descriptionAr: "النص المطلوب نطقه" }],
    rpcMethod: "tts.speak",
    auth: "user",
    ownership: "userId",
    billing: { action: "tts", noteAr: "حصة نطق (نفس حصة مسار النطق)" },
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "agents.subagent.interrupt",
    nameAr: "إيقاف وكيل فرعي",
    category: "agents",
    descriptionAr: "إيقاف تعاوني لوكيل فرعي شغّال في محادثة حية (WS الدور الحي — النتيجة الجزئية بتتسلم)",
    purposeAr: "زر الإيقاف في بطاقة التفويض أثناء دور شغّال",
    params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "معرف المحادثة (شات سيلينا)" },
      { name: "subagentId", type: "string", required: true, descriptionAr: "معرف الوكيل الفرعي (sa-…)" },
    ],
    rpcMethod: "subagent.interrupt",
    userSurfaceAr: "بطاقة التفويض في الشات (زر إيقاف)",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "user-request",
    execution: "sync",
    chainable: false,
    schedulable: false,
    status: "live",
    statusNoteAr: "دور حي فقط — بلا دور حي لا يوجد وكيل فرعي ليُوقف",
  },
  {
    id: "agents.subagent.steer",
    nameAr: "توجيه وكيل فرعي",
    category: "agents",
    descriptionAr: "توجيه وكيل فرعي شغّال بنص تصحيحي (WS الدور الحي — بيتسلم مع أقرب نتيجة أداة)",
    purposeAr: "تصحيح مسار وكيل فرعي أثناء الدور من بطاقة التفويض",
    params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "معرف المحادثة (شات سيلينا)" },
      { name: "subagentId", type: "string", required: true, descriptionAr: "معرف الوكيل الفرعي (sa-…)" },
      { name: "text", type: "string", required: true, descriptionAr: "نص التوجيه" },
    ],
    rpcMethod: "subagent.steer",
    userSurfaceAr: "بطاقة التفويض في الشات (توجيه)",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "user-request",
    execution: "sync",
    chainable: false,
    schedulable: false,
    status: "live",
    statusNoteAr: "دور حي فقط",
  },

  // ── الحساب والفوترة ──
  {
    id: "account.usage",
    nameAr: "رصيدك واستهلاكك",
    category: "account",
    descriptionAr: "باقتك + رصيد الكريدتس + استهلاك اليوم الفعلي لكل حصة (شات/صور/بحث/صوتيات…) من سجل الاستخدام الحقيقي",
    purposeAr: "«باقتي إيه؟» / «فاضل قد إيه النهارده؟» / قبل فعل مكلف تشوفي الحالة",
    params: [],
    aiTool: "account_usage",
    userSurfaceAr: "صفحة حسابي + صفحة الكريدتس",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },
  {
    id: "models.list",
    nameAr: "موديلات باقتك",
    category: "account",
    descriptionAr: "التشكيلة المتاحة فعليًا لباقتك (المجاني والمدفوع المسموح)",
    purposeAr: "«الموديلات المتاحة قد إيه؟» / لو المستخدم يسأل عن الخيارات",
    params: [],
    aiTool: "models_list",
    userSurfaceAr: "منتقي الموديلات",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: false,
    status: "live",
  },
  {
    id: "settings.get",
    nameAr: "قراءة إعداداتك",
    category: "account",
    descriptionAr: "إعداداتك المحفوظة (الصوت/الثيم/قوائم الصوت المتاحة) — قراءة فقط",
    purposeAr: "الوكيلة تعرف تفضيلاتك الحالية (صوتك/ثيمك) من غير ما تغيرها",
    params: [],
    aiTool: "settings_get",
    userSurfaceAr: "الإعدادات",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: false,
    status: "live",
  },

  // ── المحادثات ──
  {
    id: "conversations.list",
    nameAr: "محادثاتك",
    category: "conversations",
    descriptionAr: "قايمة محادثاتك السابقة (عناوينها وحالتها) — للرجوع للسياق",
    purposeAr: "«محادثاتنا إيه؟» / تنسيق الأرشيف",
    params: [{ name: "query", type: "string", required: false, descriptionAr: "بحث في العناوين" }],
    rpcMethod: "conversations.list",
    userSurfaceAr: "الشريط الجانبي",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: true,
    schedulable: true,
    status: "live",
  },

  // ── الصحة والبيانات ──
  {
    id: "health.workout",
    nameAr: "خطتك الرياضية",
    category: "health",
    descriptionAr: "عرض خطة التمارين الحالية بتمارينها (بنك التمارين الحقيقي)",
    purposeAr: "«خطة تمريني إيه النهارده؟»",
    params: [],
    aiTool: "workout_plan",
    userSurfaceAr: "صفحة الجدول الرياضي",
    auth: "user",
    ownership: "userId",
    sideEffect: "read",
    confirmation: "none",
    execution: "sync",
    chainable: false,
    schedulable: true,
    status: "live",
  },
  {
    id: "pets.manage",
    nameAr: "إدارة الحيوان الأليف",
    category: "pets",
    descriptionAr: "معرض/اختيار/تسمية/تحجيم/إزالة الحيوان الأليف (عبر بوابة المنصة)",
    purposeAr: "«غيّري البتكس» / «سمّيه كذا»",
    params: [
      { name: "action", type: "string", required: true, descriptionAr: "gallery|info|select|rename|remove|disable|scale" },
      { name: "slug", type: "string", required: false, descriptionAr: "معرف الحيوان" },
      { name: "name", type: "string", required: false, descriptionAr: "الاسم الجديد" },
    ],
    aiTool: "pet_action",
    userSurfaceAr: "صفحة الحيوان الأليف",
    auth: "user",
    ownership: "userId",
    sideEffect: "write",
    confirmation: "none",
    execution: "sync",
    chainable: false,
    schedulable: false,
    status: "live",
    statusNoteAr: "الإنتاج فقط (بوابة هيرمس)",
  },
];

// ═══════════════════════════════════════════════════════════════════
// البحث في السجل — اكتشاف دلالي خفيف (كلمات/تصنيف/معرّفات)
// ═══════════════════════════════════════════════════════════════════
export interface CapabilitySearchResult {
  total: number;
  query?: string;
  category?: string;
  capabilities: Array<
    Pick<
      CapabilityEntry,
      | "id"
      | "nameAr"
      | "category"
      | "descriptionAr"
      | "aiTool"
      | "rpcMethod"
      | "params"
      | "sideEffect"
      | "confirmation"
      | "execution"
      | "status"
      | "statusNoteAr"
      | "plan"
      | "billing"
    > & { invokeAr: string }
  >;
}

const CATEGORY_KEYWORDS: Record<CapabilityCategory, string[]> = {
  scheduling: ["جدول", "جدولة", "تذكير", "دوري", "مهمة مجدولة", "schedule", "cron", "تلقائي", "أتمتة", "اتمتة"],
  messaging: ["رسالة", "رسايل", "واتساب", "تيليجرام", " telegram", "whatsapp", "تواصل", "إرسال", "ابعت", "مراسلة"],
  files: ["ملف", "ملفات", "رفع", "pdf", "مستند", "مستندات", "file", "upload"],
  library: ["مكتبة", "أصول", "library"],
  research: ["بحث", "ابحث", "إنترنت", "نت", "معلومات", "أخبار", "أسعار", "search", "قراءة صفحة", "رابط"],
  media: ["صورة", "صور", "رسم", "توليد صور", "تصميم", "بوستر", "image", "فيديو"],
  vision: ["رؤية", "تحليل صورة", "شوف الصورة", "vision", "وصف صورة"],
  voice: ["صوت", "صوتي", "تفريغ", "تسجيل", "voice", "transcribe", "اسمع"],
  memory: ["ذاكرة", "افتكر", "تذكر", "memory", "ملاحظة", "احفظلي"],
  agents: ["وكيل", "وكلاء", "سوارم", "فريق", "task", "مهمة شغل", "agent", "swarm"],
  platform: ["منصة", "بوابة", "ترمنال", "سيرفر", "أمر", "bash", "متصفح", "rpc", "ساندبوكس", "docker", "كود"],
  account: ["حساب", "باقة", "رصيد", "كريدتس", "استهلاك", "حصة", "خطة", "موديل", "إعدادات"],
  conversations: ["محادثة", "محادثات", "شات", "سجل", "أرشيف"],
  health: ["رياضة", "تمرين", "جدول رياضي", "workout", "لياقة"],
  pets: ["بتكس", "حيوان", "pet", "أليف"],
};

/** البحث في السجل: كلمة حرة + تصنيف + fallback لكل السجل
 *  EXECUTION-R4 (F4 gap): previously compact() always returned the
 *  callable rpcMethod + its RPC invoke string to every authenticated
 *  caller of GET /selena/api/capabilities, even though F4 had removed
 *  discover()'s rpcCatalog for non-admins — the same method names
 *  leaked back through the registry. Now rpcMethod details are
 *  opt-in: includeRpc defaults to FALSE (fail-closed for any future
 *  caller). The browser catalog route passes isAdmin; server-side
 *  agent discovery (tools.ts / gap-recovery.ts) passes true explicitly
 *  because RPC execution itself is still gated by level in
 *  rpc-registry.ts — the model context is not the public catalog. */
export function searchCapabilities(
  query?: string,
  category?: string,
  opts?: { includeRpc?: boolean }
): CapabilitySearchResult {
  const includeRpc = opts?.includeRpc === true;
  // P2 (d): Arabic-normalised, token-based, exact-name-first. The old
  // scorer lower-cased only, so "المهام المجدولة" never matched
  // "المهام المجدوله" (ة/ه), and a substring hit on a long description
  // could outrank the capability whose NAME is the query.
  const q = normalizeAr(query ?? "").trim();
  const cat = (category ?? "").trim().toLowerCase();
  let pool = CAPABILITY_REGISTRY;
  if (cat && CATEGORY_KEYWORDS[cat as CapabilityCategory]) {
    pool = pool.filter((c) => c.category === (cat as CapabilityCategory));
  }
  if (!q) {
    return { total: pool.length, query: q || undefined, category: cat || undefined, capabilities: pool.map((c) => compact(c, includeRpc)) };
  }
  const qtoks = tokenize(q);
  const scored = pool
    .map((c) => {
      const hayText = `${c.id} ${c.nameAr} ${c.descriptionAr} ${c.purposeAr} ${c.aiTool ?? ""} ${(CATEGORY_KEYWORDS[c.category] ?? []).join(" ")}`;
      const hay = normalizeAr(hayText);
      const hayToks = new Set(tokenize(hayText));
      let score = 0;
      // Exact name (or id) == the whole query: always first.
      if (normalizeAr(c.nameAr) === q || normalizeAr(c.id) === q) score += 100;
      else if (normalizeAr(c.nameAr).includes(q) || hay.includes(q)) score += 10;
      for (const word of qtoks) {
        if (hayToks.has(word)) score += 3;
      }
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const hits = scored.map((x) => x.c);
  return {
    total: hits.length,
    query: q,
    category: cat || undefined,
    capabilities: hits.map((c) => compact(c, includeRpc)),
  };
}

function compact(c: CapabilityEntry, includeRpc: boolean): CapabilitySearchResult["capabilities"][number] {
  const invoke = c.aiTool
    ? `[[SELENA_TOOL]] ${c.aiTool} {${c.params.map((p) => `"${p.name}": ${p.required ? "…" : "(اختياري) …"}`).join(", ")}}`
    : includeRpc && c.rpcMethod
      ? `POST /selena/api/rpc {"method":"${c.rpcMethod}","params":{…}}`
      : "(قدرة واجهة — مفيش نداء مباشر)";
  return {
    id: c.id,
    nameAr: c.nameAr,
    category: c.category,
    descriptionAr: c.descriptionAr,
    aiTool: c.aiTool,
    // EXECUTION-R4: non-admin callers get undefined here (no callable
    // method name, no RPC invoke string). Params/descriptions stay —
    // they describe the capability, they are not a callable address.
    rpcMethod: includeRpc ? c.rpcMethod : undefined,
    params: c.params,
    sideEffect: c.sideEffect,
    confirmation: c.confirmation,
    execution: c.execution,
    status: c.status,
    statusNoteAr: c.statusNoteAr,
    plan: c.plan,
    billing: c.billing,
    invokeAr: invoke,
  };
}

/** ملخص الإحصائيات (للواجهة والتقارير) */
export function capabilityStats() {
  const byCategory: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const c of CAPABILITY_REGISTRY) {
    byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
    byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
  }
  return {
    total: CAPABILITY_REGISTRY.length,
    aiAddressable: CAPABILITY_REGISTRY.filter((c) => c.aiTool).length,
    rpcAddressable: CAPABILITY_REGISTRY.filter((c) => c.rpcMethod).length,
    byCategory,
    byStatus,
    generatedAt: new Date().toISOString(),
  };
}
