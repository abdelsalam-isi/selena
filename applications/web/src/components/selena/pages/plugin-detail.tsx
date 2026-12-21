// ═══════════════════════════════════════════════════════════════════
// تفاصيل الإضافة + اشتقاق موجّه «جرّبها في الشات» (Phase 2 Continuation)
// ── قواعد صارمة (موثقة لأنها قرارات منتج، لا مجرد كود) ─────────────
// 1. لا يُولَّد أبدًا موجّه أعمى من نوع «عايز أستخدم «plugin-id»» —
//    الموجّه يُشتق من إجراء حقيقي معلن للإضافة (deriveTryPrompt)، وإن
//    لم يوجد إجراء آمن قابل للاشتقاق يُستخدم سؤال عام صادق («إيه اللي
//    تقدر تعمله…؟») أو لا يظهر زر إطلاقًا (بنية داخلية/محظورة).
// 2. لا أسماء أدوات داخلية خام في واجهة المستخدم العادي: الإجراءات
//    المعروضة إما تسميات عربية مفهومة لأدوات معروفة (ACTION_AR)، أو
//    عدد فقط. الأسماء الخام تظهر للأدمن/المطوّر فقط (قسم تقني مشروط).
// 3. لا زر «ربط» وهمي: إضافات الحسابات تعرض حالتها الحقيقية
//    («يتطلب ربط الحساب») + زر سؤال عن الإمكانية والربط فقط.
// 4. «افتح دور شغل» لإضافات وضع الشغل ليست صفحة جديدة: هي ملء
//    الكومبوزر بموجّه شغل، والمستخدم يرسله من شات شغل — والنص يقول
//    ذلك صراحة. لا مساحات تزيينية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { prefillComposer } from "../chat/composer";

export interface HubPlugin {
  name: string;
  description: string | null;
  enabled: boolean;
  category: string;
  categoryAr: string;
  status: "available" | "connected" | "needs-connection" | "needs-configuration" | "unavailable";
  statusAr: string;
  statusReason: string;
  howTo: string;
  n_tools: number;
  actions?: string[];
  tools?: string[];
  dir?: string;
  version?: string;
  source?: string;
}

const DISPLAY_AR: Record<string, string> = {
  weather: "الطقس",
  "public-holidays": "العطل وأيام العمل",
  openalex: "البحث العلمي (OpenAlex)",
  "lib-docs": "توثيق المكتبات",
  "image-utils": "أدوات الصور",
  "doc-markdown": "تحويل المستندات",
  "pdf-surgeon": "جرّاح PDF",
  "mybot-farm": "سوق البوتات",
  "bot-forge": "صانع البوتات",
  "agency-agents-router": "موجه وكلاء Agency",
  "agent-batch": "منسق المهام المتوازية",
  "chrome-profiles": "ملفات المتصفح",
  google_meet: "Google Meet",
  spotify: "Spotify",
  homeassistant: "Home Assistant",
  "hermes-video-editor": "محرر الفيديو",
};

export function displayName(name: string): string {
  return DISPLAY_AR[name] ?? name;
}

const WHAT_IT_DOES_AR: Record<string, string> = {
  weather: "إضافة الطقس معطّلة في الإعداد — الطقس الحي في سيلينا يأتي من سيرفر MCP weather، وليس من هذه الإضافة.",
  "public-holidays": "عطل رسمية لأكثر من 200 دولة، وحساب أيام العمل والمواعيد.",
  openalex: "بحث علمي في ملايين الأوراق: بحث وفتح وتفاصيل وأوراق مشابهة.",
  "lib-docs": "الوصول إلى توثيق المكتبات وقراءة صفحاته.",
  "image-utils": "عمليات على ملفات الصور المحلية: معلومات وتغيير حجم الصور ثبتتا حيًا؛ القص والتدوير وتحويل الصيغة بالوصف فقط.",
  "doc-markdown": "تحويل المستندات إلى ماركداون — معطّلة حاليًا بانتظار مراجعة أمنية.",
  "pdf-surgeon": "فحص واستبدال نص داخل PDF — الاستبدال الناجح غير مثبت، ويفشل في الإنتاج لنقص مكتبة.",
  "mybot-farm": "تصفح سوق mybot.farm وقراءة الحزم — التثبيت الحقيقي لم يُختبر حيًا.",
  "bot-forge": "بناء بوتات كاملة (اسم وشكل وذاكرة وأدوات) — متاح من الكتالوج؛ إنشاء بوت كامل من صفحة بوتاتي غير متاح لأن البوتات الكاملة مشتركة على الجهاز مش لكل مستخدم.",
  "agency-agents-router": "بحث وتحميل وكلاء Agency المتخصصين — التفويض الفعلي غير مثبت.",
  "agent-batch": "تنسيق مهام متوازية داخل دور شغل.",
  "chrome-profiles": "ملف متصفح مخصص لدور شغل (تحكم مقيد بالموافقة).",
  google_meet: "لم يُعثر على أداة وكيل لـ Google Meet في الاختبار الحي — التوفر غير مؤكد.",
  spotify: "تشغيل وقوائم وبحث موسيقى Spotify — يتطلب ربط Spotify.",
  homeassistant: "قراءة أجهزة المنزل الذكي وتشغيل خدماتها — يتطلب ربط نسخة Home Assistant.",
  "hermes-video-editor": "محرر فيديو محلي — غير متاح حاليًا في Selena لعدم وجود مسار التقاط للناتج.",
};

export function whatItDoes(p: HubPlugin): string {
  return WHAT_IT_DOES_AR[p.name] ?? p.description ?? "لا يوجد وصف متاح من الكتالوج — هذه الإضافة على الأرجح بنية خلفية داخلية.";
}

// ── نتائج الاختبار الحي لطبقة الإضافات (2026-11-02) ───────────────
// مصدرها اختبار حي عبر جسر أدوات Hermes على نسخة اختبار (وليس بيانات
// الكتالوج): forceUnavailable تعني أن زر «جرّبها في الشات» لا يظهر لأن
// الأداة غير متاحة في شات الإنتاج أصلًا — حتى لو عملت على نسخة الاختبار.
// الإضافات غير المدرجة هنا لم تُختبر فرديًا، وتُعرض كذلك بصراحة.
export interface PluginTested { verdict: string; note: string; forceUnavailable: boolean; }
export const PLUGIN_TESTED: Record<string, PluginTested> = {
  weather: { verdict: "معطّلة — غير متاحة", note: "معطّلة في إعداد الإنتاج (plugins.disabled)؛ أدوات wx_* غير مسجلة. الطقس الحي في سيلينا يأتي من سيرفر MCP weather (طبقة أخرى).", forceUnavailable: true },
  "doc-markdown": { verdict: "معطّلة — غير متاحة", note: "معطّلة في إعداد الإنتاج؛ أداة doc_convert غير مسجلة. التفعيل معلق على مراجعة أمنية: وصفها يقول إن المحوّل المحلي ليس معزولًا بحدود المستخدم، وتغطية سياج القراءة له غير مثبتة.", forceUnavailable: true },
  google_meet: { verdict: "غير مثبتة", note: "لم يُعثر على أي اسم أداة Meet في الاختبار الحي (لا دليل إضافة، لا أداة في الكود) رغم ورود الاسم في إعداد الإنتاج؛ التوفر غير مؤكد.", forceUnavailable: true },
  "bot-forge": { verdict: "متاحة من الكتالوج", note: "الكتالوج يقول: مفعّلة ومتاحة (14 إجراء)؛ فحص التثبيت والقائمة والصحة ثبتت على نسخة اختبار. ادعاء قديم عن نقص مكوّن داخلي في التطبيق ثبت أنه عيب في نسخة الاختبار نفسها، ونجاح التشغيل في التطبيق نفسه غير مثبت مباشرة. إنشاء بوت كامل من صفحة بوتاتي غير متاح لأن البوتات الكاملة مشتركة على الجهاز مش لكل مستخدم (إتاحة منفصلة لكل مستخدم معلقة).", forceUnavailable: false },
  "mybot-farm": { verdict: "تعمل جزئيًا (اختبار)", note: "البحث وقراءة الحزم والتجربة الجافة ثبتت حيًا؛ التثبيت الحقيقي لم يُنفذ. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "agency-agents-router": { verdict: "جزئي", note: "البحث والفحص والتحميل ثبتت حيًا؛ التفويض يعيد نجاحًا كاذبًا (خطأ سياق أب) وغير مثبت.", forceUnavailable: false },
  "agent-batch": { verdict: "جزئي (اختبار)", note: "قراءة الخطة وبوابة المراحل تعملان؛ توزيع المهام على وكلاء غير مثبت. غير مدرج في أدوات إنتاج الشات.", forceUnavailable: true },
  "chrome-profiles": { verdict: "يحتاج إعداد", note: "قائمة الملفات تعمل (0 ملف مهيأ في الاختبار)؛ التبديل لملف حقيقي غير مثبت.", forceUnavailable: false },
  "pdf-surgeon": { verdict: "جزئي (اختبار)", note: "الفحص يعمل والاستبدال رُفض بأمان على ملف الاختبار؛ استبدال ناجح غير مثبت. يفشل في الإنتاج لنقص PyMuPDF.", forceUnavailable: true },
  "public-holidays": { verdict: "تعمل (اختبار)", note: "4 أدوات ثبتت حيًا (عطل مصر 2026: 15 عطلة؛ حساب أيام العمل). غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "lib-docs": { verdict: "تعمل (اختبار)", note: "الحل والقراءة والسجل ثبتت حيًا (PyPI fastapi 0.162.0 + README). غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  openalex: { verdict: "تعمل (اختبار)", note: "العدّ والبحث والحل والقراءة ثبتت حيًا مع عدّاد تكلفة (بحث $0.001). غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "image-utils": { verdict: "تعمل جزئيًا (اختبار)", note: "معلومات الصورة وتغيير الحجم ثبتا حيًا؛ القص والتدوير وتحويل الصيغة والتحسين بالوصف فقط. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "hermes-video-editor": { verdict: "تعمل على مستوى Hermes", note: "فحص الأدوات وتقارير ffprobe ثبتتا حيًا؛ ملف مرفوع في شات سيلينا لا يصل للأداة بعد (لا يوجد معامل FileAsset).", forceUnavailable: false },
  homeassistant: { verdict: "يحتاج ربط حساب", note: "الأدوات مخفية حتى يُضبط HASS_TOKEN (بوابة check_fn)؛ في الإنتاج يضاف نقص aiohttp كعائق ثانٍ.", forceUnavailable: false },
  spotify: { verdict: "يحتاج ربط حساب", note: "الأدوات مخفية حتى تسجيل دخول Spotify (بوابة logged_in).", forceUnavailable: false },
  "a2a-platform": { verdict: "غير مسجلة في جلسات الداشبورد", note: "رغم ورود a2a في إعداد الإنتاج، أدواتها لا تُسجل في جلسات الداشبورد؛ إثبات CLI/TUI غير متوفر.", forceUnavailable: true },
  "hermes-herald": { verdict: "قراءة فقط (اختبار)", note: "أدوات القراءة ثبتت ومتطابقة للمستخدم العادي والأدمن — لا بوابة أدمن داخل الأداة؛ أدوات التنفيذ غير مختبرة. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "hermes-iroh-interconnect": { verdict: "حالة فقط (اختبار)", note: "الحالة والقائمة ثبتتا (لا وسيط، 0 أقران)؛ الربط والمكالمات ونقل الملفات غير مختبرة. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  local_knowledge: { verdict: "تعمل", note: "بحث المعرفة المحلية ثبت حيًا (نتيجتان، فهرس أُعيد بناؤه تلقائيًا).", forceUnavailable: false },
  "selena-capabilities": { verdict: "جزئي — مسار معطّل", note: "مسار الاستعلام يعمل؛ مسار الملخص بلا استعلام معطّل (NameError). غير مدرجة في أدوات إنتاج الشات؛ مركز سيلينا يخدمه خدمة الكتالوج مباشرة.", forceUnavailable: true },
  agora: { verdict: "قراءة فقط (اختبار)", note: "قائمة الفرق ثبتت (فارغة)؛ 19 أداة أخرى بالكود فقط. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "hermes-teammates": { verdict: "قراءة فقط (اختبار)", note: "قائمة الزملاء ثبتت (فارغة)؛ التعيين والانتظار والرسائل بالكود فقط. غير مدرجة في أدوات إنتاج الشات.", forceUnavailable: true },
  "selena-chat-files": { verdict: "مسجلة بالكود فقط", note: "أداة توصيل ملفات chat_send_file مسجلة في الكود رغم إعلان 0 أدوات؛ لم تُختبر حيًا.", forceUnavailable: false },
};
export function testedView(p: HubPlugin): { view: HubPlugin; tested: PluginTested | null } {
  const t = PLUGIN_TESTED[p.name] ?? null;
  if (t && t.forceUnavailable) return { view: { ...p, status: "unavailable", statusAr: t.verdict }, tested: t };
  return { view: p, tested: t };
}

// تسميات عربية مفهومة لأدوات معروفة فقط. أي أداة غير مدرجة هنا لا
// تُعرض باسمها الخام للمستخدم العادي — يُعرض عدد الإجراءات فقط.
const ACTION_AR: Record<string, string> = {
  wx_conditions: "حالة الطقس الحالية",
  wx_forecast: "توقعات الطقس",
  wx_alerts: "تنبيهات الطقس",
  wx_metar: "بيانات محطات الطقس",
  wx_brief: "ملخص طقس موجز",
  holidays_list: "قائمة العطل الرسمية",
  workday_check: "فحص يوم عمل",
  workdays_count: "عدّ أيام العمل",
  workdays_add: "إضافة أيام عمل لموعد",
  openalex_search: "بحث في الأوراق العلمية",
  openalex_resolve: "فتح ورقة علمية محددة",
  openalex_get: "تفاصيل ورقة علمية",
  openalex_count: "عدّ نتائج البحث العلمي",
  openalex_related: "أوراق مشابهة",
  lib_docs_resolve: "الوصول لتوثيق مكتبة",
  lib_docs_get: "قراءة صفحة توثيق",
  lib_docs_recent: "أحدث صفحات التوثيق",
  image_info: "معلومات الصورة",
  image_resize: "تغيير حجم الصورة",
  image_crop: "قصّ الصورة",
  image_rotate: "تدوير الصورة",
  image_convert: "تحويل صيغة الصورة",
  doc_convert: "تحويل مستند لماركداون",
  pdf_replace_text: "استبدال نص داخل PDF",
  farm_search: "بحث في سوق البوتات",
  farm_get_pack: "تفاصيل حزمة بوت",
  farm_get_stall: "تفاصيل متجر بوت",
  farm_plant: "تثبيت بوت من السوق",
  farm_reinstall: "إعادة تثبيت بوت",
  create_agent: "إنشاء بوت جديد",
  create_team: "إنشاء فريق بوتات",
  teach_agent: "تعليم بوت مهارة",
  update_agent: "تحديث بوت",
  copy_agent: "نسخ بوت",
  agency_agents_search: "بحث في وكلاء Agency",
  agency_agents_inspect: "فحص وكيل",
  agency_agents_load: "تحميل وكيل لدور الشغل",
  agency_agents_delegate: "تفويض مهمة لوكيل",
  agent_batch_plan: "تخطيط مهام متوازية",
  agent_batch_phase: "تنفيذ مرحلة مهام",
  browser_profile: "استخدام ملف متصفح لدور شغل",
  spotify_playback: "التشغيل",
  spotify_devices: "الأجهزة المتاحة",
  spotify_queue: "قائمة الانتظار",
  spotify_search: "بحث موسيقى",
  spotify_playlists: "قوائم التشغيل",
  ha_list_entities: "قائمة أجهزة المنزل",
  ha_get_state: "حالة جهاز",
  ha_list_services: "خدمات المنزل المتاحة",
  ha_call_service: "تشغيل خدمة منزلية",
};

/** تسميات مفهومة للأدوات المعروفة فقط؛ غير المعروف لا يُكشف اسمه الخام. */
export function humanizeActions(tools: string[] | undefined): string[] {
  if (!tools) return [];
  const out: string[] = [];
  for (const t of tools) {
    const ar = ACTION_AR[t];
    if (ar && !out.includes(ar)) out.push(ar);
  }
  return out;
}

// ── اشتقاق موجّه «جرّبها في الشات» من إجراءات حقيقية ─────────────
// كل حالة مبنية على أداة معلنة فعلًا للإضافة. لا اختراع إجراءات، ولا
// موجّه أعمى باسم الإضافة. null = لا زر استخدام (بنية داخلية/محظورة/
// تحتاج ربطًا — الأخيرة لها زر سؤال منفصل، انظر deriveAskPrompt).
export function deriveTryPrompt(p: HubPlugin, tools: string[] | undefined): string | null {
  if (p.status !== "available" && p.status !== "connected") return null;
  // الشكل الآمن للمستخدم لا يحمل أسماء أدوات خام (tools === undefined):
  // الاشتقاق حينها يعتمد على خريطة الأسماء الموثقة من الكتالوج المجمّد
  // (weather يحمل wx_conditions فعلًا، إلخ) — أما الشكل الإداري فيتحقق
  // من الأدوات الحقيقية. أدوات فارغة مثبتة (n_tools = 0، بنية خلفية)
  // = لا موجّه إطلاقًا.
  if (tools !== undefined && tools.length === 0) return null;
  if (tools === undefined && p.n_tools === 0) return null;
  const has = (t: string) => tools === undefined || (tools ?? []).includes(t);
  switch (p.name) {
    case "weather":
      if (has("wx_conditions")) return "عايز أجيبلي حالة الطقس في القاهرة";
      if (has("wx_forecast")) return "عايز توقعات الطقس في القاهرة للأيام الجاية";
      break;
    case "public-holidays":
      if (has("holidays_list")) return "عايز أعرف العطل الرسمية في مصر السنة دي";
      if (has("workday_check")) return "هل يوم الأحد الجاي يوم عمل في مصر؟";
      break;
    case "openalex":
      if (has("openalex_search")) return "دوّرلي على أوراق علمية عن استخدام الذكاء الاصطناعي في الطب";
      break;
    case "lib-docs":
      if (has("lib_docs_resolve")) return "عايز توثيق مكتبة React — هاتلي أهم الصفحات";
      break;
    case "image-utils":
      if (has("image_convert") || has("image_resize")) return "حوّل الصورة المرفقة لصيغة JPG وصغّر حجمها";
      break;
    case "doc-markdown":
      if (has("doc_convert")) return "حوّل الملف المرفق لماركداون";
      break;
    case "pdf-surgeon":
      if (has("pdf_replace_text")) return "استبدل كلمة «القديم» بكلمة «الجديد» في ملف الـ PDF المرفق";
      break;
    case "mybot-farm":
      if (has("farm_search")) return "دوّرلي على بوتات مساعدة للمهام اليومية في سوق mybot.farm";
      break;
    case "bot-forge":
      if (has("create_agent")) return "اعملي بوت مساعد لمتابعة مهامي اليومية";
      break;
    case "agency-agents-router":
      if (has("agency_agents_search")) return "دوّرلي على وكيل متخصص في اختبار الـ APIs من فريق Agency";
      break;
    case "agent-batch":
      if (has("agent_batch_plan")) return "عايز أنسّق مجموعة مهام متوازية داخل دور شغل";
      break;
    case "chrome-profiles":
      return "إيه ملفات المتصفح المتاحة لاستخدامها في دور شغل؟";
    default:
      break;
  }
  // بديل عام صادق: سؤال عن الإمكانية، لا ادعاء استخدام — فقط عندما
  // تكون الإضافة متاحة فعلًا ولها أدوات معلنة (أو شكل آمن بلا أدوات
  // خام، وحالته متاح/متصل مما يعني أدوات معلنة على الخادم).
  if ((tools ?? []).length > 0 || (tools === undefined && p.n_tools > 0)) return `إيه اللي تقدر تعمله بقدرة «${displayName(p.name)}»؟`;
  return null;
}

/** سؤال عام صادق لإضافات الحسابات: عن الإمكانية وحالة الربط — لا ادعاء استخدام. */
export function deriveAskPrompt(p: HubPlugin): string | null {
  if (p.status !== "needs-connection") return null;
  return `إيه اللي تقدر تعمله مع «${displayName(p.name)}»؟ وهل حسابي مربوط بيها عندك ولا لأ؟`;
}

export function PluginDetail({ plugin, isAdmin, onBack }: { plugin: HubPlugin; isAdmin: boolean; onBack: () => void }) {
  const tools = plugin.tools;
  const { view, tested } = testedView(plugin);
  // للمستخدم العادي: التسميات المفهومة تأتي من الخادم (actions) لأن
  // الأسماء الخام لا تُرسل له أصلًا؛ للأدمن: تُشتق من الأدوات الخام.
  const humanized = plugin.actions && plugin.actions.length > 0 ? plugin.actions : humanizeActions(tools);
  const tryPrompt = deriveTryPrompt(view, tools);
  const askPrompt = deriveAskPrompt(view);
  const isWorkMode = view.status === "connected" && ["agency-agents-router", "agent-batch", "chrome-profiles"].includes(plugin.name);
  const statusColor =
    view.status === "available" ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
    : view.status === "connected" ? "border-sky-400/40 bg-sky-400/10 text-sky-300"
    : view.status === "needs-connection" ? "border-violet-400/40 bg-violet-400/10 text-violet-300"
    : view.status === "needs-configuration" ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
    : "border-slate-400/40 bg-slate-400/10 text-slate-300";
  return (
    <div className="mt-4 rounded-2xl border border-amber-400/30 bg-white/5 p-5">
      <button type="button" onClick={onBack} className="text-sm text-slate-300 underline">← عودة للقائمة</button>
      <h3 className="mt-2 text-xl font-bold text-slate-100">{displayName(plugin.name)}</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <span className={`rounded-full border px-2 py-0.5 text-xs ${statusColor}`}>{view.statusAr}</span>
        <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{plugin.categoryAr}</span>
        {plugin.enabled
          ? <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">مفعّلة</span>
          : <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">معطّلة</span>}
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-200">{whatItDoes(plugin)}</p>
      <p className="mt-2 text-sm text-slate-400">{plugin.statusReason}</p>
      {tested ? (
        <div className="mt-3 rounded-xl border border-white/10 bg-white/5 p-3">
          <div className="text-xs font-bold text-slate-300">نتيجة الاختبار الحي (طبقة الإضافات، 2026-11-02)</div>
          <p className="mt-1 text-sm text-slate-400">{tested.verdict} — {tested.note}</p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-500">لم تُختبر هذه الإضافة فرديًا في طبقة الإضافات — مدرجة من الكتالوج فقط.</p>
      )}
      <div className="mt-3 rounded-xl border border-white/10 bg-white/5 p-3">
        <div className="text-xs font-bold text-slate-300">إزاي تستخدمها؟</div>
        <p className="mt-1 text-sm text-slate-400">{plugin.howTo}</p>
      </div>
      <div className="mt-3">
        <div className="text-xs font-bold text-slate-300">الإجراءات المتاحة ({plugin.n_tools})</div>
        {humanized.length > 0 ? (
          <ul className="mt-1 list-disc pr-5 text-sm text-slate-400">
            {humanized.map((a) => <li key={a}>{a}</li>)}
          </ul>
        ) : plugin.n_tools > 0 ? (
          <p className="mt-1 text-sm text-slate-400">هذه الإضافة تعلن {plugin.n_tools} إجراءً — تفاصيلها الداخلية لا تُعرض هنا.</p>
        ) : (
          <p className="mt-1 text-sm text-slate-400">لا إجراءات معلنة مباشرة — تعمل في الخلفية أو تحتاج إعدادًا.</p>
        )}
      </div>
      {tryPrompt && (
        <div className="mt-4">
          <button type="button" onClick={() => prefillComposer(tryPrompt)}
            className="rounded-full border border-amber-400/40 bg-amber-400/10 px-5 py-2 text-sm text-amber-200">
            {isWorkMode ? "افتح دور شغل بهذه الإضافة" : "جرّبها في الشات"}
          </button>
          <p className="mt-1 text-xs text-slate-500">
            {isWorkMode
              ? "سيتم ملء الكومبوزر بالمثال — افتح شات شغل وأرسلها من هناك."
              : "سيتم ملء الكومبوزر بمثال حقيقي — عدّل عليه قبل الإرسال."}
            <span className="block">المثال: «{tryPrompt}»</span>
          </p>
        </div>
      )}
      {askPrompt && (
        <div className="mt-4">
          <button type="button" onClick={() => prefillComposer(askPrompt)}
            className="rounded-full border border-violet-400/40 bg-violet-400/10 px-5 py-2 text-sm text-violet-200">
            اسأل عن الإمكانية والربط
          </button>
          <p className="mt-1 text-xs text-slate-500">لا يوجد زر ربط وهمي — هذا السؤال يستفسر عن الإمكانية وحالة الربط الحقيقية فقط.</p>
        </div>
      )}
      {!tryPrompt && !askPrompt && (
        <p className="mt-4 text-sm text-slate-500">لا يوجد زر تجربة هنا — هذه الإضافة غير متاحة للاستخدام المباشر من الشات.</p>
      )}
      {isAdmin && (
        <div className="mt-4 rounded-xl border border-dashed border-white/20 p-3">
          <div className="text-xs font-bold text-slate-300">تفاصيل تقنية (للأدمن/المطوّر فقط)</div>
          <p className="mt-1 text-xs text-slate-500">
            الاسم المسجل: {plugin.name}
            {plugin.dir ? ` · المسار: ${plugin.dir}` : ""}
            {plugin.version ? ` · الإصدار: ${plugin.version}` : ""}
            {plugin.source ? ` · المصدر: ${plugin.source}` : ""}
          </p>
          {tools && tools.length > 0 && (
            <p className="mt-1 text-xs text-slate-500">الأدوات الخام: {tools.join("، ")}</p>
          )}
        </div>
      )}
    </div>
  );
}
