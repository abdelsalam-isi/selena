// ═══════════════════════════════════════════════════════════════════
// كتالوج صفحات المنصة — بيانات صافية (تُستخدم من العميل والسيرفر معًا:
// القايمة الجانبيه بتعرضها وrpc-registry بيصدّرها في platform.pages).
// مفيش أي استيراد سيرفر هنا — ده شرط عشان الكلاينت يشيلها.
// ═══════════════════════════════════════════════════════════════════

// ---------- platform pages catalog (أزرار الباك-إند في القائمة الجانبية) ----------
export type PageKind = "backend" | "static" | "local";
export interface PlatformPage {
  id: string;
  labelAr: string;
  icon: string;
  group: "user" | "admin";
  kind: PageKind;
  backend?: { service: string; path: string; method: string };
  localAction?: string;
}

const userPage = (id: string, labelAr: string, icon: string, backend: { service: string; path: string; method: string }): PlatformPage =>
  ({ id, labelAr, icon, group: "user", kind: "backend", backend });
const adminPage = (id: string, labelAr: string, icon: string, backend: { service: string; path: string; method: string }): PlatformPage =>
  ({ id, labelAr, icon, group: "admin", kind: "backend", backend });

export const PLATFORM_PAGES: PlatformPage[] = [
  // ─── صفحات النظام الجديدة (فرونت حقيقي — أمر المالك) ───
  { id: "pets", labelAr: "الحيوان الأليف", icon: "🐾", group: "user", kind: "local", localAction: "page:pets" },
  { id: "subscriptions", labelAr: "الاشتراكات", icon: "💳", group: "user", kind: "local", localAction: "page:subscriptions" },
  // v25 — الهوية البصرية الكاملة (أمر المالك 2026-10-20): لوحة الهوية
  // (١٣ نسخة شعار + الألوان + الخطوط + الوردمارك + قواعد الاستخدام)
  { id: "brand-identity", labelAr: "الهوية البصرية", icon: "🎨", group: "user", kind: "local", localAction: "page:brand-identity" },
  // API-SERVER (2026-10-17) — سيلينا كمنصة: مفاتيح الـAPI للمنتجات الخارجية
  { id: "developer", labelAr: "المطوّرون · API", icon: "🧩", group: "user", kind: "local", localAction: "page:developer" },
  // V28 — ربط الحسابات + المهام المجدولة + الساندبوكس (صفحات المستخدم الحقيقية)
  { id: "integrations", labelAr: "ربط الحسابات", icon: "🔌", group: "user", kind: "local", localAction: "page:integrations" },
  { id: "scheduled", labelAr: "المهام المجدولة", icon: "⏰", group: "user", kind: "local", localAction: "page:scheduled" },
  { id: "sandbox", labelAr: "الساندبوكس", icon: "🐳", group: "user", kind: "local", localAction: "page:sandbox" },
  // SURVEY-2026-11-04 — صندوق الاستطلاعات (إدارة) + ردود فريق سيلينا (مستخدم)
  { id: "survey-inbox", labelAr: "صندوق الاستطلاعات", icon: "📋", group: "admin", kind: "local", localAction: "page:survey-inbox" },
  { id: "survey-replies", labelAr: "ردود فريق سيلينا", icon: "💬", group: "user", kind: "local", localAction: "page:survey-replies" },
  // V29 — بانى الجدول الرياضي (نقاط 58-64): تابات أيام + بنك تمارين seed
  { id: "workout", labelAr: "بانى الجدول", icon: "🏋️", group: "user", kind: "local", localAction: "page:workout" },
  userPage("abdelsalam", "يمنى · مديرة المهام", "🌸", { service: "dashboard", path: "/api/abdelsalam/config", method: "GET" }),
  userPage("account", "الحساب", "🔒", { service: "dashboard", path: "/api/auth/me", method: "GET" }),
  // WA-LINK-USER (2026-11-08): القنوات صفحة مستخدم (كل مستخدم بيربط
  // واتسابه/تليجرامه بنفسه) — القايمة بتقرأ رموز المستخدم نفسه بس من
  // GET /api/channels/link-codes، فالتسجيل هنا userPage مش adminPage.
  // قايمة الأدمن الكاملة لسه موجودة في /api/admin/channels/link-codes.
  userPage("channels-link", "القنوات", "📡", { service: "dashboard", path: "/api/channels/link-codes", method: "GET" }),
  adminPage("local-models", "الموديلات المحلية", "💻", { service: "dashboard", path: "/api/local-models/status", method: "GET" }),
  // FINANCE-2026-10-05 (أمر المالك): الأرباح والخسارة — الداخل/الخارج
  adminPage("finance", "المالية", "💰", { service: "dashboard", path: "/api/admin/analytics", method: "GET" }),
  userPage("connections", "الوصلات", "🔌", { service: "dashboard", path: "/api/providers/custom-endpoints", method: "GET" }),
  userPage("credits", "الحساب والاستهلاك", "👤", { service: "dashboard", path: "/api/account/usage", method: "GET" }),
  userPage("features", "المميزات", "⭐", { service: "dashboard", path: "/api/announcements", method: "GET" }),
  userPage("kanban", "كانبان", "📋", { service: "swarm", path: "/api/work/tasks", method: "GET" }),
  userPage("learning", "التعلم والقدرات", "🧠", { service: "dashboard", path: "/api/account-memory", method: "GET" }),
  userPage("memory", "الذاكرة", "🧠", { service: "dashboard", path: "/api/abdelsalam/memory/stats", method: "GET" }),
  // Phase 2 (Selena like Muse): تبويب الأهداف — صفحة محلية تعرض GOALS.md.
  { id: "goals", labelAr: "الأهداف", icon: "🎯", group: "user", kind: "local", localAction: "page:goals" },
  userPage("models", "الموديلات", "✨", { service: "dashboard", path: "/api/model/options", method: "GET" }),
  userPage("myfiles", "ملفاتي", "📁", { service: "dashboard", path: "/api/studio/list", method: "GET" }),
  // T2-BUILD-SESSIONS — جلسات هيرمس الحقيقية للمستخدم (قائمة/تفاصيل/
  // رسائل + أفعال فتح/تسمية/أرشفة/تثبيت/حذف عبر routes سيلينا)
  userPage("my-sessions", "جلساتي", "🗂", { service: "dashboard", path: "/api/sessions", method: "GET" }),
  // ENRICH-2026-10-05 — صفحات هيرمس اللي مكانت في سيلينا (أمر المالك: إندبوينت + صفحة + سايدبار)
  userPage("workspaces", "مساحات العمل", "🗂️", { service: "dashboard", path: "/api/chat/workspaces", method: "GET" }),
  { id: "search-center", labelAr: "مركز البحث", icon: "🔎", group: "user", kind: "local", localAction: "page:search-center" },
  // AUDIT-FRONTEND (2026-10-31): سطح اكتشاف للمستخدم — قدرات حقيقية
  // من /selena/api/capabilities + تجربة في الشات، بلا مصطلحات RPC/MCP.
  { id: "discover", labelAr: "اكتشف قدرات سيلينا", icon: "🧭", group: "user", kind: "local", localAction: "page:discover" },
  // PHASE2-HUB: مركز القدرات — تجميع الكتالوج الحي (إضافات/MCP/مهارات/
  // قدرات) مع بحث وترقيم من الخادم؛ اكتشاف فقط، لا بديل عن الصفحات.
  { id: "capability-center", labelAr: "مركز القدرات", icon: "🔭", group: "user", kind: "local", localAction: "page:capability-center" },
  // BOTS-ROOM MVP — custom bots + Selena-side agents room (real pages,
  // real APIs; the Hermes groups page stays admin-only and untouched).
  { id: "bots", labelAr: "بوتاتي", icon: "🤖", group: "user", kind: "local", localAction: "page:bots" },
  { id: "agents-room", labelAr: "غرفة الوكلاء", icon: "💬", group: "user", kind: "local", localAction: "page:agents-room" },
  // V2-BUILD — أدوات الجلسة (user/local): باك-إندها RPC محلي حقيقي، لا بوابة هرمس
  { id: "session-tools", labelAr: "أدوات الجلسة", icon: "🧰", group: "user", kind: "local", localAction: "page:session-tools" },
  // V2-BUILD — فيديوهات الشرح (user/local): باك-إندها مسارات سيلينا
  // المحلية + video-forge من السيرفر فقط — لا مسار forge للعميل.
  { id: "video-lectures", labelAr: "فيديوهات الشرح", icon: "🎬", group: "user", kind: "local", localAction: "page:video-lectures" },
  // LAST100-FIX-1 (2026-10-31) — إعادة تصنيف جذرية: groups.list
  // مرفوضة للمستخدم العادي من عقد هيرمس نفسه (guard_rpc في
  // tui_gateway/selena_isolation.py يرفض أي ميثود خارج allowlist
  // المستخدمين العاديين، والملف لا يحتوي groups أصلًا؛ الأدمن فقط
  // يتجاوز الحارس). التحقق الحي 2026-10-31 أثبت الرفض: POST
  // /selena/api/rpc {"method":"groups.list"} بدور user → HTTP 400
  // {"code":-32000,"message":"method not allowed"}. لذلك الصفحة
  // هنا admin/local — لا تظهر في قسم المستخدم بالسايدبار ولا يفتحها
  // الـregistry لغير الأدمن (حارس group في page-registry)، ولا يُخترع
  // لها ميثود هيرمس ولا يُتجاوز الـallowlist ولا تُعرض بيانات وهمية.
  { id: "groups", labelAr: "الغرف الجماعية", icon: "👥", group: "admin", kind: "local", localAction: "page:groups" },
  { id: "reader", labelAr: "القارئ", icon: "📖", group: "user", kind: "local", localAction: "page:reader" },
  { id: "vision-lab", labelAr: "تحليل الصور", icon: "👁", group: "user", kind: "local", localAction: "page:vision-lab" },
  { id: "voice-lab", labelAr: "معمل الصوت", icon: "🔊", group: "user", kind: "local", localAction: "page:voice-lab" },
  { id: "jev-lab", labelAr: "مختبر القرارات", icon: "🎯", group: "user", kind: "local", localAction: "page:jev-lab" },
  { id: "tasks-monitor", labelAr: "المهام الحية", icon: "📡", group: "user", kind: "local", localAction: "page:tasks-monitor" },
  { id: "settings-hub", labelAr: "الإعدادات", icon: "⚙️", group: "user", kind: "local", localAction: "settings" },
  userPage("skills", "المهارات", "🎯", { service: "dashboard", path: "/api/skills", method: "GET" }),
  userPage("status", "حالة المنصة", "📊", { service: "dashboard", path: "/api/status", method: "GET" }),
  // PARITY-B4 (§2 — أمر المالك): «استوديو الوسائط» اتشال من التنقل —
  // Studio مش جزء من المنتج. قدرات الوسائط نفسها (توليد صور/فيديو/صوت)
  // لسه متاحة من الشات نفسه (أدوات الوكيلة الحقيقية) — مش منتج منفصل.
  // V2-BUILD: الثيمات كانت تشير لمسار أدمن (global-theme) بينما المكوّن
  // يقرأ/يكتب إعدادات المستخدم المحلية GET/PATCH /selena/api/settings —
  // التصحيح: local بدل مسار أدمن مضلّل.
  { id: "themes", labelAr: "الثيمات", icon: "🎨", group: "user", kind: "local", localAction: "page:themes" },
  userPage("topup", "شحن الرصيد", "🪙", { service: "billing", path: "/credit-packages", method: "GET" }),
  userPage("webagent", "المهام الخارجية", "🌐", { service: "dashboard", path: "/api/webagent/tasks", method: "GET" }),
  { id: "admin-hub", labelAr: "إعدادات الأدمن", icon: "🛡", group: "admin", kind: "local", localAction: "page:admin-hub" },
  // B5-PATCH (٥) — إظهار الصفحات للمستخدمين (سوبر أدمن): تحكم رؤية
  // صفحات المنصة — مخفي = للمستخدمين العاديين مختفي ومن الراوت مرفوض،
  // وللسوبر أدمن لسه متاح. مصدر واحد: Setting(pages.visibility).
  { id: "show-pages", labelAr: "إظهار الصفحات", icon: "👁", group: "admin", kind: "local", localAction: "page:show-pages" },
  // V29 — جرد القدرات بأرقام موثقة المصدر (أمر المالك نقطة ٢٣ — أدمن بس)
  { id: "capability-audit", labelAr: "جرد القدرات", icon: "📊", group: "admin", kind: "local", localAction: "page:capability-audit" },
  // ISO-LOGIN (2026-10-05) — محرر شروط الاستخدام (سوبر أدمن): النص اللي
  // بيتعرض في نافذة الموافقة على صفحة الدخول — Setting(legal.termsAr).
  { id: "terms-admin", labelAr: "شروط الاستخدام", icon: "📜", group: "admin", kind: "local", localAction: "page:terms-admin" },
  // PRODUCT-2026-10-31 (مراجعة منتج، ملحق 4/1): about-admin كان مسجلًا في
  // page-registry فقط بلا مدخل كتالوج — لا يظهر في القائمة ولا في
  // «إظهار الصفحات» ولا يصل إليه أي زر/رابط، فكان يتيمًا. إضافته هنا
  // (admin/local) تجعله يظهر في قسم الإدارة وتديره show-pages، دون
  // تغيير دوره: حارس registry يمنعه عن غير الأدمن، وحفظ النص يبقى
  // سوبر أدمن على مستوى الراوت (انظر المقترح P-ABOUT في التقرير).
  { id: "about-admin", labelAr: "سيلينا بتعمل إيه؟", icon: "ℹ️", group: "admin", kind: "local", localAction: "page:about-admin" },
  adminPage("overview", "نظرة عامة", "📈", { service: "dashboard", path: "/api/admin/analytics?days=7", method: "GET" }),
  // B6P6 — طلبات الربط: إدارة pairing الحقيقية من هيرمس (موافقة/إلغاء/مسح)
  adminPage("pairing", "طلبات الربط", "🔐", { service: "dashboard", path: "/api/pairing", method: "GET" }),
  adminPage("analytics", "التحليلات", "📊", { service: "dashboard", path: "/api/analytics/usage", method: "GET" }),
  adminPage("allchats", "كل الشاتات", "💬", { service: "dashboard", path: "/api/sessions", method: "GET" }),
  adminPage("audio", "الصوت", "🔊", { service: "dashboard", path: "/api/audio/voices/grouped", method: "GET" }),
  adminPage("audit", "التدقيق والأمان", "🧾", { service: "dashboard", path: "/api/admin/audit", method: "GET" }),
  adminPage("channels", "قنوات الأدمن", "📡", { service: "dashboard", path: "/api/admin/channels/whatsapp", method: "GET" }),
  adminPage("config", "الإعدادات العامة", "🎛️", { service: "dashboard", path: "/api/admin/system", method: "GET" }),
  // PRODUCT-2026-10-31: كان الاسم مطابقًا تمامًا لصفحة المستخدم
  // scheduled («المهام المجدولة») فيظهر للأدمن مرتين بنفس الاسم —
  // تمييز النسخة الإدارية (وظائف نظام هرمس) دون تغيير مسارها.
  adminPage("cron", "المهام المجدولة (نظام)", "⏰", { service: "dashboard", path: "/api/cron/jobs?profile=all", method: "GET" }),
  { id: "docs", labelAr: "الدليل", icon: "📚", group: "user", kind: "local", localAction: "page:docs" },
  adminPage("engine-room", "غرفة المحركات", "🚂", { service: "swarm", path: "/api/work/config", method: "GET" }),
  adminPage("engines-admin", "محركات المنصة", "🚂", { service: "dashboard", path: "/api/admin/engines", method: "GET" }),
  // PRODUCT-2026-10-31: أيقونة 🔌 كانت تتكرر في integrations/
  // connections/env — 🔑 تعبّر عن المفاتيح وتميّز الصفحة في القائمة.
  adminPage("env", "المزودون والمفاتيح", "🔑", { service: "dashboard", path: "/api/admin/provider-keys", method: "GET" }),
  // PRODUCT-2026-10-31: تمييزًا عن «ملفاتي» (myfiles) للمستخدم —
  // هذه مدير ملفات المنصة/مساحة هرمس للأدمن (نفس العنوان الفرعي للصفحة).
  adminPage("files", "ملفات المنصة", "🗂", { service: "dashboard", path: "/api/files", method: "GET" }),
  adminPage("git", "Git/المراجعة", "🌿", { service: "dashboard", path: "/api/profiles/projects/tree", method: "GET" }),
  adminPage("github", "GitHub", "🐙", { service: "billing", path: "/gh/contents", method: "GET" }),
  // B7P1 (20261002): الوضع الحي ميزة مستخدم فعلية (السايدبار بيعرضها للكل
  // وتذكرة اللايف user-level) — التصنيف الإداري كان غلط كتالوجي.
  // PRODUCT-2026-10-31: توحيد الاسم مع زر «الأساسيات» والشات
  // («الوضع الحي») — كان للقائمة اسم مختلف لنفس الوجهة تمامًا.
  { id: "live", labelAr: "الوضع الحي", icon: "🎙", group: "user", kind: "local", localAction: "live" },
  adminPage("logs", "اللوجز", "📜", { service: "dashboard", path: "/api/logs", method: "GET" }),
  // MCP-FLEET (أمر المالك 2026-10-20): MCP صفحة مستخدم عادية — الباك-إند
  // (/selena/api/mcp) متاح لأي مستخدم مسجّل؛ الأفعال الإدارية جواه بتظهر
  // للأدمن بس. كانت adminPage فكانت محجوبة عن المستخدم العادي.
  // V2-BUILD: MCP كانت تشير لـ /api/tools/toolsets (غير مسموح للمستخدم
  // في allowlist) بينما الصفحة تعمل فعليًا عبر المسار المحلي /selena/api/mcp
  // (GET لأي موثق، كتابة أدمن) + قراءات الأسطول عبر platform.call — local.
  { id: "mcp", labelAr: "MCP", icon: "🌐", group: "user", kind: "local", localAction: "page:mcp" },
  adminPage("model-catalog", "كتالوج الموديلات", "🧩", { service: "dashboard", path: "/api/admin/model-catalog/inventory", method: "GET" }),
  // IDEA2-SURFACE (2026-11-06, Option A): صفحة وكيل الكتالوج — حالة
  // التحديث الدوري (آخر تحديث + المجاني لكل قدرة + حالة المستوى المجاني).
  adminPage("catalog-agent", "وكيل الكتالوج", "🔄", { service: "dashboard", path: "/api/admin/model-catalog-agent/status", method: "GET" }),
  // FREEMODELS-2026-10-08 (أمر المالك): زرار مستقل «الموديلات المجانية» —
  // كل موديلات models.dev بتكلفة صفر + سلسلة التدوير الذكي، بتتحدّث كل يوم
  // 12 بالليل من سكانر مجدول. المصدر: GET /api/admin/model-catalog/free-catalog
  adminPage("free-models", "الموديلات المجانية", "🆓", { service: "dashboard", path: "/api/admin/model-catalog/free-catalog", method: "GET" }),
  adminPage("model-manager", "إدارة الموديلات", "🎛️", { service: "dashboard", path: "/api/admin/models", method: "GET" }),
  adminPage("model-map", "خريطة الموديلات", "🗺", { service: "swarm", path: "/api/work/config", method: "GET" }),
  adminPage("payments", "تأكيد الدفع", "💳", { service: "billing", path: "/direct/orders/pending", method: "GET" }),
  adminPage("plans", "الباقات", "💼", { service: "dashboard", path: "/api/admin/plans", method: "GET" }),
  adminPage("plugins", "الإضافات", "🧩", { service: "dashboard", path: "/api/dashboard/plugins/hub", method: "GET" }),
  adminPage("pricing", "التسعير", "🏷", { service: "dashboard", path: "/api/admin/pricing", method: "GET" }),
  adminPage("profiles", "البروفايلات", "👤", { service: "dashboard", path: "/api/profiles", method: "GET" }),
  adminPage("provider-status", "حالة المزودين", "📡", { service: "dashboard", path: "/api/providers/status", method: "GET" }),
  // PRODUCT-2026-10-31: تمييزًا عن «جلساتي» (my-sessions) — هذه
  // مراقب جلسات المنصة (نفس العنوان الفرعي للصفحة)، لا جلسات المستخدم.
  adminPage("sessions", "مراقب الجلسات", "🗂", { service: "dashboard", path: "/api/sessions", method: "GET" }),
  // B6P6 — النظام: سطح عمليات هيرمس الحقيقي (مضيف/ذاكرة/مفاتيح/هوكات/نقاط حفظ/بوابة)
  adminPage("system", "النظام", "🛠", { service: "dashboard", path: "/api/system/stats", method: "GET" }),
  adminPage("tools", "الأدوات", "🔧", { service: "dashboard", path: "/api/tools/toolsets", method: "GET" }),
  adminPage("usage", "الاستخدام", "📈", { service: "dashboard", path: "/api/analytics/models?days=7", method: "GET" }),
  adminPage("users", "المستخدمين", "👥", { service: "dashboard", path: "/api/admin/users", method: "GET" }),
  adminPage("webhooks", "الويب هوكس", "🪝", { service: "dashboard", path: "/api/webhooks", method: "GET" }),
];

