// ═══════════════════════════════════════════════════════════════════
// حالة البتكس في الشات (V29-PET — أمر المالك نقاط ٤٠-٤٤) — موديول
// نقي مشترك (client + server + اختبار bun): استنباط حالة البتكس من
// حالة الرسائل الحية نفسها — بدون أي fake. الواجهة بتقرأ الـstore
// (useSelena) والسيرفر بيبث أحداث pet.* على نفس خط SSE للـTUI.
// ═══════════════════════════════════════════════════════════════════

// ── الحالات ── thinking/working/waiting/happy/error/sleeping/speaking/idle
export type PetRuntimeState =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "happy"
  | "error"
  | "sleeping"
  | "speaking";

export const PET_STATES: PetRuntimeState[] = [
  "idle",
  "thinking",
  "working",
  "waiting",
  "happy",
  "error",
  "sleeping",
  "speaking",
];

/** التعريف العربي + الإيموجي + جملة الصوت القصيرة لكل حالة */
export interface PetStateMeta {
  emoji: string;
  labelAr: string; // اللي بيتعرض جنب إيموجي البتكس في الشيب
  phrase: string | null; // جملة TTS قصيرة (كلمة واحدة) — null = مفيش صوت
  moodAr: string; // المزاج (PET_MOOD_CHANGED)
}

export const PET_STATE_META: Record<PetRuntimeState, PetStateMeta> = {
  idle: { emoji: "🐾", labelAr: "رايقة", phrase: null, moodAr: "رايقة" },
  thinking: { emoji: "💭", labelAr: "بيفكر…", phrase: null, moodAr: "مركّزة" },
  working: { emoji: "⚙️", labelAr: "شغال على مهمة", phrase: "شغالة", moodAr: "شغّالة" },
  waiting: { emoji: "⏳", labelAr: "مستني مهمة في الخلفية", phrase: "واحدة لحظة", moodAr: "صابرة" },
  happy: { emoji: "🎉", labelAr: "خلص! 🎉", phrase: "خلصت", moodAr: "فرحانة" },
  error: { emoji: "⚠️", labelAr: "حصل غلطة", phrase: "حصلت غلطة", moodAr: "زعلانة" },
  sleeping: { emoji: "😴", labelAr: "نايم 😴", phrase: null, moodAr: "نعسانة" },
  speaking: { emoji: "🔊", labelAr: "بيتكلم", phrase: null, moodAr: "بتتكلم" },
};

// ── شكل البتكس (إيموجي/نوع/مزاج) حسب الـslug — نفس معرض pets-demo ──
export interface PetVisual {
  emoji: string;
  kind: string;
  moodAr: string;
}

export const PET_VISUAL: Record<string, PetVisual> = {
  "neko-sleepy": { emoji: "🐈", kind: "قطة", moodAr: "بتنام ٢٢ ساعة اليوم" },
  "ducksay-hobo": { emoji: "🦆", kind: "بطة", moodAr: "بتدور على بحيرة" },
  "shiba-loyal": { emoji: "🐕", kind: "كلب", moodAr: "متحفزة للعب" },
  "axolotl-smile": { emoji: "🦎", kind: "أكسولوتل", moodAr: "بتسبح وتضحك" },
  "ghost-shy": { emoji: "👻", kind: "شبح", moodAr: "بيطير في الكورنر" },
  "robopet-v1": { emoji: "🤖", kind: "روبوت", moodAr: "بيتشحن" },
  "frog-chill": { emoji: "🐸", kind: "ضفدع", moodAr: "بيسمع موسيقى" },
  "penguin-ice": { emoji: "🐧", kind: "بطريق", moodAr: "بيتزلق على الجليد" },
};

export const DEFAULT_PET_ID = "neko-sleepy";

export function petVisual(petId: string): PetVisual {
  return PET_VISUAL[petId] ?? { emoji: "🐾", kind: "بتكس", moodAr: "عايش معاك في الجلسة" };
}

// ── الاستنباط النقي ────────────────────────────────────────────────
// الحالة مستنتجة من حالة الرسائل الحية الموجودة فعلاً (مش أزرار وهمية):
//   sleeping  → البتكس متعطل من الإعدادات أو المستخدم offline
//   speaking  → التشغيل الصوتي لرسالة شغال (زرار السبيكر)
//   error     → آخر رسالة assistant فشلت (failed)
//   waiting   → آخر رسالة assistant حالتها waiting (V29)
//   working   → فيه toolEvents حالتها running
//   thinking  → آخر رسالة assistant لسه بتولد (streaming)
//   happy     → آخر رسالة خلصت done خلال آخر ٦٠ ثانية (doneAt محلي)
//   idle      → مفيش دور شغال

/** الحد الأدنى من شكل الرسالة اللي بيحتاجه الاستنباط (UiMessage بيحققه تركيبيًا) */
export interface PetMessageLike {
  role: string;
  status: string;
  toolEvents?: readonly { status: string }[];
  doneAt?: string;
}

export interface DerivePetStateOptions {
  /** المستخدم offline؟ (navigator.onLine === false) — افتراضي true */
  online?: boolean;
  /** فيه تشغيل صوتي لرسالة شغال دلوقتي؟ */
  speaking?: boolean;
  /** لحظة القياس (اختبارات) — افتراضي الآن */
  now?: number;
}

/** نافذة «خلص!» — آخر دقيقة بعد انتهاء رد حقيقي */
export const PET_HAPPY_WINDOW_MS = 60_000;

export function derivePetState(
  messages: readonly PetMessageLike[],
  petEnabled: boolean,
  opts: DerivePetStateOptions = {}
): PetRuntimeState {
  // ١) النوم: البتكس متعطل من الإعدادات أو المستخدم offline
  if (!petEnabled) return "sleeping";
  if (opts.online === false) return "sleeping";
  // ٢) بيتكلم: التشغيل الصوتي لرسالة شغال
  if (opts.speaking) return "speaking";

  // آخر رسالة assistant من الأسفل (نفس ترتيب العرض)
  let last: PetMessageLike | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === "assistant") {
      last = m;
      break;
    }
  }
  if (!last) return "idle";

  // ٣) غلطة: آخر رد فشل
  if (last.status === "failed") return "error";
  // ٤) انتظار: wait_continue V30 — المهمة شغالة في الخلفية
  if (last.status === "waiting") return "waiting";
  // ٥/٦) شغال أو بيفكر: الدور شغال — أداة running → شغال، غير كده بيفكر
  if (last.status === "streaming") {
    const tools = last.toolEvents ?? [];
    for (const t of tools) {
      if (t && t.status === "running") return "working";
    }
    return "thinking";
  }
  // ٧) خلص: آخر رد خلص done خلال آخر ٦٠ ثانية (doneAt بيتسجل محليًا
  // من SSE لما الرد يخلص فعلاً — الرسايل التاريخية ملهاش doneAt)
  if (last.status === "done") {
    if (last.doneAt) {
      const now = opts.now ?? Date.now();
      const doneAt = Date.parse(last.doneAt);
      if (Number.isFinite(doneAt) && now - doneAt <= PET_HAPPY_WINDOW_MS) return "happy";
    }
    return "idle";
  }
  // cancelled أو أي حالة تانية → مفيش دور شغال
  return "idle";
}

/** الحالات اللي ليها صوت بتكس (انتقالات الصوت — نقطة ٤٢) */
export const PET_SOUND_STATES: readonly PetRuntimeState[] = ["working", "waiting", "happy", "error"];
