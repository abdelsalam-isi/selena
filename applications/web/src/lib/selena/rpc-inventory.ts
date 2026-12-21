// ═══════════════════════════════════════════════════════════════════
// RPC Inventory النهائي (أمر المالك نقطة ٢٦/٢٧) — حسم الأرقام:
//
//   • 223 documented  = ميثودز بوابة هيرمس (WS JSON-RPC) في دليل
//     الإنتاج (report-pdf/selena-hermes-guide.pdf) — كلها على بوابة
//     الإنتاج، والوكيل بيوصلها من خلال rpc_call (تمرير حقيقي).
//   • 41 internal     = الميثودز المسجلة في سجل سيلينا (rpc-registry)
//     — دي اللي الواجهة بتعرضها في صفحة المميزات وتقدر تشغلها.
//     (AUDIT-B: كان الرقم 39 قبل إضافة subagent.interrupt/steer
//     الغائبين من الجرد رغم وجودهما في السجل.)
//   • 223 documented  = رقم موثق من جرد 2026-09-27 فقط — لم يُعاد
//     التحقق منه في هذا التمرير (SSH للمضيف تعذر عبر البروكسي) فلا
//     يُعامل كعدّ حي.
//   • "82 capabilities" = الأرقام دي كانت مجموع (٣٩ ميثود × قدرة
//     الواجهة + الأدوات) في تقرير قديم — ملغية رسميًا هنا.
//   • "211 dormant"   = 223 − 12 (الميثودز اللي سيلينا كانت بتستخدمها
//     وقت التقرير القديم) — دلوقتي الوصول ليها كله متاح عبر rpc_call.
//
// حالة كل ميثود (تصنيف صادق من تنفيذه الفعلي):
//   REAL_LOCAL  = تنفيذ حقيقي محلي (DB/ملفات/مزود LLM) — متحقق
//   REAL_PROD   = تمرير حقيقي لبوابة الإنتاج (في السندبوكس: معاينة أمينة)
//   WRAPPER     = غلاف تمرير رفيع (بدون منطق خاص)
// ═══════════════════════════════════════════════════════════════════

export type RpcStatus = "REAL_LOCAL" | "REAL_PROD" | "WRAPPER";

export interface RpcInventoryEntry {
  name: string;
  status: RpcStatus;
  statusNoteAr: string;
  uiBacked: boolean; // صفحة المميزات (زر شغّلها) أو صفحة مخصوصة
  agentCallable: boolean; // من أدوات الوكيل (rpc_call)
  sandboxTested: boolean; // متحقق فعليًا في السندبوكس (V27/V28)
}

/** الحالات — مبنيّة على قراءة التنفيذ الفعلي في rpc-registry.ts */
export const RPC_INVENTORY: RpcInventoryEntry[] = [
  { name: "rpc.discover", status: "REAL_LOCAL", statusNoteAr: "كتالوج حي من السجل الفعلي", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "chat.send", status: "REAL_LOCAL", statusNoteAr: "حلقة وكيل حقيقية + أدوات + حفظ DB", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "conversations.list", status: "REAL_LOCAL", statusNoteAr: "قراءة حقيقية من Prisma", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "models.list", status: "REAL_LOCAL", statusNoteAr: "تشكيلة الموديلات الفعلية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "search.web", status: "REAL_LOCAL", statusNoteAr: "بحث إنترنت حقيقي", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "web.read", status: "REAL_LOCAL", statusNoteAr: "قراءة صفحات حقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "image.generate", status: "REAL_LOCAL", statusNoteAr: "مزود صور حقيقي + حفظ في مكتبة المستخدم + مرفق رسالة (V28)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "vision.describe", status: "REAL_LOCAL", statusNoteAr: "تحليل صور حقيقي بالرؤية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "tts.speak", status: "REAL_LOCAL", statusNoteAr: "نطق حقيقي (OpenRouter/Gemini) بصوت المستخدم", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "asr.transcribe", status: "REAL_LOCAL", statusNoteAr: "تفريغ صوتي حقيقي", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "library.list", status: "REAL_LOCAL", statusNoteAr: "مكتبة المستخدم بعزل الملكية (صفحة المكتبة)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "settings.get", status: "REAL_LOCAL", statusNoteAr: "إعدادات حقيقية من DB", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "tasks.create", status: "REAL_LOCAL", statusNoteAr: "مهام سوارم حقيقية (محرك المهام)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "tasks.list", status: "REAL_LOCAL", statusNoteAr: "قائمة المهام الحقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "tasks.status", status: "REAL_LOCAL", statusNoteAr: "حالة حقيقية من DB", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "insights.get", status: "REAL_LOCAL", statusNoteAr: "إحصاءات DB حقيقية (متحقق: محادثات/رسائل)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "session.usage", status: "REAL_LOCAL", statusNoteAr: "أرقام استخدام حقيقية (متحقق V27)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "session.context_breakdown", status: "REAL_LOCAL", statusNoteAr: "تقسيم سياق حقيقي بالتوكنات", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "session.branch", status: "REAL_LOCAL", statusNoteAr: "تفريع جلسة فعلي في DB (متحقق V27)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "session.undo", status: "REAL_LOCAL", statusNoteAr: "تراجع فعلي (حذف رسائل الدور)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "session.compress", status: "REAL_LOCAL", statusNoteAr: "ضغط فعلي (ملخص دوّار محفوظ)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "pdf.attach", status: "REAL_LOCAL", statusNoteAr: "إرفاق PDF نص أولاً (pdftotext) + عرض الصفحات الممسوحة فقط كصور", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "file.attach", status: "REAL_LOCAL", statusNoteAr: "مرفقات حقيقية + filesystem المستخدم (V28)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "jev.decide", status: "REAL_LOCAL", statusNoteAr: "قرار حقيقي بنموذج + حفظ سجل", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "billing.plans", status: "REAL_LOCAL", statusNoteAr: "باقات حقيقية + حالة الاشتراك", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "platform.pages", status: "REAL_LOCAL", statusNoteAr: "كتالوج صفحات المنصة الفعلي", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "platform.capabilities", status: "REAL_LOCAL", statusNoteAr: "اكتشاف القدرات الحي", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "admin.hermes_update", status: "REAL_LOCAL", statusNoteAr: "تحديث إعدادات حقيقية (أدمن)", uiBacked: true, agentCallable: false, sandboxTested: true },
  { name: "command.dispatch", status: "REAL_LOCAL", statusNoteAr: "تنفيذ أوامر موجهة حقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  // ── تمرير بوابة الإنتاج (حقيقية على الإنتاج · معاينة أمينة في السندبوكس) ──
  { name: "platform.call", status: "REAL_PROD", statusNoteAr: "تمرير حقيقي لبوابة الإنتاج (gatewayCall)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "platform.rpc", status: "WRAPPER", statusNoteAr: "غلاف تمرير للـJSON-RPC على بوابة الإنتاج — طبقة اتصال بس", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "pet.gallery", status: "REAL_PROD", statusNoteAr: "بوابة هيرمس الحقيقية (معاينة أمينة)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "pet.select", status: "REAL_PROD", statusNoteAr: "بوابة هيرمس الحقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "pet.rename", status: "REAL_PROD", statusNoteAr: "بوابة هيرمس الحقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "pet.scale", status: "REAL_PROD", statusNoteAr: "بوابة هيرمس الحقيقية", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "vault.list", status: "REAL_PROD", statusNoteAr: "بوابة الإنتاج (معاينة أمينة بدون مفاتيح)", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "groups.list", status: "REAL_PROD", statusNoteAr: "بوابة الإنتاج", uiBacked: true, agentCallable: true, sandboxTested: true },
  { name: "subagent.list", status: "REAL_PROD", statusNoteAr: "بوابة الإنتاج", uiBacked: true, agentCallable: true, sandboxTested: true },
  // AUDIT-B (2026-10-31): هذان الميثودان كانا مسجلين في RPC_REGISTRY
  // (41) لكنهما غائبان من هذا الجرد (39) — أُضيفا هنا ليتطابق الجرد
  // مع السجل. القناة: WS الدور الحي فقط (live-turn ownership في
  // methods_subagents.py) وليس جسر hermesRpc العام؛ لذلك
  // agentCallable=false (الوكيل لا يناديهما عبر rpc_call العام) و
  // sandboxTested=false (لا دليل سندبوكس لهما في هذا التمرير — لم
  // تُنسخ قيمة true من الجيران).
  { name: "subagent.interrupt", status: "REAL_PROD", statusNoteAr: "WS الدور الحي فقط — إيقاف تعاوني لوكيل فرعي (بطاقة التفويض)", uiBacked: true, agentCallable: false, sandboxTested: false },
  { name: "subagent.steer", status: "REAL_PROD", statusNoteAr: "WS الدور الحي فقط — توجيه وكيل فرعي (بطاقة التفويض)", uiBacked: true, agentCallable: false, sandboxTested: false },
  { name: "rollback.list", status: "REAL_PROD", statusNoteAr: "بوابة الإنتاج", uiBacked: true, agentCallable: true, sandboxTested: true },
];

export interface RpcInventorySummary {
  documentedPlatform: number; // 223 — بوابة هيرمس (الدليل)
  internalRegistered: number; // 41 — سجل سيلينا (بعد AUDIT-B)
  implementedRealLocal: number;
  implementedRealProd: number;
  wrappers: number;
  uiBacked: number;
  agentCallable: number;
  sandboxTested: number;
  deprecated: number;
  notesAr: string[];
}

export function rpcInventorySummary(): RpcInventorySummary {
  const realLocal = RPC_INVENTORY.filter((m) => m.status === "REAL_LOCAL").length;
  const realProd = RPC_INVENTORY.filter((m) => m.status === "REAL_PROD").length;
  const wrappers = RPC_INVENTORY.filter((m) => m.status === "WRAPPER").length;
  return {
    documentedPlatform: 223,
    internalRegistered: RPC_INVENTORY.length,
    implementedRealLocal: realLocal,
    implementedRealProd: realProd,
    wrappers,
    uiBacked: RPC_INVENTORY.filter((m) => m.uiBacked).length,
    agentCallable: RPC_INVENTORY.filter((m) => m.agentCallable).length,
    sandboxTested: RPC_INVENTORY.filter((m) => m.sandboxTested).length,
    deprecated: 0,
    notesAr: [
      "223 documented = ميثودز بوابة هيرمس في دليل الإنتاج — كلها قابلة للنداء من الوكيل عبر rpc_call (تمرير حقيقي للإنتاج).",
      "41 internal = سجل سيلينا الداخلي (صفحة المميزات تعرضها وتشغلها فعليًا) — بعد إضافة subagent.interrupt/steer في AUDIT-B.",
      "الأرقام القديمة (27/41/82/211) كانت من تقارير مراحل مختلفة — الملغي رسميًا: 82 كانت مجموع قدرات قديم، و211 كانت (223−12) وقت ما كانت سيلينا بتستخدم 12 بس.",
      "مفيش ميثود داخلي DEPRECATED — والـWRAPPERS معلّمة بصراحة (platform.rpc = طبقة اتصال).",
    ],
  };
}
