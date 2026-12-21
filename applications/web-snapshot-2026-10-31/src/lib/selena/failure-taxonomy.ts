// ═══════════════════════════════════════════════════════════════════
// تصنيف الإخفاقات العام (Generic Failure Taxonomy) — أمر البناء:
// «فشل مسار واحد ≠ استحالة الهدف» — كل إخفاق بيتصنّف لمسار بديل
// بدل الاعتذار العمومي. الطبقات دي بتغذي:
//   • سلسلة الصمود في llm.ts (اختيار المسار البديل)
//   • استرداد فجوة القدرات (gap-recovery.ts)
//   • رسائل المستخدم الصادقة (friendlyTurnError)
//   • تقارير التشغيل (تصنيف القيود البيئية بصدق)
// ═══════════════════════════════════════════════════════════════════

export type FailureCategory =
  | "capability-gap" // القدرة المباشرة ناقصة → دوري على البدائل
  | "provider-failure" // مزوّد النموذج نفسه واقع
  | "model-failure" // موديل بعينه فشل (موديلات تانية عند المزوّد شغالة)
  | "routing-failure" // التوجيه اختار هدف غلط/مش متاح
  | "quota" // نفاد الحصة/الكوتا (429 / RESOURCE_EXHAUSTED / credits)
  | "authentication" // مفتاح/حساب مزوّد مرفوض (401 User not found…)
  | "authorization" // المستخدم مش مسموح له (403 — حدود صحيحة لازم تفضل)
  | "browser-failure" // المتصفح نفسه (agent-browser وقع/timeout)
  | "website-failure" // الموقع المستهدف رفض/وقع
  | "page-changed" // تخطيط الصفحة اتغير (refs باظت)
  | "tool-failure" // أداة محلية فشلت تنفيذيًا
  | "mcp-failure" // خادم MCP / أداة MCP
  | "api-failure" // نداء API خارجي فشل
  | "rpc-failure" // بوابة RPC/هيرمس
  | "websocket-failure" // قناة البث الحية
  | "db-failure" // قاعدة البيانات
  | "runtime-failure" // runtime (OOM/segfault/kill)
  | "dependency-failure" // مكتبة/حزمة ناقصة
  | "deployment-failure" // النشر/البناء
  | "verification-failure" // التحقق من الناتج كشف مشكلة
  | "network-failure" // شبكة عامة (ECONN/DNS)
  | "context-overflow" // نافذة السياق (مسار الإنقاذ موجود)
  | "cancel" // إلغاء المستخدم — مش إخفاق
  | "unknown";

export interface FailureClass {
  category: FailureCategory;
  /** مسار بديل جاهز داخل المنصة لو موجود */
  recoveryRouteAr: string | null;
  /** هل الفئة دي بتستاهل إعادة محاولة فورية بنفس المسار */
  retriable: boolean;
  /** وسم تشخيصي قصير للتقارير */
  tag: string;
}

const RE = (r: RegExp) => new RegExp(r.source, "i");

// ─── أنماط التصنيف (الأول بيكسب — الترتيب حسب الحدّة) ───────────────
const RULES: Array<{ re: RegExp; cls: FailureClass }> = [
  // إلغاء المستخدم — مش إخفاق، ولا يُعاد
  {
    re: RE(/turncancel/i),
    cls: { category: "cancel", recoveryRouteAr: null, retriable: false, tag: "user-cancel" },
  },
  // سياق — الإنقاذ جوه llmComplete/engine
  {
    re: RE(/context length|too many tokens|maximum context|context window|context_overflow/i),
    cls: {
      category: "context-overflow",
      recoveryRouteAr: "ضغط السياق + الموديل التالي في السلسلة بيكمل نفس الدور",
      retriable: true,
      tag: "ctx",
    },
  },
  // مزود/مفتاح — 401 User not found (شكوى المالك التاريخية)
  {
    re: RE(/user not found|account deactivated|account not found/i),
    cls: {
      category: "authentication",
      recoveryRouteAr: "موديل من مزوّد تاني (xkiro/nvidia/gemini/nous) — مفتاح OpenRouter محتاج استبدال من المالك",
      retriable: false,
      tag: "auth-user-not-found",
    },
  },
  {
    re: RE(/invalid api key|api key not valid|incorrect api key|unauthorized|401/i),
    cls: {
      category: "authentication",
      recoveryRouteAr: "مزوّد تاني من المنتقي — المفتاح ده لازم يتحدث من الإدارة",
      retriable: false,
      tag: "auth-key",
    },
  },
  // كوتا/حصة
  {
    re: RE(/429|resource_exhausted|resourceexhausted|rate.?limit|quota|too many requests|exceeded your|requires available credits|insufficient credits|billing_hard_limit/i),
    cls: {
      category: "quota",
      recoveryRouteAr: "مزوّد تاني لسه عنده رصيد (التدوير الذكي بينتقل لوحده)، أو استنى نافذة الكوتا",
      retriable: true,
      tag: "quota",
    },
  },
  // موديل بعينه
  {
    re: RE(/not a valid model|model not found|no endpoints found|model .* does not exist/i),
    cls: {
      category: "model-failure",
      recoveryRouteAr: "موديل تاني من نفس الفئة أو التدوير الذكي",
      retriable: true,
      tag: "model",
    },
  },
  // مزوّد واقع
  {
    re: RE(/502|503|504|bad gateway|service unavailable|gateway timeout|provider is (down|overloaded)|overloaded/i),
    cls: {
      category: "provider-failure",
      recoveryRouteAr: "سلسلة الصمود بتدور على المزوّد التالي فورًا",
      retriable: true,
      tag: "provider",
    },
  },
  // شبكة
  {
    // POST-B5P3: رموز أخطاء Node بتتقيد بحدود كلمة — "ModuleNotFoundError"
    // كان بيصطدم في "enotfound" جوه الكلمة (تصنيف شبكة غلط). الرموز
    // الحقيقية بتظهر كتوكن مستقل (getaddrinfo ENOTFOUND host).
    re: RE(/\beconnreset\b|\beconnrefused\b|\benotfound\b|\betimedout\b|\beai_again\b|fetch failed|network|dns|socket hang up/i),
    cls: {
      category: "network-failure",
      recoveryRouteAr: "إعادة محاولة بعد لحظات أو مصدر بديل",
      retriable: true,
      tag: "net",
    },
  },
  // فجوة قدرة صريحة (من أدواتنا نحنا)
  {
    re: RE(/أداة غير معروفة|capability not (installed|available)|not (yet )?implemented|غير متاح فعليًا|مش مهيأ|غير مهيأة/i),
    cls: {
      category: "capability-gap",
      recoveryRouteAr: "capability_recover بيدور على البدائل: قدرة منصّة مكافئة/تأليف أدوات/مصدر خارجي/تثبيت محلي",
      retriable: false,
      tag: "gap",
    },
  },
  // تبعية ناقصة
  {
    re: RE(/module ?not ?found|no module named|cannot find module|command not found|missing dependency|no such file or directory.*\.(py|js|ts|so|bin)|executable not found|ffmpeg|pandoc|libreoffice/i),
    cls: {
      category: "dependency-failure",
      recoveryRouteAr: "sandbox_install للحزمة الناقصة أو أداة بديلة مكافئة",
      retriable: false,
      tag: "dep",
    },
  },
  // متصفح/موقع
  {
    re: RE(/agent-browser|browser session|page crashed|target closed/i),
    cls: {
      category: "browser-failure",
      recoveryRouteAr: "إعادة فتح الجلسة + snapshot جديد (refs بتتجدد)",
      retriable: true,
      tag: "browser",
    },
  },
  {
    re: RE(/page has changed|ref (not )?(found|valid)|selector .* not found|stale element/i),
    cls: {
      category: "page-changed",
      recoveryRouteAr: "snapshot جديد وref جديد — الصفحة اتغيرت",
      retriable: true,
      tag: "page-changed",
    },
  },
  {
    re: RE(/website.*(refused|down|error)|site.*(refused|unavailable)|cloudflare|challenge|captcha|login failed|incorrect password|2fa/i),
    cls: {
      category: "website-failure",
      recoveryRouteAr: "بلّغي الحالة الحقيقية — أوّل خطوة بديلة: تحقق من بيانات الدخول/طريقة تانية للمهمة",
      retriable: false,
      tag: "site",
    },
  },
  // بوابة RPC/هيرمس
  {
    re: RE(/rpc.*(failed|error|refused)|hermes.*(unreachable|failed|error)|gateway.*(refused|timeout)|econnrefused.*8000/i),
    cls: {
      category: "rpc-failure",
      recoveryRouteAr: "المسار المحلي المكافئ (engine.ts) بينفذ نفس الدور",
      retriable: true,
      tag: "rpc",
    },
  },
  // MCP
  {
    re: RE(/mcp.*(failed|error|timeout|disconnected)|tool not found.*mcp/i),
    cls: {
      category: "mcp-failure",
      recoveryRouteAr: "أداة منصّة مكافئة أو rpc_call لميثود بديل",
      retriable: true,
      tag: "mcp",
    },
  },
  // قاعدة بيانات
  {
    re: RE(/prisma|p20\d\d|database|sqlite|unique constraint|column .* does not exist/i),
    cls: {
      category: "db-failure",
      recoveryRouteAr: "الجراحة دي تشغيلية (مالك) — الدور بيتسجل بصدق",
      retriable: false,
      tag: "db",
    },
  },
  // تفويض — حدود صحيحة (ممنوع تتفك)
  {
    re: RE(/403|forbidden|مش مسموح|التحكم للسوبر أدمن|outside.*scope|out of scope|غير مصرح/i),
    cls: {
      category: "authorization",
      recoveryRouteAr: null, // مفيش مسار بديل لحدود التفويض — دي حدود صح
      retriable: false,
      tag: "authz",
    },
  },
  // تحقق
  {
    re: RE(/verification failed|التحقق فشل|artifact missing|الناتج مش موجود/i),
    cls: {
      category: "verification-failure",
      recoveryRouteAr: "إعادة توليد/تنفيذ الجزء الفاشل فقط",
      retriable: true,
      tag: "verify",
    },
  },
];

/** تصنيف أي رسالة إخفاق (خطأ أو نص) لفئة + مسار بديل. */
export function classifyFailure(raw: string | Error | undefined | null): FailureClass {
  const msg = raw instanceof Error ? (raw.message ?? "") : String(raw ?? "");
  for (const { re, cls } of RULES) {
    if (re.test(msg)) return cls;
  }
  return { category: "unknown", recoveryRouteAr: null, retriable: false, tag: "unknown" };
}

/** وسم فئة قصير لسجلات الاستخدام/الأحداث (بدون تسريب تفاصيل). */
export function failureTag(raw: string | Error | undefined | null): string {
  return classifyFailure(raw).tag;
}

/** سطر صادق للمستخدم يفصل «المسار فشل» عن «الهدف مستحيل». */
export function failureLineAr(cls: FailureClass, where?: string): string {
  const place = where ? ` (${where})` : "";
  switch (cls.category) {
    case "cancel":
      return "الدور اتلغى بطلبك.";
    case "authorization":
      return `العملية دي خارج نطاق تصريحك${place} — الحدود دي مقصودة ومش هتتفك.`;
    case "capability-gap":
      return `المسار المباشر ناقص${place} — بدور على بديل: قدرة مكافئة أو تأليف أدوات أو مصدر خارجي.`;
    default:
      return cls.recoveryRouteAr
        ? `المسار فشل${place} (${cls.tag}) — البديل: ${cls.recoveryRouteAr}.`
        : `المسار فشل${place} (${cls.tag}).`;
  }
}
