// ═══════════════════════════════════════════════════════════════════
// Multi-message chat (Track 5 — six-ideas) — منطق نقي بلا أي اعتماد
// على DB أو شبكة أو Next، عشان يتختبر بمعزل (bun/node مباشرة).
//
// القواعد:
//  1) كشف التبعية: رسالة بتشير لإجابة سابقة (رد صريح، «كمّل»، ضمير،
//     اقتباس) لازم تستنى الدور اللي بتعتمد عليه يخلص.
//  2) الرسائل القصيرة المستقلة: مسار سريع (fast) — بتقفز قدام الطابور.
//  3) الجدولة: دور واحد نشط لكل محادثة على جلسة Hermes واحدة —
//     prompt.submit متزامنان على نفس hermesSid بيتداخل سياقهما،
//     فالتوازي الحقيقي على نفس الجلسة ممنوع؛ «المستقلة لا تنتظر»
//     معناها هنا: لا تنتظر دورًا معتمِدًا محظورًا ولا دورًا طويلًا
//     خلفها — بتتخطاه — مش إنها تشتغل في نفس اللحظة معه.
//     MMWAIT-20261115: التوازي الحقيقي مسموح عبر محرك مختلف
//     (Phase 1 — نداء مباشر بلا جلسة Hermes) — pickParallelFast
//     أدناه يختار رسالة سريعة مستقلة لتشغيلها على Phase 1 بالتوازي
//     مع دور البوابة النشط؛ دور البوابة نفسه يبقى واحدًا في المرة
//     (pickNext/maxActive=1 بلا تغيير)، والرسائل التابعة
//     (dependsOn.length > 0) تستنى دورها كما هي.
//  4) الربط (threading): كل رد مساعد مربوط برسالة المستخدم اللي
//     بدأته عبر parentMessageId (موجود أصلًا في engine.ts)، وردّ
//     المستخدم على رسالة معينة عبر replyToMessageId (جديد).
// ═══════════════════════════════════════════════════════════════════

export interface PriorMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export type DependencyReason =
  | "explicit-reply" // رد صريح على رسالة (replyToMessageId)
  | "continuation" // «كمّل / واصل / تابع»
  | "reference" // «ردّك / اللي قلته / اللي فات…»
  | "quote" // اقتباس نصي من رسالة سابقة
  | "pronoun" // ضمير/إشارة قصيرة («ده؟ / ليه؟ / وده؟»)
  | "none";

export interface DependencyResult {
  /** ids رسائل مستخدم لازم إجاباتها تخلص قبل تشغيل الرسالة دي */
  dependsOnUserMessageIds: string[];
  reason: DependencyReason;
  confidence: "high" | "medium" | "low";
}

export interface FastReplyResult {
  fast: boolean;
  reason: string;
}

export interface QueueItemInput {
  id: string;
  /** ids رسائل مستخدم تعتمد عليها (من detectDependency) */
  dependsOnUserMessageIds: string[];
  isFast: boolean;
  enqueuedAt: number;
  status: "queued" | "blocked";
}

export interface PickNextResult {
  next: QueueItemInput | null;
  /** عناصر queued لسه محظورة (تبعيتها لم تكتمل) */
  blocked: QueueItemInput[];
  reason: string;
}

// ── تطبيع للمقارنة (تشكيل/مسافات/علامات) ──────────────────────────
function norm(s: string): string {
  return (s || "")
    .replace(/[\u064B-\u0652\u0670]/g, "") // تشكيل
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// أفعال استمرار — الرسالة دي تكملة للدور اللي شغال/اللي فات
const CONTINUATION_RE = new RegExp(
  [
    "^(كمّل?|كملي|واصل|واصلي|تابع|تابعي|اكمل|اكملي|استكمل|كفي|زيد|زود|بعدين|ثم|وبعد|وبعدين|وبعدها|وايه بعد|وش بعد)",
    "(كمّل?|كملي|واصل|تابع|استمر|استمري|بعد كده|بعد كدا|بعد ذلك|واصل الشرح|كمل الشرح|كمل الكلام)",
    "\\b(continue|go on|carry on|keep going|and then|what('s)? next|next step)\\b",
  ].join("|"),
  "i"
);

// إشارة لإجابة/كلام سابق
const REFERENCE_RE = new RegExp(
  [
    "(ردك|اجابتك|إجابتك|كلامك|شرحك|اللي قلت|اللي قلته|اللي قلتيه|اللي ذكرت|اللي فات|اللي فوق|السابق|السابقه|السابقين)",
    "(المثال اللي|النتيجه اللي|الحل اللي|الخطوه اللي|اللي عملت|اللي عملته|اللي شرحته|اللي جبت|نفس الكلام|نفس الشي|نفس الحاجه|زي ما قلت|كما قلت|زي ما شرحت)",
    "\\b(your (answer|reply|explanation|example|result)|what you (said|just said|mentioned)|as you said|the above|the previous|that (answer|result|example))\\b",
  ].join("|"),
  "i"
);

// ضمائر/إشارات قصيرة — رسالة قصيرة كلها إشارة («ده؟ / ليه؟ / وده؟»)
// ملاحظة: لا نستخدم \b بعد حروف عربية — \b حدود كلمات ASCII فقط،
// فلا يطابق بعد حرف عربي متبوعًا بـ«؟» أو بنهاية السلسلة (وهذا كان
// سبب فوات «وده؟ / ودي؟ / يعني ده؟ / طب وده؟»). الحد هنا صريح:
// علامة ترقيم/مسافة/نهاية سلسلة.
const PRONOUN_ONLY_RE = /^(ده|دي|دا|دول|كده|كدا|هو|هي|هما|ليه|ازاي|إزاي|يعني ده|يعني دي|يعني وده|يعني ودي|طب وده|طب ودي|طب ده|طب دي|طيب وده|طيب ودي|طيب ده|طيب دي|وده|ودي|ودا|ودول|يعني|طب|طيب|و\??|ايه|إيه|ماذا|وش|وشو|وين|فين)[؟?!.…\s]*$/i;
const PRONOUN_START_RE = /^(ده|دي|دا|دول|وده|ودي|ودا|ودول|طب وده|طيب وده|طيب ده|طيب دي|يعني ده|يعني دي|يعني وده|يعني ودي|ليه ده|ازاي ده)(?:[؟?!.…\s]|$)/i;

export function detectDependency(
  text: string,
  prior: PriorMessage[],
  replyToMessageId?: string | null
): DependencyResult {
  const t = (text || "").trim();
  const n = norm(t);
  const noDep: DependencyResult = { dependsOnUserMessageIds: [], reason: "none", confidence: "high" };
  if (!t) return noDep;
  if (!prior.length) return noDep;

  const latestUser = [...prior].reverse().find((m) => m.role === "user");
  const latestAssistant = [...prior].reverse().find((m) => m.role === "assistant");

  // 1) رد صريح على رسالة — أقوى إشارة، وثقة عالية
  if (replyToMessageId) {
    const target = prior.find((m) => m.id === replyToMessageId);
    if (target) {
      // الرد على رسالة مساعد = إجابته موجودة أصلًا → مفيش انتظار
      // فعلي، بس الربط بيتسجل. الرد على رسالة مستخدم = استنى إجابتها.
      if (target.role === "user") {
        return { dependsOnUserMessageIds: [target.id], reason: "explicit-reply", confidence: "high" };
      }
      return { dependsOnUserMessageIds: [], reason: "explicit-reply", confidence: "high" };
    }
    // replyTo لرسالة مش في السياق المحمّل — اعتبرها تابعة لآخر مستخدم
    if (latestUser) {
      return { dependsOnUserMessageIds: [latestUser.id], reason: "explicit-reply", confidence: "low" };
    }
  }

  // 2) اقتباس نصي من رسالة سابقة — علامتا «»/"…" أولًا (إشارة صريحة)،
  // وبعدها تطابق غير مقتبس بطول ≥ 20 حرفًا (نافذة 12 كانت تطابق
  // عبارات عامة مثل «ما هي عاصمة» فتخطئ رسائل مستقلة كتابعة).
  const quotedSpans: string[] = [];
  for (const m of t.matchAll(/[«"]([^»"]{4,})[»"]/g)) quotedSpans.push(norm(m[1]));
  for (const span of quotedSpans) {
    if (span.length < 4) continue;
    for (let i = prior.length - 1; i >= 0; i--) {
      if (norm(prior[i].content).includes(span)) {
        const p = prior[i];
        if (p.role === "user") {
          return { dependsOnUserMessageIds: [p.id], reason: "quote", confidence: "high" };
        }
        const owner = [...prior.slice(0, i)].reverse().find((m) => m.role === "user");
        return {
          dependsOnUserMessageIds: owner ? [owner.id] : [],
          reason: "quote",
          confidence: owner ? "high" : "low",
        };
      }
    }
  }
  for (let i = prior.length - 1; i >= 0; i--) {
    const p = prior[i];
    const pn = norm(p.content);
    if (pn.length < 20) continue;
    for (let s = 0; s + 20 <= pn.length; s += 6) {
      const win = pn.slice(s, s + 20);
      if (win.trim().length >= 18 && n.includes(win)) {
        if (p.role === "user") {
          return { dependsOnUserMessageIds: [p.id], reason: "quote", confidence: "high" };
        }
        const owner = [...prior.slice(0, i)].reverse().find((m) => m.role === "user");
        return {
          dependsOnUserMessageIds: owner ? [owner.id] : [],
          reason: "quote",
          confidence: owner ? "high" : "low",
        };
      }
    }
  }

  // 3) استمرار صريح — تابع لآخر دور (آخر رسالة مستخدم)
  if (CONTINUATION_RE.test(t) && latestUser) {
    return { dependsOnUserMessageIds: [latestUser.id], reason: "continuation", confidence: "high" };
  }

  // 4) إشارة لإجابة سابقة — تابع لآخر رد مساعد (أي لرسالة المستخدم
  // اللي بدأته)، ولو مفيش رد لسه، لآخر رسالة مستخدم
  if (REFERENCE_RE.test(t)) {
    if (latestAssistant) {
      const idx = prior.lastIndexOf(latestAssistant);
      const owner = [...prior.slice(0, idx)].reverse().find((m) => m.role === "user");
      if (owner) {
        return { dependsOnUserMessageIds: [owner.id], reason: "reference", confidence: "high" };
      }
    }
    if (latestUser) {
      return { dependsOnUserMessageIds: [latestUser.id], reason: "reference", confidence: "medium" };
    }
  }

  // 5) رسالة قصيرة كلها ضمير/إشارة — تعتمد على آخر سياق
  if ((PRONOUN_ONLY_RE.test(t) || PRONOUN_START_RE.test(t)) && latestUser) {
    return { dependsOnUserMessageIds: [latestUser.id], reason: "pronoun", confidence: "medium" };
  }

  return noDep;
}

// ── الرد السريع ────────────────────────────────────────────────────
// نوايا أدوات/ملفات/مهام طويلة = مش سريع أبدًا
// (مُصدَّر — مشترك مع مسار Phase 1 السريع: phase1-eligibility.ts)
export const TOOL_INTENT_RE = new RegExp(
  [
    "(ابحث|دور على|نفذ|نفذي|حلل|حللي|ارسم|صمم|اعمل|أنشئ|انشئ|جدول|قارن|لخص|تلخيص|احسب|راجع|اقرأ الملف|افتح|شغل|برمج|اكتب كود|ترجم نص|حول|حوّل)",
    "\\b(search|analyse|analyze|draw|design|build|create|compare|summarise|summarize|calculate|review|implement|code|translate)\\b",
  ].join("|"),
  "i"
);

export const FAST_MAX_CHARS = 140;

export function isFastReply(
  text: string,
  opts: { mode: "chat" | "fast" | "work"; hasAttachments: boolean; hasLibraryFiles: boolean }
): FastReplyResult {
  const t = (text || "").trim();
  if (opts.mode === "work") return { fast: false, reason: "work-mode-never-fast" };
  if (opts.hasAttachments || opts.hasLibraryFiles) {
    return { fast: false, reason: "has-files" };
  }
  if (!t) return { fast: false, reason: "empty" };
  if (t.length > FAST_MAX_CHARS) return { fast: false, reason: "too-long" };
  if (TOOL_INTENT_RE.test(t)) return { fast: false, reason: "tool-intent" };
  return { fast: true, reason: "short-independent" };
}

// ── الجدولة (dependency-aware، دور واحد نشط لكل محادثة) ────────────
/**
 * اختار العنصر التالي من الطابور.
 * @param items عناصر queued/blocked بالمحادثة
 * @param settledUserIds ids رسائل المستخدم اللي دورها انتهى (done/
 *   failed/cancelled) — التبعية عليها متحققة
 * @param doneMessageIds ids أي رسائل منتهية (لتبعيات على مساعد)
 * @param activeCount عدد الأدوار النشطة حاليًا بالمحادثة
 * @param maxActive الحد (1 = جلسة Hermes واحدة)
 */
export function pickNext(
  items: QueueItemInput[],
  settledUserIds: Set<string>,
  doneMessageIds: Set<string>,
  activeCount: number,
  maxActive = 1
): PickNextResult {
  const queued = items.filter((i) => i.status === "queued" || i.status === "blocked");
  if (activeCount >= maxActive) {
    return { next: null, blocked: queued, reason: "turn-active" };
  }
  const isSettled = (depId: string): boolean =>
    settledUserIds.has(depId) || doneMessageIds.has(depId);
  const eligible: QueueItemInput[] = [];
  const blocked: QueueItemInput[] = [];
  for (const item of queued) {
    const waitingOn = item.dependsOnUserMessageIds.filter((d) => !isSettled(d));
    if (waitingOn.length === 0) eligible.push(item);
    else blocked.push(item);
  }
  if (!eligible.length) {
    return { next: null, blocked, reason: blocked.length ? "all-blocked-on-dependency" : "empty" };
  }
  // السريع المستقل يقفز قدام الطويل — وبعدها الأقدم أولًا
  eligible.sort((a, b) => {
    if (a.isFast !== b.isFast) return a.isFast ? -1 : 1;
    return a.enqueuedAt - b.enqueuedAt;
  });
  return { next: eligible[0], blocked, reason: "ok" };
}

// ── التوازي عبر Phase 1 (MMWAIT-20261115) ──────────────────────────
// اختار رسالة واحدة لتشغيلها على محرك Phase 1 بالتوازي مع دور
// بوابة نشط. الشروط صارمة عمدًا — أي شك يبقي الرسالة في الطابور
// التسلسلي (pickNext) بدل تشغيلها موازيًا:
//   • isFast=true (قصيرة، بلا نية أدوات — isFastReply)
//   • dependsOn فارغة (مستقلة تمامًا — بلا تبعية على أي دور سابق)
//   • تبعياتها — لو وُجدت — منتهية (دفاع إضافي؛ الفارغة تُقبل فورًا)
// الترتيب: الأقدم أولًا (FIFO بين المرشحات الموازية). لا يفحص
// activeCount: المضخة هي اللي تقرر إن فيه دور بوابة نشط وإن مفيش
// دور Phase 1 نشط أصلًا للمحادثة (دور Phase 1 واحد موازٍ كحد أقصى —
// خدمة Phase 1 بترفض التشغيل المتزامن على نفس session_id بـ409).
// دالة نقية بلا DB/شبكة — قابلة للاختبار بمعزل مثل pickNext.
export function pickParallelFast(
  items: QueueItemInput[],
  settledUserIds: Set<string>,
  doneMessageIds: Set<string>
): QueueItemInput | null {
  const isSettled = (depId: string): boolean =>
    settledUserIds.has(depId) || doneMessageIds.has(depId);
  const candidates = items
    .filter((i) => i.status === "queued" || i.status === "blocked")
    .filter((i) => i.isFast)
    .filter((i) => i.dependsOnUserMessageIds.every(isSettled));
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  return candidates[0];
}

/** ملخص الطابور للواجهة/اللوج */
export function describeQueue(items: QueueItemInput[]): {
  queued: number;
  blocked: number;
  fast: number;
} {
  const queued = items.filter((i) => i.status === "queued" || i.status === "blocked");
  return {
    queued: queued.length,
    blocked: queued.filter((i) => i.status === "blocked").length,
    fast: queued.filter((i) => i.isFast).length,
  };
}

/** مقتطف للعرض في شريحة «ردًا على…» */
export function excerpt(text: string, max = 60): string {
  const t = (text || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}
