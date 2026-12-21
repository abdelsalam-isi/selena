// TRACK-1-FIX — إخفاء أسماء الموديلات عن غير السوبر أدمن.
//
// القاعدة (نفس قاعدة المسار الأصلي): السوبر أدمن فقط يرى أسماء
// الموديلات/المزودين الحقيقية؛ أي مستخدم آخر يرى «سيلينا» فقط.
// دوال نقية بلا أي اعتماد على React أو المتجر — عشان تتختبر وحدةً
// مباشرةً (bun test) وتُستخدم من أي صفحة بنفس السلوك.

/** الاسم المعروض لغير المالك بدل أي اسم موديل/مزود حقيقي. */
export const SELENA_DISPLAY_NAME = "سيلينا";

/**
 * اسم موديل/مزود واحد للعرض: الحقيقي للمالك، «سيلينا» لغيره.
 * القيمة الفارغة عند المالك تظهر «—» (فراغ صادق، مش اسم موديل).
 */
export function visibleModelName(
  model: string | null | undefined,
  isOwner: boolean
): string {
  if (!isOwner) return SELENA_DISPLAY_NAME;
  return typeof model === "string" && model.trim() ? model.trim() : "—";
}

/** صف واحد في جدول توزيع الاستهلاك بالموديل. */
export interface UsageModelRow {
  model: string;
  tokens: number;
  cost: number;
  calls: number;
}

/**
 * صفوف توزيع الاستهلاك للعرض: المالك يراها كما هي (صف لكل موديل)؛
 * غير المالك يرى صفًا واحدًا مجمّعًا باسم «سيلينا» بنفس الإجماليات
 * (التوكنز والتكلفة والنداءات محفوظة كاملةً — المخفي هو الاسم فقط).
 */
export function visibleUsageModels(
  models: UsageModelRow[],
  isOwner: boolean
): UsageModelRow[] {
  if (isOwner) return models;
  if (models.length === 0) return [];
  return [
    {
      model: SELENA_DISPLAY_NAME,
      tokens: models.reduce((a, m) => a + m.tokens, 0),
      cost: models.reduce((a, m) => a + m.cost, 0),
      calls: models.reduce((a, m) => a + m.calls, 0),
    },
  ];
}
