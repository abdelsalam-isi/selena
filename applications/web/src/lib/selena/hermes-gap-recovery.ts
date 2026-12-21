// ═══════════════════════════════════════════════════════════════════
// POST-B5P3 — استرداد فجوة القدرات على مسار هيرمس الإنتاجي (الجسر).
//
// المبدأ (نفس محرك B5P3 المحلي — معاد استخدامه مش مضاعف):
//
//   الهدف ≠ المسار المباشر.
//   «الأداة الواضحة مش موجودة» عند وكيل هيرمس مش معناها «الهدف مستحيل».
//
// المسار الإنتاجي الحقيقي:
//   UI → chat route → hermes-agent (الجسر) → بوابة هيرمس /api/ws →
//   الوكيل. الجسر هو اللي بيشوف إشارة الفجوة (خطأ دور مصنّف، أو رد
//   نهائي بيعلن غياب قدرة) — فيبني خطة استرداد حقيقية (planGapRecovery
//   بتاعة B5P3: سجل القدرات + التأليف + بحث إنترنت حقيقي + الاقتناء +
//   البناء البرمجي) وبيقدم استكمال لنفس جلسة هيرمس بنفس الهوية —
//   الوكيل بيكمل بمسار بديل فعلًا والنتيجة بتتسلم للمستخدم.
//
// حدود صح (مش بتتفك):
//   • P2 (c): الشات بيتسمح له بإشارة الرد النهائي بس — والخطة في
//     الشات بحث سجل بس (allowExternal=false: بلا بحث إنترنت وبلا
//     تأليف/اكتساب/بناء برمجي)؛ الشغل خطة كاملة.
//   • التفويض (authorization) وإلغاء المستخدم (cancel): مفيش استرداد.
//   • مرة واحدة بالظبط لكل دور — ممنوع حلقات.
//   • ممنوع فشل مزيف: لو الاستكمال وقف برضه → الفشل الصادق الأصلي.
// ═══════════════════════════════════════════════════════════════════
import { classifyFailure, type FailureClass } from "./failure-taxonomy";
import type { GapRecoveryPlan } from "./gap-recovery";
import type { HermesToolEventRecord } from "./hermes-tool-labels";

/** إشارات الفجوة اللي بتستاهل استرداد على مسار هيرمس. */
export type HermesGapSignal = "turn-error" | "final-text";

/** فئات الإخفاق اللي معناها «القدرة المباشرة مش متاحة» (مش حدود تفويض):
 *  نطاق البند §3: قدرة/تبعية/أداة/MCP. المزوّد والكوتا لهم مسارهم
 *  (توجيه الموديلات) — مش فجوة قدرات. */
const GAP_CATEGORIES = new Set([
  "capability-gap",
  "dependency-failure",
  "tool-failure",
  "mcp-failure",
]);

/** إعلان غياب قدرة في الرد النهائي — متحفظ عمدًا (لازم ادعاء صريح إن
 *  الأداة/القدرة مش موجودة/مش متاحة عند الوكيل). POST-B5P4: تغطية
 *  اللهجة المصرية (البيرسونا الإنتاجية) بنمط بنيوي عام: «مش + كلمة
 *  possession (عندي/معايا/معدي) + كلمة أداة/قدرة» — بدل مطاردة كل
 *  صياغة على حدة. كل عائلة اتكشفت من E2E حي فعلي: «مشقدر أرسل» ·
 *  «مش عندي قدرة» · «ما فيش في أدواتي وظيفة» · «مش معدي أداة» ·
 *  «مش معايا أي أداة». */
const CAPABILITY_ABSENCE_RE =
  /(?:مفيش|ما\s+فيش)\s+(?:عندي\s+|لدي\s+|في\s+أدواتي\s+|في\s+جلستي\s+)?(?:أي\s+)?(?:أداة|أدوات|قدرة|قدرات|طريقة|ميزة|وظيفة|أداة\s+متاحة)|مش\s+(?:عندي|معايا|معدي|معدّا|معدا)\s+(?:أي\s+)?(?:أداة|أدوات|قدرة|قدرات|طريقة|ميزة|وظيفة)|لا\s+تتوفر\s+(?:لدي|لديّ|عندي)|لا\s+أملك\s+(?:أي\s+)?(?:أداة|أدوات|قدرة|طريقة|ميزة)|مش\s+متاح(?:ة)?\s+(?:عندي|لدي|في\s+جلستي)|لا\s+أستطيع\s+(?:إنشاء|توليد|تنفيذ|تسجيل|إرسال|تحويل|إنشاء\s+ملف)|لا\s+يمكنني\s+(?:إنشاء|توليد|تنفيذ|تسجيل|إرسال|تحويل|إنشاء\s+ملف)|(?:^|[\s،.!])(?:مش\s*قادر(?:ة)?|مشقدر(?:ة)?)[\s،.:!]|(?:^|[\s،.!])معرفش\s+[اأإ]|(?:^|[\s،.!])مش\s*عارف(?:ة)?\s+(?:إني\s+|اني\s+)?[اأإ]|can'?t\s+(?:create|generate|execute|record|send|convert|produce)|don'?t\s+have\s+(?:a|any|the)?\s*(?:tool|capability|feature|access\s+to\s+a?\s*(?:tool|tts|stt))|no\s+(?:tool|capability|feature|tts|stt)\s+(?:available|installed)|not\s+(?:available|installed)\s+(?:to\s+me|in\s+this\s+(?:session|environment)|on\s+this\s+platform)|unable\s+to\s+(?:create|generate|execute|record|send|convert|produce)/i;

/** حدود تفويض/نطاق صح — الاسترداد عمره ما بيتخطاها. */
const AUTHZ_BOUNDARY_RE =
  /خارج\s+نطاق|مش\s+مسموح|غير\s+مصرح|حساب\s+مملوك\s+لغيرك|forbidden|not\s+authorized|out\s+of\s+scope|authorization\s+(?:required|failed)|سياسة/i;

export interface HermesGapDecision {
  attempt: boolean;
  cls: FailureClass;
  reasonAr: string;
}

/** قرار الاسترداد على مسار هيرمس — نقطة القرار الوحيدة (قابلة
 *  للاختبار الحتمي بلا شبكة/DB). */
export function shouldAttemptHermesGapRecovery(args: {
  mode: "chat" | "fast" | "work";
  signal: HermesGapSignal;
  errorText?: string;
  finalText?: string;
  alreadyAttempted: boolean;
}): HermesGapDecision {
  const raw =
    args.signal === "turn-error"
      ? String(args.errorText ?? "")
      : String(args.finalText ?? "");
  const cls = classifyFailure(raw);

  if (args.alreadyAttempted) {
    return { attempt: false, cls, reasonAr: "استرداد فجوة القدرة اتنفذ مرة قبل كده في الدور ده" };
  }
  // P2 (c): وضع الشات بيتسمح له بس بإشارة الرد النهائي — وخطأ الدور
  // يفضل وضع شغل بس (سلوك الشات في الأخطاء ميتغيرش). ولما الدور شات،
  // الخطة بتبقى بحث سجل بس (allowExternal=false عند الاستدعاء) —
  // بلا بحث إنترنت وبلا تأليف/اكتساب.
  if (args.mode === "chat" && args.signal === "turn-error") {
    return { attempt: false, cls, reasonAr: "خطأ الدور في الشات بيتسلّم زي ما هو — الاسترداد لرد النهائي بس" };
  }
  if (args.mode !== "work" && args.mode !== "chat") {
    return { attempt: false, cls, reasonAr: "الاسترداد سلوك وضع الشغل بس — السريع بيفضل خفيف" };
  }
  if (cls.category === "cancel") {
    return { attempt: false, cls, reasonAr: "إلغاء المستخدم — مش إخفاق" };
  }
  if (cls.category === "authorization") {
    return { attempt: false, cls, reasonAr: "حدود تفويض مقصودة — مفيش مسار بديل بيتخطاها" };
  }
  if (AUTHZ_BOUNDARY_RE.test(raw)) {
    return {
      attempt: false,
      cls,
      reasonAr: "النص فيه حد تفويض/نطاق صريح — مش فجوة قدرة",
    };
  }
  if (args.signal === "turn-error") {
    const attempt = GAP_CATEGORIES.has(cls.category);
    return {
      attempt,
      cls,
      reasonAr: attempt
        ? `خطأ الدور مصنّف ${cls.category} (${cls.tag})`
        : `خطأ الدور مصنّف ${cls.category} (${cls.tag}) — مش فجوة قدرة`,
    };
  }
  // final-text: رد نهائي بيعلن غياب قدرة عند الوكيل
  const claim = CAPABILITY_ABSENCE_RE.test(raw);
  return {
    attempt: claim,
    cls,
    reasonAr: claim
      ? "الرد النهائي بيعلن غياب قدرة/أداة عند الوكيل"
      : "الرد النهائي مش معلن غياب قدرة صريح",
  };
}

/** كشف سريع للرد النهائي (بدون تصنيف كامل) — نقطة فحص الجسر في
 *  مسار النجاح. */
export function finalTextClaimsCapabilityGap(finalText: string): boolean {
  const raw = String(finalText ?? "");
  if (!raw.trim()) return false;
  if (AUTHZ_BOUNDARY_RE.test(raw)) return false;
  return CAPABILITY_ABSENCE_RE.test(raw);
}

/** استخراج القدرة الناقصة (عام — مش مثال مثبت): اسم الوحدة/الحزمة من
 *  نص الخطأ، أو آخر أداة فاشلة/معلّقة من رقايق الدور، أو وسم التصنيف. */
export function deriveMissingCapability(args: {
  errorText?: string;
  finalText?: string;
  toolEvents?: HermesToolEventRecord[];
}): string {
  const err = String(args.errorText ?? "");
  const fin = String(args.finalText ?? "");
  const events = args.toolEvents ?? [];

  // ١) من نص الخطأ: وحدة/حزمة/أداة مسماة
  const errHit =
    err.match(/(?:module|package|library)\s+(?:named\s+)?[`'"]?([\w@/.-]{2,60})/i) ||
    err.match(/([\w.-]{2,60})\s+is\s+not\s+installed/i) ||
    err.match(/أداة غير معروفة[:\s]+([\w_]{2,40})/i) ||
    err.match(/(?:tool|command)\s+[`'"]?([\w_:.-]{2,60})[`'"]?\s+(?:not\s+found|failed|is\s+missing)/i);
  if (errHit?.[1]) return errHit[1];

  // ٢) من رقايق الأدوات: آخر فاشلة → آخر معلّقة (بدأت واكتملتش)
  const failed = [...events].reverse().find((e) => e.status === "failed");
  if (failed?.tool) return failed.tool;
  const hung = [...events].reverse().find((e) => e.status === "running");
  if (hung?.tool) return hung.tool;

  // ٣) من الرد النهائي: اسم أداة مذكور مع غياب القدرة
  const finHit =
    fin.match(/(?:أداة|قدرة|أداة\s+الـ?)\s*[`'\"«]?([\w_.:-]{3,40})[`'\"»]?/i) ||
    fin.match(/(?:tool|capability)\s+[`'\"«]?([\w_.:-]{3,40})[`'\"»]?/i);
  if (finHit?.[1] && !/^(ال|هذا|هذه|مش|مش\s)/.test(finHit[1])) return finHit[1];

  // ٤) fallback: بلا قدرة مسماة — رجّعي فاضي عشان محرك الخطة
  // (planGapRecovery) يستخدم نص الهدف نفسه في الاستعلامات — أدق من وسم
  // عام زي "unknown" (اول E2E حي على البناء النهائي كشف الفجوة دي).
  return "";
}

/** توجيه الاستكمال المقدّم لنفس جلسة هيرمس — إطار قابل للتنفيذ فعلًا
 *  بأدوات الوكيل الحقيقية + نتائج الاكتشاف الحقيقية من الخطة.
 *  P2-F1: لما الخطة بحث سجل بس (وضع الشات — بلا compose/acquire/
 *  programmatic/external)، الاستكمال بيضيّق التعليمات لنفس النطاق:
 *  استخدمي بس القدرات المنصّبة المذكورة فوق. */
export function buildHermesRecoveryContinuation(args: {
  plan: GapRecoveryPlan;
  signal: HermesGapSignal;
  signalText: string;
}): string {
  const { plan, signal } = args;
  const signalAr = signal === "turn-error" ? "خطأ الدور على المسار المباشر" : "الرد النهائي أعلن غياب القدرة المباشرة";
  const parts: string[] = [
    "[استرداد فجوة القدرة — استكمال تلقائي من سيلينا]",
    `الهدف الأصلي للمستخدم: «${plan.goal}»`,
    `إشارة الفجوة: ${signalAr} — تصنيف الإخفاق: ${plan.failure.category} (${plan.failure.tag})`,
    "",
    "المسار المباشر وقف — بس «مفيش أداة واحدة» عمرها ما كانت «مستحيل». دي البدائل المكتشفة فعليًا:",
  ];

  const order: GapRecoveryPlan["routes"][number]["kind"][] = [
    "installed",
    "compose",
    "external",
    "acquire",
    "programmatic",
    "blocked",
  ];
  // P2-F1: a plan with no compose/acquire/programmatic/external route is
  // registry-only (chat mode) — the continuation must not invite the model
  // to compose, acquire, or build programmatically either. The route loop
  // above is data-driven (only routes present in the plan render), but the
  // fixed instructions below are not, so they narrow here too.
  const registryOnly = !plan.routes.some(
    (r) => r.kind === "compose" || r.kind === "acquire" || r.kind === "programmatic" || r.kind === "external",
  );
  for (const kind of order) {
    for (const r of plan.routes.filter((x) => x.kind === kind)) {
      let headAr: string;
      switch (kind) {
        case "installed":
          headAr = "قدرات منصّبة في منصة سيلينا مرتبطة بالهدف (بتتنادى من واجهة سيلينا — لو مفيدة للمستخدم اذكرها كخيار متاح له):";
          break;
        case "compose":
          headAr = "تأليف من أدواتك الفعلية:";
          break;
        case "external":
          headAr = "حلول تقنية خارجية (نتائج بحث إنترنت حقيقي — قيّم التوافق والترخيص):";
          break;
        case "acquire":
          headAr = "اقتناء task-local داخل بيئة تنفيذك لو مسموح (بلا أي تعديل على بنية إنتاجية):";
          break;
        case "programmatic":
          headAr = "بناء برمجي (execute_code + write_file — الملفات المتولدة بتتزامن تلقائيًا لمكتبة المستخدم):";
          break;
        default:
          headAr = "حدود:";
      }
      parts.push(`▸ ${headAr} ${r.descriptionAr}`);
      if (r.evidence) parts.push(r.evidence);
    }
  }
  if (plan.searchedExternal && plan.externalResults.length === 0) {
    parts.push("▸ (البحث الخارجي اتنفذ ومارجعش نتائج صالحة — الاكتفاء بالمنصّب والبرمجي)");
  }

  parts.push(
    "",
    "المطلوب في الاستكمال ده:",
    registryOnly
      ? "١) استخدمي بس القدرات المنصّبة المذكورة فوق (نتائج بحث السجل) — مفيش بدائل تانية في الاسترداد ده."
      : "١) راجعي أدواتك الفعلية في الجلسة دي (skills_list / الأدوات المتاحة / خوادم MCP المتصلة).",
    "٢) اختاري مسار بديل قابل للتنفيذ فعلًا من فوق — مش لازم يكون المسار الأصلي.",
    "٣) نفّذي المسار وسلّمي النتيجة النهائية الكاملة للمستخدم في ردك ده.",
    "٤) لو كل المسارات وقفت فعلًا بعد الفحص — اذكري السبب الحقيقي المحدد لكل مسار (مش اعتذار عام).",
    "٥) ردّي على المستخدم مباشرة بالعامية المصرية (بيرسونا سيلينا) — ممنوع نص تأملي داخلي (زي The user is asking…) أو إعادة سرد التعليمات دي في الرد.",
  );

  return parts.join("\n").slice(0, 6000);
}

/** دليل الترسيم في moaMeta — نفس بيانات الخطة (للتقارير والتكرار). */
export function hermesGapRecoveryEvidence(
  plan: GapRecoveryPlan,
  signal: HermesGapSignal,
): Record<string, unknown> {
  return {
    signal,
    category: plan.failure.category,
    tag: plan.failure.tag,
    missing: plan.missing,
    routes: plan.routes.map((r) => r.kind),
    externalResults: plan.externalResults.length,
    searchedExternal: plan.searchedExternal,
    createdAtIso: plan.createdAtIso,
  };
}
