import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { catalogLockState, catalogProbeAllowed, catalogRecordSuccess, catalogRecordFailure } from "@/lib/selena/catalog-lock";
import { searchCapabilities } from "@/lib/selena/capability-registry";

export const dynamic = "force-dynamic";

// ── PHASE2-CONTINUATION-HUB — وكيل كتالوج القدرات ───────────────
// GET /selena/api/catalog?kind=all|overview|plugins|mcp|skills|capabilities&q&limit&offset&category&status
// مصدر البيانات: خدمة الكتالوج على المضيف نفسه (loopback 8942 — لا
// تُكشف للمتصفح أبدًا؛ المسار هنا هو البوابة الوحيدة). الخدمة لا تدعم
// ترقيمًا حقيقيًا (limit/offset تُتجاهل) ولا بحثًا إلا على /skills?q=،
// لذلك التصفية والترقيم والبحث تُنفذ هنا على الخادم.
// فلترة الأدوار (fail-closed، كما في Phase 2): المستخدم العادي يرى
// المفعّل فقط (إضافات وMCP)، بلا سيرفرات معطلة وبلا سيرفرات ملوثة
// الفحص (a2awire) وبلا سيرفر العرض (mcp-everything)؛ الأدمن يرى كل
// شيء. القدرات من سجل سيلينا المحلي (35) لا من خدمة الكتالوج. أي فشل
// في خدمة الكتالوج → 502 برسالة عربية، أبدًا بيانات وهمية.
// ── P0-GATE-HUB: لا يعتمد أي مسار هنا على /summary بعد الآن ─────
// /summary هو المسار الوحيد الذي يشغّل تصدير الريجستري الداخلي
// (subprocess بمهلة 120 ثانية داخل خدمة الكتالوج، يتجدد كل 30 دقيقة)
// وقد ثبت أنه يعلق 14.8 ثانية في نافذة التجديد — أطول من مهلة 10 ثوانٍ
// هنا — فيفشل تبويبا «الكل» والمهارات بـ 502 رغم أن كل الأرقام
// المطلوبة متاحة من /plugins و/mcp و/skills?q= (وهي نفس المصادر،
// وليست لقطة مخزنة). أي فشل في هذه المسارات السريعة ما زال 502 صادقًا.
// ── ما الجديد في هذه الجولة (Hub expansion) ─────────────────────
// • التصنيفات الـ15: خدمة الكتالوج لا تحفظ تصنيفًا لكل إضافة، لذلك
//   التصنيف مشتق هنا على الخادم بقواعد كلمات مفتاحية صريحة من الاسم
//   والوصف والأدوات المعلنة (deriveCategory) — تجميع عرضي موثّق، لا
//   حقل سجل. غير المطابق يذهب إلى Other («أخرى») ولا يُخفى.
// • حالات التوفر الخمس: مشتقة من حقول حقيقية فقط (مفعّلة؟ أدوات
//   معلنة؟ إضافة حسابات؟ بنية داخلية؟) — derivePluginStatus. لا توجد
//   إشارة اتصال حية في الكتالوج، لذلك «متصل» هنا تعني: موصول بمحرك
//   الشغل (E) أو يعمل في الخلفية كمزوّد/منصة (0 أدوات مفعّلة)، وليست
//   ادعاء فحص اتصال لحظي.
// • تشكيل آمن للدور: المستخدم العادي لا يرى بيانات داخلية خام أبدًا
//   (لا dir ولا version ولا source ولا أسماء أدوات داخلية ولا أسماء
//   RPC)؛ الأدمن/المطوّر يرى الحقول الخام في سطحه فقط. الإجراءات
//   المعروضة للمستخدم إما تسميات عربية مفهومة لأدوات معروفة (يُبنى
//   عليها موجّه «جرّبها في الشات») أو عدد فقط.
// • تبويب «الكل»: شرائح مختصرة (8 لكل نوع) + أرقام النظرة العامة،
//   بنفس فلترة الأدوار والبحث.
const CATALOG_BASE = () => process.env.SELENA_CATALOG_BASE || "http://127.0.0.1:8942";
const A2AWIRE = new Set([
  "bio-preprints", "cisa-kev", "ghsa", "hf-datasets", "hf-models",
  "npm-releases", "producthunt", "pypi-releases", "science-news",
]);

// ── الإضافات التي تحتاج ربط حساب (لا تدفق OAuth/ربط في Selena) ──
const ACCOUNT_PLUGINS = new Set(["google_meet", "spotify", "homeassistant"]);
// ── إضافة محظورة كصفحة/إجراء (لا مسار التقاط ناتج) ───────────────
const BLOCKED_PLUGINS = new Set(["hermes-video-editor"]);
// ── إضافات للمشغلين/بنية داخلية بأدوات معلنة (لا تُستخدم من الشات) ─
const ADMIN_INTERNAL_PLUGINS = new Set([
  "hermes-herald", "a2a-platform", "hermes-iroh-interconnect",
  "local_knowledge", "selena-capabilities",
]);
// ── تعمل داخل دور شغل فقط (E) — موصولة بمحرك الشغل ───────────────
const WORK_MODE_PLUGINS = new Set(["agency-agents-router", "agent-batch", "chrome-profiles"]);

export type PluginStatus =
  | "available" | "connected" | "needs-connection" | "needs-configuration" | "unavailable";

const PLUGIN_STATUS_AR: Record<PluginStatus, string> = {
  available: "متاح",
  connected: "متصل",
  "needs-connection": "يحتاج ربط حساب",
  "needs-configuration": "يحتاج إعداد",
  unavailable: "غير متاح",
};

// التصنيفات الـ15 الحقيقية (تجميع Phase 2) + تسميات عربية.
const HUB_CATEGORIES = [
  { key: "smart-home", ar: "المنزل الذكي" },
  { key: "communication", ar: "التواصل" },
  { key: "files", ar: "الملفات" },
  { key: "calendar", ar: "التقويم" },
  { key: "research", ar: "البحث" },
  { key: "finance", ar: "المالية" },
  { key: "media", ar: "الوسائط" },
  { key: "development", ar: "التطوير" },
  { key: "automation", ar: "الأتمتة" },
  { key: "education", ar: "التعليم" },
  { key: "business", ar: "الأعمال" },
  { key: "data", ar: "البيانات" },
  { key: "ai", ar: "الذكاء الاصطناعي" },
  { key: "productivity", ar: "الإنتاجية" },
  { key: "other", ar: "أخرى" },
] as const;

const CATEGORY_AR: Record<string, string> = Object.fromEntries(
  HUB_CATEGORIES.map((c) => [c.key, c.ar]),
);

// قواعد كلمات مفتاحية مرتبة — أول مطابقة تفوز. المصدر: الاسم +
// الوصف + أسماء الأدوات المعلنة فقط.
function deriveCategory(name: string, description: string | null, tools: string[]): string {
  const hay = `${name} ${description ?? ""} ${tools.join(" ")}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => hay.includes(w));
  if (has("homeassistant", "ha_", "smart home", "iot")) return "smart-home";
  if (has("meet", "mail", "telegram", "whatsapp", "discord", "slack", "dispatch", "message", "chat")) return "communication";
  if (has("pdf", "doc_convert", "markdown", "document", "file2", "markitdown")) return "files";
  if (has("holiday", "workday", "calendar", "schedule")) return "calendar";
  if (has("openalex", "arxiv", "pubmed", "lib_docs", "research", "scholar", "paper")) return "research";
  if (has("finance", "stock", "coin", "trading", "market")) return "finance";
  if (has("video", "image", "audio", "voice", "media", "music", "spotify", "editor")) return "media";
  if (has("chrome", "devtools", "code", "git", "repo", "npm", "package", "developer")) return "development";
  if (has("batch", "orchestrat", "workflow", "router", "delegat", "automat")) return "automation";
  if (has("learn", "course", "tutorial", "education", "lecture")) return "education";
  if (has("farm", "marketplace", "shop", "business", "sales")) return "business";
  if (has("weather", "wx_", "knowledge", "dataset", "data")) return "data";
  if (has("a2a", "agent", "bot", "selena", "llm", "prompt")) return "ai";
  if (has("task", "todo", "note", "kanban", "reminder", "productiv")) return "productivity";
  return "other";
}

function derivePluginStatus(
  name: string, enabled: boolean, tools: string[],
): { status: PluginStatus; reason: string } {
  if (!enabled) return { status: "needs-configuration", reason: "مثبّتة لكن غير مفعّلة — التفعيل قرار أدمن." };
  if (ACCOUNT_PLUGINS.has(name)) return { status: "needs-connection", reason: "يتطلب ربط الحساب — ولا يوجد تدفق ربط في Selena حاليًا." };
  if (BLOCKED_PLUGINS.has(name)) return { status: "unavailable", reason: "غير متاح حاليًا — لا يوجد مسار التقاط لناتجها في Selena." };
  if (ADMIN_INTERNAL_PLUGINS.has(name)) return { status: "unavailable", reason: "بنية داخلية أو للمشغلين فقط — لا تُستخدم مباشرة من الشات." };
  if (tools.length > 0) {
    if (WORK_MODE_PLUGINS.has(name)) return { status: "connected", reason: "متصل بمحرك الشغل — يُستخدم داخل دور شغل فقط." };
    return { status: "available", reason: "متاح الآن من الشات." };
  }
  return { status: "connected", reason: "مفعّلة وتعمل في الخلفية (مزود/منصة/مصادقة) — لا إجراء مباشر من الشات." };
}

function howToFor(status: PluginStatus, name: string): string {
  switch (status) {
    case "available": return "اكتب طلبك في الشات — أو اضغط «جرّبها في الشات» لمثال جاهز.";
    case "connected":
      if (WORK_MODE_PLUGINS.has(name)) return "افتح شات شغل واطلب المهمة — هذه الإضافة تعمل داخل دور الشغل فقط.";
      return "تعمل في الخلفية تلقائيًا — لا تحتاج إجراءً منك.";
    case "needs-connection": return "يتطلب ربط الحساب أولًا — لا يوجد زر ربط وهمي: الحالة الحقيقية معروضة كما هي.";
    case "needs-configuration": return "تحتاج تفعيلًا/إعدادًا من الأدمن قبل أن تصبح متاحة.";
    case "unavailable": return "غير متاحة للاستخدام المباشر من الشات.";
  }
}

const err = (status: number, message: string) =>
  NextResponse.json({ error: { code: status, message } }, { status });

async function fetchCatalog(path: string): Promise<Record<string, unknown> | null> {
  // PLANS (القرار 8 — قفل التجديد): أثناء القفل لا طلبات جديدة إلا
  // مسبارًا واحدًا كل 30 ثانية؛ الفشل المتكرر يقفل 5 دقائق.
  if (!catalogProbeAllowed()) return null;
  // PHASE2-HUB: محاولة واحدة إضافية بعد 500ms — خدمة الكتالوج تعيد
  // التوليد دوريًا وقد تتعثر لحظيًا (502 عابر شوهد مرة واحدة في retest3).
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`${CATALOG_BASE()}${path}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) {
        if (attempt === 0) { await new Promise((res) => setTimeout(res, 500)); continue; }
        catalogRecordFailure();
        return null;
      }
      const data = (await r.json().catch(() => null)) as Record<string, unknown> | null;
      if (data) catalogRecordSuccess();
      else catalogRecordFailure();
      return data;
    } catch {
      if (attempt === 0) { await new Promise((res) => setTimeout(res, 500)); continue; }
      catalogRecordFailure();
      return null;
    }
  }
  return null;
}

function pageOf<T>(items: T[], limit: number, offset: number): { total: number; items: T[] } {
  return { total: items.length, items: items.slice(offset, offset + limit) };
}

type RawPlugin = Record<string, unknown>;

// تسميات عربية مفهومة لأدوات معروفة — نسخة الخادم من خريطة
// plugin-detail.tsx (تُرسل للمستخدم العادي بدل الأسماء الخام؛ أي أداة
// غير مدرجة لا تُرسل تسمية لها أصلًا). القيمتان يجب أن تظلا متطابقتين.
const ACTION_AR: Record<string, string> = {
  wx_conditions: "حالة الطقس الحالية", wx_forecast: "توقعات الطقس",
  wx_alerts: "تنبيهات الطقس", wx_metar: "بيانات محطات الطقس", wx_brief: "ملخص طقس موجز",
  holidays_list: "قائمة العطل الرسمية", workday_check: "فحص يوم عمل",
  workdays_count: "عدّ أيام العمل", workdays_add: "إضافة أيام عمل لموعد",
  openalex_search: "بحث في الأوراق العلمية", openalex_resolve: "فتح ورقة علمية محددة",
  openalex_get: "تفاصيل ورقة علمية", openalex_count: "عدّ نتائج البحث العلمي",
  openalex_related: "أوراق مشابهة",
  lib_docs_resolve: "الوصول لتوثيق مكتبة", lib_docs_get: "قراءة صفحة توثيق",
  lib_docs_recent: "أحدث صفحات التوثيق",
  image_info: "معلومات الصورة", image_resize: "تغيير حجم الصورة",
  image_crop: "قصّ الصورة", image_rotate: "تدوير الصورة", image_convert: "تحويل صيغة الصورة",
  doc_convert: "تحويل مستند لماركداون", pdf_replace_text: "استبدال نص داخل PDF",
  farm_search: "بحث في سوق البوتات", farm_get_pack: "تفاصيل حزمة بوت",
  farm_get_stall: "تفاصيل متجر بوت", farm_plant: "تثبيت بوت من السوق",
  farm_reinstall: "إعادة تثبيت بوت",
  create_agent: "إنشاء بوت جديد", create_team: "إنشاء فريق بوتات",
  teach_agent: "تعليم بوت مهارة", update_agent: "تحديث بوت", copy_agent: "نسخ بوت",
  agency_agents_search: "بحث في وكلاء Agency", agency_agents_inspect: "فحص وكيل",
  agency_agents_load: "تحميل وكيل لدور الشغل", agency_agents_delegate: "تفويض مهمة لوكيل",
  agent_batch_plan: "تخطيط مهام متوازية", agent_batch_phase: "تنفيذ مرحلة مهام",
  browser_profile: "استخدام ملف متصفح لدور شغل",
  meet_join: "الانضمام لاجتماع", meet_leave: "مغادرة الاجتماع",
  meet_status: "حالة الاجتماع", meet_transcript: "نص الاجتماع المباشر", meet_say: "التحدث في الاجتماع",
  spotify_playback: "التشغيل", spotify_devices: "الأجهزة المتاحة",
  spotify_queue: "قائمة الانتظار", spotify_search: "بحث موسيقى", spotify_playlists: "قوائم التشغيل",
  ha_list_entities: "قائمة أجهزة المنزل", ha_get_state: "حالة جهاز",
  ha_list_services: "خدمات المنزل المتاحة", ha_call_service: "تشغيل خدمة منزلية",
};

function mapPlugins(d: Record<string, unknown>, isAdmin: boolean) {
  return (d.plugins as RawPlugin[]).map((p) => {
    const name = String(p.name ?? "");
    const description =
      typeof p.description === "string" && p.description !== ">" && p.description !== ">-" ? p.description : null;
    const tools = Array.isArray(p.provides_tools) ? (p.provides_tools as string[]) : [];
    const enabled = Boolean(p.enabled);
    const category = deriveCategory(name, description, tools);
    const { status, reason } = derivePluginStatus(name, enabled, tools);
    const actions: string[] = [];
    for (const t of tools) {
      const ar = ACTION_AR[t];
      if (ar && !actions.includes(ar)) actions.push(ar);
    }
    const base = {
      name, description, enabled,
      category, categoryAr: CATEGORY_AR[category] ?? "أخرى",
      status, statusAr: PLUGIN_STATUS_AR[status], statusReason: reason,
      howTo: howToFor(status, name),
      n_tools: tools.length, actions,
    };
    // المستخدم العادي: بلا حقول خام وبلا أسماء أدوات داخلية. الأدمن:
    // الحقول الخام كاملة في سطحه فقط.
    if (isAdmin) {
      return { ...base, dir: String(p.dir ?? ""), version: String(p.version ?? ""), source: String(p.source ?? ""), tools };
    }
    return base;
  });
}

function mapMcp(d: Record<string, unknown>, isAdmin: boolean) {
  const items = (d.servers as RawPlugin[]).map((s) => {
    const name = String(s.name ?? "");
    const tools = Array.isArray(s.tools)
      ? (s.tools as RawPlugin[]).map((t) => String(t.name ?? ""))
      : [];
    const enabled = Boolean(s.enabled);
    const probeOk = Boolean(s.probe_ok);
    const base = {
      name, enabled, probe_ok: probeOk,
      n_tools: typeof s.n_tools === "number" ? s.n_tools : tools.length,
      connectionState: !enabled ? "غير مفعّل" : probeOk ? "متصل" : "يحتاج إعداد",
    };
    if (isAdmin) return { ...base, transport: String(s.transport ?? ""), tools };
    return base;
  });
  return items;
}

// ── SKILLS-LAYER — نتائج الاختبار الحي لعينة طبقية (2026-11-02) ──
// عينة مسجلة مسبقًا: 46 مهارة (اختيار متساوي التباعد داخل كل طبقة،
// بلا تعديل بعد النتائج؛ المنهج الكامل في skills-data-report.md).
// المفتاح هو dir (SKILL.md path) — الاسم وحده لا يكفي (189 اسمًا
// يتكرر عبر مسارات مختلفة). الحالات:
// load: ظهرت في فهرس الوكيل وskill_view أعاد المحتوى؛ التشغيل
//   الكامل (اتباع النموذج للمهارة + أثر حقيقي) غير مثبت.
// needs-credential: حُمّلت لكن تنفيذها يحتاج متغيرات (أسماء فقط،
//   أبدًا قيم).
// decorative: مقيدة بمنصة (apple-notes: macOS) — ليست عيبًا.
// أي مهارة غير مدرجة هنا = مُدرجة فقط، لم تُختبر فرديًا — أبدًا
// «تعمل». لا تُستخدم هذه الخريطة لتضخيم أي رقم إجمالي.
type SkillTested = { verdict: "load" | "needs-credential" | "decorative"; creds: string[] };
const SKILL_TESTED: Record<string, SkillTested> = {
  "00-andruia-consultant/SKILL.md": { verdict: "load", creds: [] },
  "2d-games/SKILL.md": { verdict: "load", creds: [] },
  "360-feedback-template/SKILL.md": { verdict: "load", creds: [] },
  "3dsmax-rendering/SKILL.md": { verdict: "load", creds: [] },
  "3dsmax-scripting/SKILL.md": { verdict: "load", creds: [] },
  "3proxy/SKILL.md": { verdict: "load", creds: [] },
  "401k-plan-decoder/SKILL.md": { verdict: "load", creds: [] },
  "a2a-protocol/SKILL.md": { verdict: "load", creds: [] },
  "ab-testing/SKILL.md": { verdict: "load", creds: [] },
  "ably/SKILL.md": { verdict: "needs-credential", creds: ["ABLY_API_KEY"] },
  "accessibility-auditor-npx4/SKILL.md": { verdict: "load", creds: [] },
  "accessibility-skill-npx2/SKILL.md": { verdict: "needs-credential", creds: ["LT_ACCESS_KEY"] },
  "adversarial-reviewer/SKILL.md": { verdict: "load", creds: [] },
  "agent-context-isolation/SKILL.md": { verdict: "load", creds: [] },
  "agile-product-owner/SKILL.md": { verdict: "load", creds: [] },
  "ambiguity-stress-test/SKILL.md": { verdict: "load", creds: [] },
  "apple/apple-notes/SKILL.md": { verdict: "decorative", creds: [] },
  "ar-resume/SKILL.md": { verdict: "load", creds: [] },
  "arize-annotation/SKILL.md": { verdict: "needs-credential", creds: ["ARIZE_API_KEY"] },
  "autonomous-ai-agents/computer-use/SKILL.md": { verdict: "load", creds: [] },
  "creative/humanizer/SKILL.md": { verdict: "load", creds: [] },
  "dispatch/SKILL.md": { verdict: "load", creds: [] },
  "email/himalaya/SKILL.md": { verdict: "load", creds: [] },
  "eval/SKILL.md": { verdict: "load", creds: [] },
  "exit-waterfall/SKILL.md": { verdict: "load", creds: [] },
  "exploratory-data-analysis/SKILL.md": { verdict: "load", creds: [] },
  "from-the-other-side-wiggins/SKILL.md": { verdict: "load", creds: [] },
  "onboarding/SKILL.md": { verdict: "load", creds: [] },
  "outlook-emails-lawvable/SKILL.md": { verdict: "load", creds: [] },
  "pdf-processing/SKILL.md": { verdict: "load", creds: [] },
  "php-mcp-server-generator/SKILL.md": { verdict: "load", creds: [] },
  "price-match-request/SKILL.md": { verdict: "load", creds: [] },
  "productivity/google-workspace/SKILL.md": { verdict: "load", creds: [] },
  "productivity/weekly-review-planning/SKILL.md": { verdict: "load", creds: [] },
  "software-development/dogfood/SKILL.md": { verdict: "load", creds: [] },
  "unreal-packaging/SKILL.md": { verdict: "load", creds: [] },
  "vpe-review/SKILL.md": { verdict: "load", creds: [] },
  "web/blocked-page-recovery/SKILL.md": { verdict: "needs-credential", creds: ["JINA_API_KEY"] },
  "web3-testing/SKILL.md": { verdict: "needs-credential", creds: ["COINMARKETCAP_API_KEY", "ETHERSCAN_API_KEY", "PRIVATE_KEY"] },
  "wizard/SKILL.md": { verdict: "load", creds: [] },
  "writing-beats/SKILL.md": { verdict: "load", creds: [] },
  "xvary-stock-research-npx/SKILL.md": { verdict: "load", creds: [] },
  "yeet/SKILL.md": { verdict: "load", creds: [] },
  "youtube-downloader/SKILL.md": { verdict: "load", creds: [] },
  "youtube-script-writer/SKILL.md": { verdict: "load", creds: [] },
  "zustand-store-ts/SKILL.md": { verdict: "load", creds: [] },
};

function skillStatusFor(dir: string): { status: string; statusAr: string; tested: boolean; credential_vars: string[] } {
  const t = SKILL_TESTED[dir];
  if (!t) return { status: "untested", statusAr: "مُدرجة — لم تُختبر فرديًا", tested: false, credential_vars: [] };
  if (t.verdict === "needs-credential") return { status: "needs-credential", statusAr: `تحتاج مفتاحًا: ${t.creds.join("، ")}`, tested: true, credential_vars: t.creds };
  if (t.verdict === "decorative") return { status: "decorative", statusAr: "مقيدة بمنصة macOS — لا تعمل على هذا المضيف", tested: true, credential_vars: [] };
  return { status: "load", statusAr: "تُحمَّل في السياق — التشغيل الكامل غير مثبت", tested: true, credential_vars: [] };
}

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) return err(401, "سجّل الدخول الأول");
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  // PLANS (القرار 8): أثناء قفل التجديد، الرد فوري 502 + لافتة بلا
  // ضرب الخدمة المتعثرة — أبدًا بيانات قديمة.
  if (catalogLockState().degraded && !catalogProbeAllowed()) {
    return NextResponse.json(
      { error: { code: 502, message: "خدمة الكتالوج تعيد التوليد الآن — جرّب بعد قليل" }, catalogDegraded: true },
      { status: 502 }
    );
  }
  const sp = req.nextUrl.searchParams;
  const kind = sp.get("kind") || "all";
  const q = (sp.get("q") || "").trim().toLowerCase().slice(0, 120);
  const limit = Math.min(100, Math.max(1, Number.parseInt(sp.get("limit") || "24", 10) || 24));
  const offset = Math.max(0, Number.parseInt(sp.get("offset") || "0", 10) || 0);
  const category = (sp.get("category") || "").trim().toLowerCase();
  const status = (sp.get("status") || "").trim().toLowerCase();
  const validCategory = HUB_CATEGORIES.some((c) => c.key === category) ? category : "";
  const validStatus = (["available", "connected", "needs-connection", "needs-configuration", "unavailable"] as string[]).includes(status) ? status : "";
  const match = (s: string) => !q || s.toLowerCase().includes(q);

  if (kind === "capabilities") {
    const all = searchCapabilities("", undefined).capabilities.map((c) => ({
      id: c.id, nameAr: c.nameAr, descriptionAr: c.descriptionAr,
      status: c.status, category: c.category,
    }));
    const filtered = all.filter((c) => match(`${c.id} ${c.nameAr} ${c.descriptionAr}`));
    const pg = pageOf(filtered, limit, offset);
    return NextResponse.json({ kind, ...pg, limit, offset, isAdmin }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "overview") {
    // P0-GATE-HUB: مشتق من المسارات السريعة فقط (انظر الترويسة)؛
    // هذا المسار قديم ولا تستخدمه الواجهة حاليًا. حقل internal لا
    // يُقدم هنا بعد الآن لأن مصدره الوحيد هو /summary و/internal —
    // و/internal يشغّل نفس التصدير المعلّق — فإعادته null صادق
    // (غير متاح من هذا المسار) وليست صفرًا.
    const [p, m, sk] = await Promise.all([
      fetchCatalog("/plugins"), fetchCatalog("/mcp"), fetchCatalog("/skills?q="),
    ]);
    if (!p || !m || !sk) return err(502, "خدمة الكتالوج غير متاحة دلوقتي — جرّب تاني");
    const plugins = Array.isArray(p.plugins) ? p.plugins : [];
    const servers = Array.isArray(m.servers) ? m.servers : [];
    return NextResponse.json({
      kind,
      generated_at: p.generated_at ?? null,
      plugins: {
        installed: p.installed ?? plugins.length,
        enabled: p.enabled ?? plugins.filter((x: RawPlugin) => x.enabled).length,
        with_tools: plugins.filter((x: RawPlugin) => x.enabled && Array.isArray(x.provides_tools) && x.provides_tools.length > 0).length,
      },
      mcp: {
        configured: m.configured ?? servers.length,
        enabled: m.enabled ?? servers.filter((x: RawPlugin) => x.enabled).length,
        verified_tools: m.verified_tools ?? null,
      },
      skills: {
        total: sk.total ?? null,
        user: sk.user ?? null,
        builtin: sk.builtin ?? null,
        with_desc: sk.with_desc ?? null,
      },
      internal: null,
      capabilities_total: searchCapabilities("", undefined).total,
      isAdmin,
    }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "all") {
    // P0-GATE-HUB: بلا /summary — الأرقام كلها من المسارات السريعة
    // (انظر الترويسة). تجميع المهارات من /skills?q= بلا q: نفس كائن
    // التجميع الذي كان يحمله /summary، وصفوف المهارات الـ 7,674
    // تُهمل هنا (لا تُرسل للمتصفح أبدًا).
    const [p, m, sk] = await Promise.all([
      fetchCatalog("/plugins"), fetchCatalog("/mcp"), fetchCatalog("/skills?q="),
    ]);
    if (!p || !m || !sk) return err(502, "خدمة الكتالوج غير متاحة دلوقتي — جرّب تاني");
    let plugins = mapPlugins(p, isAdmin);
    if (!isAdmin) plugins = plugins.filter((x) => x.enabled);
    const pluginsMatched = plugins.filter((x) => match(`${x.name} ${x.description ?? ""}`));
    let servers = mapMcp(m, isAdmin);
    if (!isAdmin) servers = servers.filter((x) => x.enabled && !A2AWIRE.has(x.name) && x.name !== "mcp-everything");
    const serversMatched = servers.filter((x) => match(x.name));
    const caps = searchCapabilities("", undefined).capabilities
      .filter((c) => match(`${c.id} ${c.nameAr} ${c.descriptionAr}`))
      .map((c) => ({ id: c.id, nameAr: c.nameAr, descriptionAr: c.descriptionAr, status: c.status, category: c.category }));
    return NextResponse.json({
      kind, isAdmin, generated_at: p.generated_at ?? null,
      counts: {
        plugins: { installed: p.installed ?? (p.plugins as unknown[]).length, enabled: p.enabled ?? null },
        mcp: { configured: m.configured ?? (m.servers as unknown[]).length, enabled: m.enabled ?? null },
        skills: {
          total: sk.total ?? null,
          user: sk.user ?? null,
          builtin: sk.builtin ?? null,
          with_desc: sk.with_desc ?? null,
        },
        capabilities_total: searchCapabilities("", undefined).total,
      },
      plugins: { total: pluginsMatched.length, items: pluginsMatched.slice(0, 8) },
      mcp: { total: serversMatched.length, items: serversMatched.slice(0, 8) },
      capabilities: { total: caps.length, items: caps.slice(0, 8) },
    }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "plugins") {
    const d = await fetchCatalog("/plugins");
    if (!d || !Array.isArray(d.plugins)) return err(502, "خدمة الكتالوج غير متاحة دلوقتي — جرّب تاني");
    let items = mapPlugins(d, isAdmin);
    if (!isAdmin) items = items.filter((p) => p.enabled);
    items = items.filter((p) => match(`${p.name} ${p.description ?? ""} ${p.categoryAr}`));
    if (validCategory) items = items.filter((p) => p.category === validCategory);
    if (validStatus) items = items.filter((p) => p.status === validStatus);
    const pg = pageOf(items, limit, offset);
    return NextResponse.json({ kind, ...pg, limit, offset, generated_at: d.generated_at ?? null, isAdmin, categories: HUB_CATEGORIES }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "mcp") {
    const d = await fetchCatalog("/mcp");
    if (!d || !Array.isArray(d.servers)) return err(502, "خدمة الكتالوج غير متاحة دلوقتي — جرّب تاني");
    let items = mapMcp(d, isAdmin);
    if (!isAdmin) {
      items = items.filter((s) => s.enabled && !A2AWIRE.has(s.name) && s.name !== "mcp-everything");
    }
    items = items.filter((s) => match(s.name));
    const pg = pageOf(items, limit, offset);
    return NextResponse.json({ kind, ...pg, limit, offset, generated_at: d.generated_at ?? null, isAdmin }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "skills") {
    // SKILLS-LAYER (2026-11-02): التصفية والترقيم هنا على الخادم على
    // الصفوف الكاملة من /skills?q= بلا q (الخدمة لا تدعم ترقيمًا
    // حقيقيًا، ونتائج بحثها /skills?q= لا تحمل dir ولا size — فكان
    // الاعتماد عليها يُضيّع هوية الصف، وهو عيب حقيقي أُصلح هنا).
    // بلا مرشحات: تجميع فقط + أكبر 10 تصنيفات (لا 7,674 صفًا
    // كاملة). بمرشح (q و/أو category): صفوف مصفّاة + ترقيم، كل صف
    // بهوية dir (SKILL.md path — هو المفتاح، لا الاسم) + size +
    // حالة اختبار حقيقية للعينة المختبرة (SKILL_TESTED). مرشح
    // category مطابق تام غير حساس لحالة الأحرف على حقل category
    // الحرفي من الخدمة (تصنيف-مجموعة، وليس من تصنيفات Hub الـ15 —
    // لذلك لا يُقيَّد بـ validCategory).
    // P0-GATE-HUB: التجميع من /skills?q= بلا q مباشرة بدل /summary
    // (نفس الأرقام، نفس المصدر).
    const d = await fetchCatalog("/skills?q=");
    if (!d || !Array.isArray(d.skills)) return err(502, "خدمة الكتالوج غير متاحة دلوقتي — جرّب تاني");
    const rows = d.skills as RawPlugin[];
    if (!q && !category) {
      const counts = new Map<string, number>();
      for (const s of rows) counts.set(String(s.category ?? ""), (counts.get(String(s.category ?? "")) ?? 0) + 1);
      const top_categories = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([cat, count]) => ({ category: cat, count }));
      return NextResponse.json({ kind, aggregate: { total: d.total ?? null, user: d.user ?? null, builtin: d.builtin ?? null, with_desc: d.with_desc ?? null }, top_categories, note: "ابحث باسم مهارة أو اختر تصنيفًا لعرض النتائج.", isAdmin }, { headers: { "Cache-Control": "no-store" } });
    }
    const filtered = rows.filter((s) => {
      if (category && String(s.category ?? "").toLowerCase() !== category) return false;
      const descRaw = typeof s.desc === "string" ? s.desc : "";
      return match(`${String(s.name ?? "")} ${descRaw} ${String(s.category ?? "")}`);
    });
    const items = filtered.map((s: RawPlugin) => {
      const dir = String(s.dir ?? "");
      // تطبيع علامات الطيّ الفارغة (نفس قاعدة mapPlugins): ">" و">-"
      // ليست وصفًا — null صادق بدل نص زائف.
      const descRaw = typeof s.desc === "string" ? s.desc : null;
      const desc = descRaw === ">" || descRaw === ">-" ? null : descRaw;
      const st = skillStatusFor(dir);
      return {
        id: dir, name: String(s.name ?? ""), dir, category: String(s.category ?? ""),
        origin: String(s.origin ?? ""), desc,
        size: typeof s.size === "number" ? s.size : null,
        status: st.status, statusAr: st.statusAr, tested: st.tested, credential_vars: st.credential_vars,
      };
    });
    const pg = pageOf(items, limit, offset);
    return NextResponse.json({ kind, ...pg, limit, offset, total_matches: items.length, generated_at: d.generated_at ?? null, isAdmin }, { headers: { "Cache-Control": "no-store" } });
  }

  return err(400, "نوع كتالوج غير معروف");
}
