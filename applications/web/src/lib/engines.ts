// Selena engine registry + smart routing (التدوير الذكي)
// NOTE: engines are abstracted capability tiers. Real model identities are
// NEVER exposed to end users — the UI only shows friendly tier names, and
// chat messages never mention which engine/model answered.

export type EngineId = "auto" | "fast" | "balanced" | "deep" | "image";
export type ReplyMode = "auto" | "fast" | "deep";

export const ENGINES: {
  id: EngineId;
  label: string;
  description: string;
}[] = [
  {
    id: "auto",
    label: "تلقائي",
    description: "التدوير الذكي يختار المحرك الأنسب لكل رسالة",
  },
  {
    id: "fast",
    label: "المحرك السريع",
    description: "ردود فورية للمهام اليومية والأسئلة البسيطة",
  },
  {
    id: "balanced",
    label: "المحرك المتوازن",
    description: "توازن بين السرعة والعمق في التحليل",
  },
  {
    id: "deep",
    label: "المحرك العميق",
    description: "تحليل معمّق وأجوبة مركّزة للمسائل المعقدة",
  },
  {
    id: "image",
    label: "محرك الصور",
    description: "لتوليد الصور والتصاميم الإبداعية",
  },
];

export const MODES: { id: ReplyMode; label: string; hint: string }[] = [
  { id: "auto", label: "تلقائي", hint: "يقرر بنفسه حسب سؤالك" },
  { id: "fast", label: "سريع", hint: "أسرع رد ممكن" },
  { id: "deep", label: "عميق", hint: "تفكير متعمق قبل الرد" },
];

// --- Smart routing heuristics (fixed: was effectively disabled before) ---
const DEEP_SIGNALS = [
  "حلل", "حلّل", "تحليل", "قارن", "مقارنة", "استراتيجية", "خطط", "خطة",
  "بحث", "ابحث", "دراسة", "اشرح بالتفصيل", "لماذا", "كيف يمكن",
  "برمجة", "كود", "خطأ", "مشكلة", "صمم", "نظام",
];

const IMAGE_SIGNALS = [
  "صورة", "صور", "ارسم", "رسم", "تصميم", "لوحة", "شعار", "لوجو", "بوستر",
];

const TASK_SIGNALS = [
  "اعمل", "أعمل", "نفذ", "نفّذ", "أنشئ", "انشئ", "اكتب لي", "جهز", "جهّز",
  "لخص لي", "ابني", "أنشئ لي", "ساعدني في مهمة", "مهمة", "task",
];

export function routeEngine(
  message: string,
  pinned: EngineId
): { engine: EngineId; reason: string } {
  if (pinned !== "auto") {
    return { engine: pinned, reason: "pinned" };
  }
  const text = message.toLowerCase();
  const length = message.trim().length;

  if (IMAGE_SIGNALS.some((s) => text.includes(s))) {
    return { engine: "image", reason: "image-intent" };
  }
  if (
    DEEP_SIGNALS.some((s) => text.includes(s)) ||
    length > 280
  ) {
    return { engine: "deep", reason: "complex-intent" };
  }
  if (length < 60) {
    return { engine: "fast", reason: "simple-intent" };
  }
  return { engine: "balanced", reason: "balanced-intent" };
}

export function looksLikeTask(message: string): boolean {
  const text = message.toLowerCase();
  return TASK_SIGNALS.some((s) => text.includes(s));
}

export function engineLabel(id: string | null | undefined): string {
  return ENGINES.find((e) => e.id === id)?.label ?? "تلقائي";
}
