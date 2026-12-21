// ═══════════════════════════════════════════════════════════════════
// تصنيف أخطاء مسارات الصوت (TTS/STT) — منطق نقي (بلا استيرادات):
//   PROMPT3-FINAL — بدل رسالة 502 عامة واحدة، كل فشل يُصنَّف إلى
//   نوع واحد صادق، برسالة عربية مختلفة لكل نوع. التصنيف استدلالي
//   (best-effort) من نص الخطأ/حالة HTTP كما يرجعها المزود — لا يغيّر
//   توجيه المزود ولا اختيار الصوت ولا أي سياسة حصص؛ ولا يخفي
//   الرسالة الأصلية (المسار يرجعها في حقل detail للتشخيص).
//   الأنواع: rate_limited · balance · provider_unavailable ·
//   empty_result · unsupported_format · auth_config · unknown.
// ═══════════════════════════════════════════════════════════════════

export type AudioErrorKind =
  | "rate_limited"
  | "balance"
  | "provider_unavailable"
  | "empty_result"
  | "unsupported_format"
  | "auth_config"
  | "unknown";

export interface ClassifiedAudioError {
  kind: AudioErrorKind;
  /** رسالة عربية مميزة لكل نوع — تُعرض للمستخدم. */
  messageAr: string;
}

const KIND_MESSAGE: Record<AudioErrorKind, string> = {
  rate_limited: "مزود الصوت وصل حده دلوقتي — استنى شوية وجرّب تاني",
  // LAST100-FIX-2d (2026-10-31): 402 ليس rate limit ولا unknown —
  // قيد تجاري (رصيد المزود نفد). لا يُتجاوز ولا يُشترى رصيد هنا؛
  // التصنيف فقط يسمّيه بصدق بدل «unknown» المضلّل.
  balance: "رصيد مزود الصوت نفد — بلّغ الأدمن يراجع رصيد المزود",
  provider_unavailable: "خدمة الصوت مش متاحة دلوقتي — اتأكد من الاتصال وجرّب تاني",
  empty_result: "الصوت رجع فاضي — جرّب تسجيل أوضح وأطول، أو نص أقصر",
  unsupported_format: "صيغة الصوت دي مش مدعومة — جرّب صيغة تانية (WAV/WebM)",
  auth_config: "إعدادات الصوت ناقصة على السيرفر — بلّغ الأدمن يراجعها",
  unknown: "خدمة الصوت فشلت — جرّب تاني",
};

export function classifyAudioError(err: unknown): ClassifiedAudioError {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const m = raw.toLowerCase();
  // الترتيب مقصود: الأكثر تحديدًا أولًا.
  if (/\b429\b/.test(m) || m.includes("rate limit") || m.includes("too many requests") || m.includes("quota exceeded") || m.includes("insufficient_quota")) {
    return { kind: "rate_limited", messageAr: KIND_MESSAGE.rate_limited };
  }
  // LAST100-FIX-2d: 402 / نفاد رصيد المزود — كان يسقط في unknown
  // (التحقق الحي: OpenRouter STT 402 «requires at least $0.50 in
  // balance» → kind: unknown). يُسمّى الآن balance بصدق؛ لا تغيير
  // في التوجيه ولا شراء رصيد ولا تجاوز للقيد التجاري.
  if (/\b402\b/.test(m) || m.includes("payment required") || m.includes("insufficient balance") || m.includes("in balance for")) {
    return { kind: "balance", messageAr: KIND_MESSAGE.balance };
  }
  if (/\b401\b/.test(m) || /\b403\b/.test(m) || m.includes("unauthorized") || m.includes("forbidden") || m.includes("api_key missing") || m.includes("_api_key missing") || m.includes("invalid api key") || m.includes("api key not")) {
    return { kind: "auth_config", messageAr: KIND_MESSAGE.auth_config };
  }
  // LAST100-FIX-2c: مزود هيرمس غير مسجّل (400 «no built-in, command,
  // or plugin provider registered that name») — كان يسقط في unknown
  // رغم أنه خطأ إعداد سيرفر بامتياز، لا خطأ مستخدم ولا عطل عابر.
  // النطاق ضيق عمدًا (provider + registered) حتى لا يُصنَّف أي 400
  // عام كإعدادات.
  if (m.includes("provider") && m.includes("registered")) {
    return { kind: "auth_config", messageAr: KIND_MESSAGE.auth_config };
  }
  if (m.includes("فاضي") || m.includes("بلا صوت") || m.includes("empty") || m.includes("no audio") || m.includes("no speech") || m.includes("رجع فاضي")) {
    return { kind: "empty_result", messageAr: KIND_MESSAGE.empty_result };
  }
  if (m.includes("unsupported") || m.includes("صيغة") || m.includes("format") || /\b415\b/.test(m) || m.includes("invalid file format") || m.includes("could not decode")) {
    return { kind: "unsupported_format", messageAr: KIND_MESSAGE.unsupported_format };
  }
  if (
    m.includes("timeout") || m.includes("timed out") || m.includes("abort") ||
    m.includes("fetch failed") || m.includes("network") || m.includes("econn") ||
    /\b50[023]\b/.test(m) || m.includes("service unavailable") || m.includes("bad gateway") ||
    m.includes("gateway") || m.includes("overloaded") || m.includes("مش متاح")
  ) {
    return { kind: "provider_unavailable", messageAr: KIND_MESSAGE.provider_unavailable };
  }
  return { kind: "unknown", messageAr: KIND_MESSAGE.unknown };
}

/** محاولة STT واحدة — للتشخيص لا لتغيير التوجيه. */
export interface SttAttempt {
  provider: string;
  /** رسالة الخطأ الأصلية كما رجعت (غير ملخّصة هنا — التقطيع عند العرض). */
  error?: string | null;
  /** سبب التخطي بلا محاولة (مثل غياب المفتاح) — ليس خطأ مزود. */
  skipped?: string | null;
  /** ملاحظة تشخيصية بلا خطأ (مثل فشل تطبيع ffmpeg) — لا تؤثر في التصنيف. */
  note?: string | null;
}

/**
 * POST-LIVEFIX3 — صياغة خطأ STT النهائي من محاولات كل المزودين
 * (نقية — قابلة للاختبار). العيب السابق: كل catch في transcribe()
 * كان يبتلع الخطأ الأصلي (catch {} فارغًا)، فيصل إلى مسار
 * /transcribe خطأ المزود الأخير فقط — وإن كان الفشل الحقيقي 502
 * من Hermes، ضاع أثره. الآن الخطأ النهائي يحمل كل مزود ورسالته،
 * بترتيب السلسلة، فتصنيف 502 في المسار يرى «502/fetch failed»
 * الأصلي بدل تخمينه من ذيل السلسلة. لا يغيّر ترتيب المزودين
 * ولا سياسة الحصص.
 */
export function formatSttAttempts(attempts: SttAttempt[]): string {
  const parts = attempts.map((a) => {
    if (a.skipped) return `${a.provider}: تخطي (${a.skipped})`;
    if (!a.error && a.note) return `${a.provider}: ملاحظة (${a.note})`;
    return `${a.provider}: ${String(a.error ?? "خطأ غير معروف").slice(0, 160)}`;
  });
  return `تفريغ الصوت فشل في كل المزودين — ${parts.join("؛ ")}`;
}

/**
 * POST-LIVEFIX3 — خطأ المزود الأول الفعلي (غير المتخطى) من محاولات
 * STT — للتصنيف في مسار /transcribe. لماذا ليس النص المجمّع؟
 * النص المجمّع يحمل أخطاء كل المزودين، فتصنيف نصي أول-تطابق
 * (429 قبل 502 في classifyAudioError) قد يلتقط نوع مزود لاحق
 * بدل المزود الأول — التصنيف يجب أن يعكس المسار الأساسي الفاشل،
 * بينما حقل detail يحمل السلسلة كاملة للتشخيص.
 */
export function primarySttError(attempts: SttAttempt[]): string | null {
  for (const a of attempts) {
    if (!a.skipped && a.error) return a.error;
  }
  return null;
}

/** رسالة عربية مميزة لخطأ STT حسب نوعه — للواجهة (بدل رسالة واحدة). */
export function sttErrorDescription(kind: AudioErrorKind | string | undefined, fallback: string): string {
  // V2-BUILD D6 — قاعدة تصنيف 413: حجم التسجيل قاعدة مستقلة، لا تُعامل
  // كفشل مزود ولا كخطأ عام — الرسالة تقول للمستخدم يختصر التسجيل.
  if (kind === "too_large") return "التسجيل كبير أوي — سجّل مقطع أقصر من ١٤ ميجابايت وجرّب تاني";
  switch (kind) {
    case "rate_limited":
      return "مزود التفريغ وصل حده دلوقتي — استنى شوية وجرّب تاني";
    case "balance":
      return "رصيد مزود التفريغ نفد — بلّغ الأدمن يراجع رصيد المزود";
    case "provider_unavailable":
      return "خدمة التفريغ مش متاحة دلوقتي — جرّب تاني بعد شوية";
    case "empty_result":
      return "التفريغ رجع فاضي — جرّب تسجيل أوضح وأطول";
    case "unsupported_format":
      return "صيغة التسجيل مش مدعومة — جرّب متصفح/صيغة تانية";
    case "auth_config":
      return "إعدادات التفريغ ناقصة على السيرفر — بلّغ الأدمن";
    default:
      return fallback || KIND_MESSAGE.unknown;
  }
}

/** رسالة عربية مميزة لخطأ ميكروفون حسب err.name — نفس تقسيم
 *  PROMPT3-P5 في Live (يُعاد استخدامه في الكومبوزر بلا تغيير سلوك). */
export function micErrorDescription(name: string | undefined): string {
  return name === "NotAllowedError" || name === "SecurityError"
    ? "المتصفح رفض الوصول للميك — اسمح بالوصول من إعدادات الموقع ثم جرّب تاني"
    : name === "NotFoundError" || name === "OverconstrainedError"
      ? "مفيش ميكروفون متاح على الجهاز ده — وصّل ميك أو استخدم الكتابة"
      : name === "NotReadableError"
        ? "الميكروفون مشغول بتطبيق تاني — اقفل التطبيق التاني ثم جرّب تاني"
        : name === "AbortError"
          ? "بدء التسجيل اتلغى — دوس الميكروفون تاني"
          : "الميكروفون مش متاح — اسمح بالوصول للميك من المتصفح أو استخدم الكتابة";
}
