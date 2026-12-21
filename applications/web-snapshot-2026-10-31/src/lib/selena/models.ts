// ═══════════════════════════════════════════════════════════════════
// تشكيلة الموديلات (أمر المالك) — متاحة للناس اللي دافعة
// في الشات العادي وفي المهام
// ═══════════════════════════════════════════════════════════════════
import type { RosterModel } from "./types";

export const FREE_PLANS = new Set(["free", ""]);

export function isPaying(plan: string | null | undefined): boolean {
  return !!plan && !FREE_PLANS.has(plan);
}

export const MODEL_ROSTER: RosterModel[] = [
  {
    id: "",
    key: "default",
    name: "سيلينا · تدوير ذكي",
    provider: "التوجيه التلقائي",
    contextWindow: "١M",
    inputCost: "—",
    outputCost: "—",
    roleAr: "التدوير الذكي — بيختار أسرع موديل متاح لوحده (شغال للجميع)",
    must: false,
    badge: null,
    paidOnly: false,
  },
  {
    id: "nousresearch/hermes-3-llama-3.1-70b",
    key: "hermes",
    name: "Hermes 3 70B",
    provider: "OpenRouter",
    contextWindow: "131K",
    inputCost: "$0.70/M",
    outputCost: "$0.70/M",
    roleAr: "قائد المهام البرمجية — بلا سياسات رفض",
    must: true,
    badge: null,
    paidOnly: true,
  },
  {
    id: "deepseek/deepseek-v4-flash-0731",
    key: "deepseek",
    name: "DeepSeek V4 Flash",
    provider: "OpenRouter",
    contextWindow: "1.31M",
    inputCost: "$0.04/M",
    outputCost: "$0.64/M",
    roleAr: "الأسرع والأوفر — تنفيذ فوري",
    must: true,
    badge: null,
    paidOnly: true,
  },
  {
    id: "qwen/qwen3.5-plus-02-15",
    key: "qwen",
    name: "Qwen3.5 Plus",
    provider: "OpenRouter",
    contextWindow: "1M",
    inputCost: "$0.26/M",
    outputCost: "$1.56/M",
    roleAr: "قائد تحليل الملفات — Vision + مليون رمز",
    must: false,
    badge: null,
    paidOnly: true,
  },
  {
    id: "meta/muse-spark-1.3-contributor",
    key: "muse",
    name: "Muse Spark 1.3",
    provider: "OpenRouter",
    contextWindow: "1M",
    inputCost: "$0.10/M",
    outputCost: "$0.20/M",
    roleAr: "«يونس 1.3» — السعر المتضرب",
    must: false,
    badge: "back",
    paidOnly: true,
  },
  {
    id: "typesafe/jev",
    key: "jev",
    name: "Jev — System One",
    provider: "TypeSafe AI",
    contextWindow: "قرارات",
    inputCost: "$0.042/M",
    outputCost: "مجاني",
    roleAr: "أخصائي القرارات — ردود مطبوعة بثقة ويبرير (شغال)",
    must: false,
    badge: "new",
    paidOnly: true,
  },
];

export function modelByKey(key: string): RosterModel | undefined {
  return MODEL_ROSTER.find((m) => m.key === key);
}

export function allowedModels(plan: string): RosterModel[] {
  return MODEL_ROSTER.filter((m) => !m.paidOnly || isPaying(plan));
}

// محركات المهام الحقيقية (سوارم المنصة) — «صفحة تقليدية» زي ما المالك طلب
export const TASK_ENGINES = [
  {
    id: "swarm",
    labelAr: "سوارم",
    icon: "🐝",
    descriptionAr: "فريق وكلاء متوازي + دمج نتائج — للمهام الكبيرة",
  },
  {
    id: "sequential",
    labelAr: "توالي",
    icon: "🪜",
    descriptionAr: "مراحل متتابعة كل واحدة بتبني على اللي قبلها",
  },
  {
    id: "legacy",
    labelAr: "وكيل",
    icon: "🤖",
    descriptionAr: "وكيل واحد بينفذ المهمة بأدوات حقيقية",
  },
  {
    id: "file",
    labelAr: "ملفات",
    icon: "📁",
    descriptionAr: "فهرسة الملفات + استرجاع + تحليل + امتحانات",
  },
] as const;
