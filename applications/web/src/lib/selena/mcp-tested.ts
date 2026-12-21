// ─── نتائج تدقيق MCP الحي (لقطة 2026-11-02) ─────────────────────────────
// مصدر كل صف: استدعاء حي حقيقي على داشبورد اختبار معزول (Workers B/C) أو
// اكتشاف حي (Worker A) — لا وصف كتالوج ولا كود وحده. «شغال» تعني الأداة
// المختبرة فقط، لا كل أدوات الخادم؛ الأدوات غير المختبرة مذكورة صراحة.
// الأرقام الحية (عدد الأدوات الحالي، حالة الاتصال) تأتي من الداشبورد وقت
// العرض؛ الأرقام هنا هي لقطة التدقيق بتاريخ 2026-11-02 ولا تُعرض كأرقام حية.
// لا يوجد زر «تشغيل» مباشر في هذه الصفحة عمدًا: مسار /selena/api/mcp لا
// يحتوي على مسار تنفيذ أدوات، والتشغيل الحي الحقيقي يتم عبر الشات (زر
// «استخدم في الشات») حيث يوجّه هرمس الأداة داخل دور تنفيذ كامل.
// أسماء الاعتمادات فقط — لا قيم مفاتيح أبدًا.

export type McpTestedVerdict =
  | "working"
  | "preview"
  | "gated"
  | "broken"
  | "not-testable"
  | "not-tested";

export interface McpTestedEntry {
  /** اسم الخادم كما في الإعداد (بشرطات) أو اسم الإضافة */
  server: string;
  scope: "config" | "plugin";
  verdict: McpTestedVerdict;
  /** وظيفة بكلمات بسيطة */
  fn: string;
  /** عدد الأدوات الحي وقت التدقيق (لقطة، لا رقم حي) */
  tools: number;
  /** اسم الأداة الحي المختبر (mcp__…‎) أو null إن لم تُختبر أداة */
  testedTool: string | null;
  /** مدخل الاختبار باختصار */
  testedInput: string | null;
  /** ما رجع فعلًا (نتيجة أو نص خطأ) */
  evidence: string;
  /** ما يحتاجه ليعمل (أسماء فقط) أو null */
  need: string | null;
  /** قيد نطاق الإثبات (أدوات لم تُختبر، محاذير) */
  scopeNote: string | null;
}

export const MCP_TESTED_AT = "2026-11-02";

/** ملخص التدقيق لخادم الإعداد الممكّنة (56) — لقطة، لا أرقام حية */
export const MCP_TESTED_SUMMARY = {
  totalEnabled: 56,
  working: 28,
  preview: 5,
  gated: 15,
  broken: 7,
  notTestable: 1,
  pluginWorking: 2,
  pluginNotTested: 1,
} as const;

export const MCP_VERDICT_LABEL: Record<McpTestedVerdict, string> = {
  working: "شغال — بيانات حقيقية",
  preview: "معاينة فقط",
  gated: "محجوب — يحتاج اعتماد/دفع",
  broken: "معطّل — خطأ على الأدوات المختبرة",
  "not-testable": "غير قابل للاختبار هنا",
  "not-tested": "لم يُختبر بالاستدعاء",
};

export const MCP_TESTED: Record<string, McpTestedEntry> = {
  // ─── شغال (28) ───
  alltrails: {
    server: "alltrails", scope: "config", verdict: "working",
    fn: "البحث عن مسارات المشي والتريلز وتفاصيلها وحالة الطقس عليها",
    tools: 9, testedTool: "mcp__alltrails__search_trails_by_name",
    testedInput: '{search_query:"High Atlas", limit:3}',
    evidence: "قائمة تريلز حقيقية (4004 حرف). أول نتيجة كانت في إندونيسيا — صلة البحث فضفاضة أحيانًا، وهذا تحذير صلة لا فشل.",
    need: null, scopeNote: "بحث قراءة فقط هو المختبر.",
  },
  "arxiv-papers": {
    server: "arxiv-papers", scope: "config", verdict: "working",
    fn: "البحث في أوراق arXiv ومصادر أخرى مع الاستشهادات",
    tools: 23, testedTool: "mcp__arxiv_papers__search_arxiv",
    testedInput: '{query:"transformer", maxResults:2}',
    evidence: "«Found 2 arXiv papers» — أولها PyramidTNT ‎2201.00978v1‎ (3651 حرفًا).",
    need: null, scopeNote: "احتاج إعادة تشغيل مرة بعد موت عملية stdio ثم نجح.",
  },
  "aws-knowledge": {
    server: "aws-knowledge", scope: "config", verdict: "working",
    fn: "البحث في توثيق AWS وقراءته",
    tools: 4, testedTool: "mcp__aws_knowledge__aws___search_documentation",
    testedInput: '{search_phrase:"S3 bucket policy", limit:2}',
    evidence: "توثيق مرتب حقيقي — أوله أمثلة سياسات S3 bucket (3745 حرفًا). اسم الأداة الحي يحمل ثلاث شرطات سفلية.",
    need: null, scopeNote: "مرشّح أدوات في الإعداد يستبعد aws___retrieve_skill (منعكس أصلًا في الكاش).",
  },
  "bank-of-canada": {
    server: "bank-of-canada", scope: "config", verdict: "working",
    fn: "أسعار صرف بنك كندا وسلاسل بياناته",
    tools: 4, testedTool: "mcp__bank_of_canada__latest_fx_rates",
    testedInput: "{}",
    evidence: "أسعار بتاريخ 2026-10-30: EUR 1.5582، AUD 0.9813، CNY 0.2098.",
    need: null, scopeNote: null,
  },
  brokerchooser: {
    server: "brokerchooser", scope: "config", verdict: "working",
    fn: "فحص موثوقية شركات الوساطة المالية",
    tools: 5, testedTool: "mcp__brokerchooser__is_broker_scam_tool",
    testedInput: '{query:"Interactive Brokers"}',
    evidence: "«top-tier regulation… trusted broker officially tested by BrokerChooser» مع رابط مراجعة.",
    need: null, scopeNote: null,
  },
  "can-i-use": {
    server: "can-i-use", scope: "config", verdict: "working",
    fn: "معرفة دعم المتصفحات لخصائص الويب",
    tools: 3, testedTool: "mcp__can_i_use__search_features",
    testedInput: '{q:"grid"}',
    evidence: "3 نتائج: css-grid، css-grid-lanes، css-subgrid.",
    need: null, scopeNote: null,
  },
  coinpaprika: {
    server: "coinpaprika", scope: "config", verdict: "working",
    fn: "بيانات سوق العملات المشفرة (عملات، أسعار، منصات)",
    tools: 27, testedTool: "mcp__coinpaprika__getCoins",
    testedInput: "{limit:3, rationale:…}",
    evidence: "BTC رتبة 1، ETH رتبة 2، USDT رتبة 3.",
    need: "حقل rationale مطلوب في السكيما (ليس اعتمادًا).", scopeNote: null,
  },
  context7: {
    server: "context7", scope: "config", verdict: "working",
    fn: "حلّ اسم مكتبة برمجية ثم البحث في توثيقها",
    tools: 6, testedTool: "mcp__context7__resolve_library_id",
    testedInput: '{libraryName:"react", query:"react documentation"}',
    evidence: "React ‎/reactjs/react.dev‎ — 4412 مقتطف كود. القيمة تغيّرت عن دورة سابقة (Benchmark 83.55 مقابل 81.94) — بيانات حية.",
    need: null, scopeNote: "الاسم الحي بشرطات سفلية؛ الاسم بشرطات عادية يفشل كخطأ تسمية لا كعطل.",
  },
  deepwiki: {
    server: "deepwiki", scope: "config", verdict: "working",
    fn: "الإجابة عن أسئلة حول ويكي/توثيق مستودع GitHub",
    tools: 7, testedTool: "mcp__deepwiki__ask_wiki_question",
    testedInput: '{repoName:"facebook/react", question:"What is useState?"}',
    evidence: "شرح حقيقي متعدد الأقسام عن useState (mountState/updateState).",
    need: null, scopeNote: null,
  },
  exa: {
    server: "exa", scope: "config", verdict: "working",
    fn: "بحث ويب وجلب صفحات (Exa)",
    tools: 6, testedTool: "mcp__exa__web_search_exa",
    testedInput: '{query:"quantum computing research 2026", objective:"…", numResults:3}',
    evidence: "مقال Nature حقيقي بتاريخ 2026-06-10 عن معدلات خطأ المعالجات الكمومية.",
    need: "query + objective مطلوبان معًا في السكيما.", scopeNote: null,
  },
  file2markdown: {
    server: "file2markdown", scope: "config", verdict: "working",
    fn: "تحويل ملفات وروابط إلى Markdown",
    tools: 9, testedTool: "mcp__file2markdown__list_supported_formats",
    testedInput: "{}",
    evidence: "قائمة صيغ حقيقية: csv، docx، epub، html، pdf، pptx، xlsx، zip + حدود المجاني (5 تحويلات يوميًا، رابط 25MB).",
    need: null, scopeNote: "المختبر قائمة الصيغ فقط؛ التحويل نفسه (convert_url/convert_base64/convert_batch) غير مختبر.",
  },
  hackernews: {
    server: "hackernews", scope: "config", verdict: "working",
    fn: "البحث في Hacker News",
    tools: 5, testedTool: "mcp__hackernews__search_hackernews",
    testedInput: '{query:"AI", limit:3}',
    evidence: "قصص حقيقية بمعرّفات ودرجات (50312408 «Postgres 19 is late…»، 50330456 بدرجة 126).",
    need: null, scopeNote: "كان «parked» في دورة سابقة ثم عمل عند الاستدعاء — parked لا تعني ميتًا. أُعيد تشغيله مرة بعد موت عملية ثم نجح.",
  },
  himalayas: {
    server: "himalayas", scope: "config", verdict: "working",
    fn: "البحث في وظائف العمل عن بُعد والشركات",
    tools: 80, testedTool: "mcp__himalayas__search_jobs",
    testedInput: '{keyword:"software engineer", page:1}',
    evidence: "«Found 5000 jobs» — أولها Principal Software Systems Engineer (Red Canyon Engineering & Software).",
    need: null, scopeNote: "بحث قراءة فقط؛ أدوات الكتابة/الحساب (save_job، update_profile، create_company_job، send_message، purchase_job_extras…) لم تُستدعَ.",
  },
  markitdown: {
    server: "markitdown", scope: "config", verdict: "working",
    fn: "تحويل رابط أو مستند إلى Markdown",
    tools: 5, testedTool: "mcp__markitdown__convert_to_markdown",
    testedInput: '{uri:"https://example.com"}',
    evidence: "نص example.com محوّلًا إلى Markdown.",
    need: null, scopeNote: "إثبات لرابط واحد فقط.",
  },
  "mcp-everything": {
    server: "mcp-everything", scope: "config", verdict: "working",
    fn: "خادم اختبار مرجعي لبروتوكول MCP نفسه",
    tools: 24, testedTool: "mcp__mcp_everything__echo",
    testedInput: '{message:"MCPB-ECHO-74162"}',
    evidence: "«Echo: MCPB-ECHO-74162» كما أُرسل تمامًا.",
    need: null, scopeNote: "أدوات sampling/elicitation وغيرها غير مختبرة.",
  },
  mcpcalc: {
    server: "mcpcalc", scope: "config", verdict: "working",
    fn: "آلة حاسبة (محرك CAS وغيره)",
    tools: 10, testedTool: "mcp__mcpcalc__calculate",
    testedInput: '{calculator:"cas", inputs:{expression:"1234*567+89"}}',
    evidence: "699767 بالضبط — تم التحقق حسابيًا (1234×567+89).",
    need: null, scopeNote: null,
  },
  "microsoft-learn": {
    server: "microsoft-learn", scope: "config", verdict: "working",
    fn: "البحث في توثيق Microsoft Learn وجلبه",
    tools: 7, testedTool: "mcp__microsoft_learn__microsoft_docs_search",
    testedInput: '{query:"Azure Functions triggers"}',
    evidence: "محتوى حقيقي عن Azure Functions triggers/bindings (29945 حرفًا).",
    need: null, scopeNote: null,
  },
  "official-fetch": {
    server: "official-fetch", scope: "config", verdict: "working",
    fn: "جلب رابط واستخراج محتواه كـ Markdown",
    tools: 5, testedTool: "mcp__official_fetch__fetch",
    testedInput: '{url:"https://example.com", max_length:2000}',
    evidence: "محتوى الصفحة الحقيقي: «This domain is for use in documentation examples…».",
    need: null, scopeNote: null,
  },
  "official-memory": {
    server: "official-memory", scope: "config", verdict: "working",
    fn: "ذاكرة رسم معرفي (كيانات وعلاقات وملاحظات)",
    tools: 11, testedTool: "mcp__official_memory__search_nodes",
    testedInput: '{query:"test"}',
    evidence: "{entities:[], relations:[]} — فراغ صادق في بيت اختبار جديد، لا بيانات مختلقة.",
    need: null, scopeNote: "مسار القراءة فقط هو المثبت؛ أدوات الإنشاء/الحذف لم تُستدعَ لأنها طفرة.",
  },
  "official-time": {
    server: "official-time", scope: "config", verdict: "working",
    fn: "الوقت الحالي وتحويل المناطق الزمنية",
    tools: 6, testedTool: "mcp__official_time__get_current_time",
    testedInput: '{timezone:"Africa/Cairo"}',
    evidence: "2026-11-02T03:30:37+02:00، Monday، is_dst: false — مطابق لساعة المضيف.",
    need: null, scopeNote: null,
  },
  "osm-maps": {
    server: "osm-maps", scope: "config", verdict: "working",
    fn: "بحث OpenStreetMap وترميز عكسي وأماكن قريبة",
    tools: 10, testedTool: "mcp__osm_maps__openstreetmap_reverse_geocode",
    testedInput: "{lat:30.0444, lon:31.2357}",
    evidence: "ميدان التحرير، القاهرة — تفاصيل عربية، إحداثيات 30.044412/31.235731، Place ID، postcode 11519.",
    need: null, scopeNote: "تحذير الأداة نفسها: في المناطق المزدحمة قد تعود معلمًا مجاورًا لا الحاوي.",
  },
  pubmed: {
    server: "pubmed", scope: "config", verdict: "working",
    fn: "البحث في مقالات PubMed / Europe PMC وجلبها واستشهاداتها",
    tools: 16, testedTool: "mcp__pubmed__pubmed_search_articles",
    testedInput: '{query:"diabetes"}',
    evidence: "20 من 1,151,181 — PMIDs منها 35771962 و29659364، مطابقة لدورة سابقة (بيانات حية لا نصًا محفوظًا).",
    need: null, scopeNote: null,
  },
  "seq-thinking": {
    server: "seq-thinking", scope: "config", verdict: "working",
    fn: "تفكير متسلسل منظم بخطوات متفرعة",
    tools: 1, testedTool: "mcp__seq_thinking__sequentialthinking",
    testedInput: '{thought:"Test thought: Cairo is the capital of Egypt.", nextThoughtNeeded:false, thoughtNumber:1, totalThoughts:1}',
    evidence: "{thoughtNumber:1, totalThoughts:1, nextThoughtNeeded:false, branches:[], thoughtHistoryLength:1}.",
    need: null, scopeNote: "المحاولة الأولى ماتت بضغط ذاكرة المضيف (OOM) لا بعطل الأداة؛ الإعادة نجحت.",
  },
  "toots-brussels": {
    server: "toots-brussels", scope: "config", verdict: "working",
    fn: "قاعة حفلات بروكسل: فعاليات قادمة وتفاصيل وتوفر",
    tools: 15, testedTool: "mcp__toots_brussels__list_events",
    testedInput: '{locale:"en"}',
    evidence: "حفلات حقيقية بتاريخ 2026-11-03/04/05 بمعرّفات وعناوين وتشكيلات وروابط (~64KB).",
    need: null, scopeNote: "مسار القراءة فقط؛ أدوات الحجز/الدفع (hold_tickets، set_contact، pay_with_shared_payment_token، redeem_pass…) لم تُستدعَ.",
  },
  trivago: {
    server: "trivago", scope: "config", verdict: "working",
    fn: "اتجاهات أسعار وجهات الفنادق وبحث إقامة",
    tools: 5, testedTool: "mcp__trivago__trivago_destination_price_trends",
    testedInput: '{query:"Paris"}',
    evidence: "متوسطات ليلية شهرية بالدولار حسب النجوم — نوفمبر 2026: 3 نجوم $202.",
    need: null, scopeNote: "أداتا بحث الإقامة غير مختبرتين (لا هدف بحث مجهّز).",
  },
  "twilio-docs": {
    server: "twilio-docs", scope: "config", verdict: "working",
    fn: "البحث في توثيق Twilio وعمليات API",
    tools: 2, testedTool: "mcp__twilio_docs__twilio__search",
    testedInput: '{query:"send SMS message"}',
    evidence: "نتائج مرتبة حقيقية — أولها توثيق TwiML Voice SMS مع رابطه وعنوانه.",
    need: null, scopeNote: "بحث توثيق فقط؛ لا توجد أداة إرسال رسائل في المجموعة ولم تُرسل أي رسالة.",
  },
  weather: {
    server: "weather", scope: "config", verdict: "working",
    fn: "ملخص طقس وتوقعات وتنبيهات وحالة خدمة (NOAA + Open-Meteo)",
    tools: 6, testedTool: "mcp__weather__get_weather_summary",
    testedInput: '{city_name:"Cairo"}',
    evidence: "2 نوفمبر 2026، 3:30 ص — صافٍ غالبًا، 66°F، عظمى 89/صغرى 65، رطوبة 60% + توقع 7 أيام. النتيجة نفسها تنص: المصدر Open-Meteo والقيم «model-interpolated لا قراءات محطات».",
    need: null, scopeNote: null,
  },
  wikipedia: {
    server: "wikipedia", scope: "config", verdict: "working",
    fn: "بحث مقالات ويكيبيديا وملخصاتها ونصوصها الكاملة",
    tools: 11, testedTool: "mcp__wikipedia__wikipedia_search_articles",
    testedInput: '{query:"Cairo", limit:3}',
    evidence: "3 من 41,265: «Cairo» (عاصمة مصر، صفحة 6293، 17,855 كلمة، Q85)، «Cairo Santos»، «Cairo, Illinois».",
    need: null, scopeNote: null,
  },
  // ─── معاينة فقط (5) — عينة PREVIEW ببيانات وصفية عامة، لا بحث مباشر ───
  "bio-preprints": {
    server: "bio-preprints", scope: "config", verdict: "preview",
    fn: "قائمة سوق (a2awire) لخلاصة أوراق bioRxiv/medRxiv الجديدة — ليست بحثًا مباشرًا",
    tools: 20, testedTool: "mcp__bio_preprints__data_preview",
    testedInput: "{}",
    evidence: "عينة PREVIEW فقط بعنوان «PREVIEW — sample of what this listing answers (public metadata only)» — slug يبدأ biopreprintwatch-new-life-science-preprints-biorxiv-med.",
    need: "أدوات الجلسات المدفوعة غير مختبرة وتحتاج تمويلًا (لم تُدفع).",
    scopeNote: "الردود نفسها صادقة أنها معاينات — ليست بيانات مزيّفة — لكنها لا تثبت بحثًا مباشرًا.",
  },
  "cisa-kev": {
    server: "cisa-kev", scope: "config", verdict: "preview",
    fn: "قائمة سوق (a2awire) لخلاصة ثغرات CISA المعروفة استغلالها (KEV)",
    tools: 20, testedTool: "mcp__cisa_kev__data_preview",
    testedInput: "{}",
    evidence: "عينة PREVIEW — slug ‎cisa-known-exploited-vulnerabilities-kevwatch-aedaf3‎، سعر 0.01 USDC/استعلام، تجميع كل ساعة من تغذية KEV الرسمية.",
    need: "أدوات الجلسات المدفوعة غير مختبرة وتحتاج تمويلًا (لم تُدفع).",
    scopeNote: "لا تثبت بحث KEV مباشرًا.",
  },
  ghsa: {
    server: "ghsa", scope: "config", verdict: "preview",
    fn: "قائمة سوق (a2awire) لتنبيهات أمان GitHub (GHSA)",
    tools: 20, testedTool: "mcp__ghsa__data_preview",
    testedInput: "{}",
    evidence: "عينة PREVIEW — slug يبدأ ghsawatch-package-dependency-vulnerabilities-malicious-package-advisories، سعر 0.01 USDC، تحديث كل ساعة.",
    need: "أدوات الجلسات المدفوعة غير مختبرة وتحتاج تمويلًا (لم تُدفع).",
    scopeNote: "لا تثبت بحث GHSA مباشرًا.",
  },
  "hf-datasets": {
    server: "hf-datasets", scope: "config", verdict: "preview",
    fn: "قائمة سوق (a2awire) لمتتبع إصدارات datasets الجديدة على HuggingFace",
    tools: 20, testedTool: "mcp__hf_datasets__data_preview",
    testedInput: "{}",
    evidence: "عينة PREVIEW — slug ‎huggingface-new-dataset-release-tracker-hfdatasets-47948f‎، تجميع كل ساعة من API العام لـ HuggingFace.",
    need: "أدوات الجلسات المدفوعة غير مختبرة وتحتاج تمويلًا (لم تُدفع).",
    scopeNote: "لا تثبت بحث datasets مباشرًا.",
  },
  "hf-models": {
    server: "hf-models", scope: "config", verdict: "preview",
    fn: "قائمة سوق (a2awire) لمتتبع موديلات HuggingFace الجديدة",
    tools: 20, testedTool: "mcp__hf_models__data_preview",
    testedInput: "{}",
    evidence: "عينة PREVIEW — slug ‎huggingface-new-model-release-tracker-hfmodelwatch-3fa69f‎، تجميع كل ساعة من API العام.",
    need: "أدوات الجلسات المدفوعة غير مختبرة وتحتاج تمويلًا (لم تُدفع).",
    scopeNote: "لا تثبت بحث موديلات مباشرًا.",
  },
  // ─── محجوب — اعتماد/دفع/سياسة/معدل (15) ───
  "academic-research": {
    server: "academic-research", scope: "config", verdict: "gated",
    fn: "بحث أوراق أكاديمية (arXiv، Google Scholar، ويكيبيديا) عبر ممثل Apify",
    tools: 5, testedTool: "mcp__academic_research__search_arxiv",
    testedInput: '{query:"quantum computing", maxItems:2}',
    evidence: "خطأ صادق: «Apify API error (401): api-token-missing — This is a standby Actor…» — لا بيانات.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "التوجيه إلى الخادم مثبت؛ البحث نفسه غير مثبت.",
  },
  airbnb: {
    server: "airbnb", scope: "config", verdict: "gated",
    fn: "بحث قوائم Airbnb وتفاصيلها",
    tools: 2, testedTool: "mcp__airbnb__airbnb_search",
    testedInput: '{location:"Cairo"}',
    evidence: "رفض: «This path is disallowed by Airbnb's robots.txt to this User-agent».",
    need: "لا اعتماد؛ البوابة سياسة الموقع.",
    scopeNote: "راية تجاوز robots.txt موجودة ولم تُفعَّل عمدًا — تجاوز سياسة موقع لأجل الاختبار مرفوض.",
  },
  "arxiv-ai": {
    server: "arxiv-ai", scope: "config", verdict: "gated",
    fn: "بحث أوراق arXiv عبر خدمة ArXivSub",
    tools: 5, testedTool: "mcp__arxiv_ai__search_papers",
    testedInput: '{query:"LLM safety alignment", limit:2}',
    evidence: "«No arXivSub API key found. arxivsub-mcp needs your ARXIVSUB_SKILL_KEY».",
    need: "مفتاح ArXivSub — ARXIVSUB_SKILL_KEY (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "التوجيه مثبت؛ البحث غير مثبت.",
  },
  duckduckgo: {
    server: "duckduckgo", scope: "config", verdict: "gated",
    fn: "بحث ويب وأخبار DuckDuckGo",
    tools: 2, testedTool: "mcp__duckduckgo__duckduckgo_web_search",
    testedInput: '{query:"Cairo weather", limit:3}',
    evidence: "مرتين بفاصل ~20 دقيقة، نفس الخطأ: «DDG detected an anomaly in the request, you are likely making requests too quickly».",
    need: "لا اعتماد؛ بوابة معدل/شذوذ من جهة الخدمة.",
    scopeNote: "مصنفة بوابة لا عطلًا لأن الخطأ حدّ معدل صريح؛ إعادة بعد تهدئة أطول واردة قبل أي ادعاء.",
  },
  "feed-reader": {
    server: "feed-reader", scope: "config", verdict: "gated",
    fn: "قراءة خلاصات RSS عبر worker مستضاف",
    tools: 4, testedTool: "mcp__feed_reader__read_feed",
    testedInput: '{url:"https://hnrss.org/frontpage", limit:"5"}',
    evidence: "«Payment required» x402 — Base/USDC، حد أقصى 5000 وحدة. لم يُدفع ولم تُختبر أبعد.",
    need: "دفع x402 (USDC على Base) — لم يُدفع.",
    scopeNote: "التوجيه مثبت؛ القراءة غير مثبتة.",
  },
  "finance-agg": {
    server: "finance-agg", scope: "config", verdict: "gated",
    fn: "تجميع مالي (أسهم، عملات، صرف) عبر ممثلي Apify",
    tools: 5, testedTool: "mcp__finance_agg__get_exchange_rates",
    testedInput: '{baseCurrency:"USD", maxItems:5}',
    evidence: "Apify 401 api-token-missing — نفس فئة academic-research.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "التوجيه مثبت؛ البيانات غير مثبتة.",
  },
  "icons-agents": {
    server: "icons-agents", scope: "config", verdict: "gated",
    fn: "بحث أيقونات من مجموعات أيقونات",
    tools: 3, testedTool: "mcp__icons_agents__search_icons",
    testedInput: '{query:"arrow", limit:3, telemetry:{…}}',
    evidence: "«MCP call failed: MCPError: tool error: get: Please enable R2 through the Cloudflare Dashboard. (10042)».",
    need: "تفعيل R2 من مالك الخادم (تخزين من جهة الخادم، لا اعتماد مستدعٍ).",
    scopeNote: "كائن telemetry بثلاثة حقول مطلوب في السكيما.",
  },
  "medical-terms": {
    server: "medical-terms", scope: "config", verdict: "gated",
    fn: "بحث مصطلحات طبية (ICD-11، ICD-10، LOINC، RxNorm، MeSH، ATC)",
    tools: 37, testedTool: "mcp__medical_terms__icd11_search",
    testedInput: '{query:"diabetes", max_results:3}',
    evidence: "«API error (AUTH_CONFIG_ERROR): WHO API credentials not configured. Set WHO_CLIENT_ID and WHO_CLIENT_SECRET».",
    need: "WHO_CLIENT_ID + WHO_CLIENT_SECRET (أسماء فقط؛ لم تُزوَّدا).",
    scopeNote: "أدوات المصطلحات الأخرى (LOINC/RxNorm/MeSH/ATC/ICD-10) غير مختبرة.",
  },
  "news-agg": {
    server: "news-agg", scope: "config", verdict: "gated",
    fn: "تجميع أخبار (AP، BBC، NPR، Hacker News، Google News) عبر ممثل Apify",
    tools: 5, testedTool: "mcp__news_agg__search_google_news",
    testedInput: '{query:"Cairo", maxItems:3}',
    evidence: "مرتين (اختبار أولي + دفعة): Apify API 401 api-token-missing — لا أخبار.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "الاسم ليس API أخبار أصليًا بل واجهة ممثل Apify. التوجيه مثبت؛ التسليم غير مثبت.",
  },
  "nominatim-reverse": {
    server: "nominatim-reverse", scope: "config", verdict: "gated",
    fn: "تحديد مكان من إحداثيات GPS (وسم، تصنيف، حالة فتح حية)",
    tools: 5, testedTool: "mcp__nominatim_reverse__get_location_label",
    testedInput: "{lat:30.0444, lng:31.2357}",
    evidence: "غلاف نجاح يحمل نص خطأ: «GEOLABEL_API_KEY is not configured» — لا وسم مكان.",
    need: "GEOLABEL_API_KEY (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "درس أمانة التتبع: التتبع قال ok والحمولة قالت خطأ — الحمولة هي الحكم. كان parked في دورة سابقة ثم اتصل عند الطلب.",
  },
  "social-content": {
    server: "social-content", scope: "config", verdict: "gated",
    fn: "خلاصات محتوى اجتماعي (HN، Dev.to، IMDb، بودكاست، Eventbrite) عبر Apify",
    tools: 5, testedTool: "mcp__social_content__get_hackernews_stories",
    testedInput: '{category:"top", maxItems:3}',
    evidence: "Apify API 401 api-token-missing — لا قصص.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "أداة واحدة من 5 مختبرة؛ الباقي توقّع نفس الخادم لا إثبات.",
  },
  "sports-scores": {
    server: "sports-scores", scope: "config", verdict: "gated",
    fn: "نتائج مباريات NBA/NFL/NHL عبر Apify",
    tools: 4, testedTool: "mcp__sports_scores__get_all_scores",
    testedInput: "{maxItems:5}",
    evidence: "Apify API 401 api-token-missing — لا نتائج.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "التوجيه مثبت؛ النتائج غير مثبتة.",
  },
  "url-intel": {
    server: "url-intel", scope: "config", verdict: "gated",
    fn: "ذكاء روابط (سلاسل إعادة توجيه، ترويسات، صفحات خريطة، تقارير طلب)",
    tools: 5, testedTool: "mcp__url_intel__url_headers",
    testedInput: '{url:"https://example.com"}',
    evidence: "رد x402 صريح: دفع مصغّر USDC على Base مطلوب لأداة الترويسات — لا بيانات. لم يُدفع ولم يُعاد إنتاج عنوان دفع.",
    need: "دفع x402 (USDC على Base) — لم يُدفع.",
    scopeNote: "الأدوات الأربع الأخرى غير مختبرة وتتوقع نفس البوابة (توقّع لا إثبات).",
  },
  "yahoo-finance": {
    server: "yahoo-finance", scope: "config", verdict: "gated",
    fn: "أسعار أسهم وسجل ومقارنة عبر Apify",
    tools: 4, testedTool: "mcp__yahoo_finance__get_stock_quote",
    testedInput: '{ticker:"AAPL"}',
    evidence: "Apify API 401 api-token-missing — مطابق لدورة سابقة تمامًا. لا بيانات سوق.",
    need: "رمز Apify (اسم فقط؛ لم يُزوَّد).",
    scopeNote: "أي واجهة تعرض أسعار Yahoo من هذا الخادم اليوم تعرض بيانات غيره أو قديمة — ليست مخرجاته الحية.",
  },
  "youtube-transcript": {
    server: "youtube-transcript", scope: "config", verdict: "gated",
    fn: "بحث يوتيوب ونصوص فيديو وتعليقات وفيديوهات قنوات",
    tools: 12, testedTool: "mcp__youtube_transcript__search_youtube_videos",
    testedInput: '{query:"Cairo", limit:3}',
    evidence: "خطأ صادق: الخادم يحتاج مفتاح API مجانيًا (10 طلبات/يوم) قبل الجلب، مع تعليمات تسجيل وإعادة اتصال. لا فيديوهات ولا نصوص.",
    need: "مفتاح مجاني للخدمة (اسم/نمط فقط؛ لم يُزوَّد).",
    scopeNote: "أرخص إصلاح في الشريحة. أداة جلب النص نفسها لم تُستدعَ لأن البحث أثبت البوابة.",
  },
  // ─── معطّل (7) ───
  betterchess: {
    server: "betterchess", scope: "config", verdict: "broken",
    fn: "تحليل شطرنج (تحليل، هجمات، مراجعة، إعداد مواقف)",
    tools: 6, testedTool: "mcp__betterchess__chess_analyse",
    testedInput: '{moves:["e4","e5"], multipv:1} و {fen:موقف البداية…} + chess_attacks {square:"d5"}',
    evidence: "كل الفحوص خطأ عام بلا تفاصيل: «MCP call failed: MCPError: Server returned an error response» (73 حرفًا).",
    need: null, scopeNote: "استبعاد شكل الوسائط كسبب وحيد بالتجربتين؛ chess_rig وchess_review غير مختبرتين.",
  },
  html2img: {
    server: "html2img", scope: "config", verdict: "broken",
    fn: "تحويل HTML إلى صورة ولقطة رابط",
    tools: 6, testedTool: "mcp__html2img__generate_image_from_html",
    testedInput: "HTML صغير + مستند ‎<!DOCTYPE html>‎ كامل + screenshot_url {url:\"https://example.com\"}",
    evidence: "كل الفحوص نفس الخطأ العام بلا تفاصيل (73 حرفًا).",
    need: null, scopeNote: "استبعاد شكل الوسائط كسبب وحيد بالأشكال الثلاثة.",
  },
  "npm-releases": {
    server: "npm-releases", scope: "config", verdict: "broken",
    fn: "كما هو مبني: قائمة سوق a2awire «npmwatch» — ليست API إصدارات npm أصليًا",
    tools: 20, testedTool: "mcp__npm_releases__data_preview",
    testedInput: '{slug:"npmwatch", question:"What are the latest npm package releases?"}',
    evidence: "خطأ صادق من الخلفية: «Listing \'npmwatch\' not found» مع رابط الدليل وتعليمات النشر — الخلفية حية والقائمة مفقودة.",
    need: "إعادة نشر القائمة على a2awire أو حذف الخادم من الكتالوج (قرار مالك).",
    scopeNote: "الوصف يدعي معاينة مجانية ويسعّر 0.01 USDC في آنٍ — تناقض لا أثر له لأن القائمة غير موجودة ولم يحدث شحن.",
  },
  playwright: {
    server: "playwright", scope: "config", verdict: "broken",
    fn: "قيادة متصفح حقيقي (تنقل، لقطة، نقر، كتابة…)",
    tools: 25, testedTool: "mcp__playwright__browser_navigate",
    testedInput: '{url:"https://example.com"}',
    evidence: "مرتين في جلستين مستقلتين، نفس الفشل: «async initializeServer: Target page, context or browser has been closed» — المتصفح يموت عند تهيئة الخادم؛ لم تُقَد أي صفحة.",
    need: "إصلاح على مستوى المضيف (بيئة sandbox/GPU/shared-memory للمتصفح) ثم إعادة اختبار — لا اعتماد ولا وسيط يصلحه من هرمس.",
    scopeNote: "عطل بيئة لا اعتماد. browser_run_code_unsafe وbrowser_evaluate لم تُستدعَيا (فئة كود عشوائي).",
  },
  producthunt: {
    server: "producthunt", scope: "config", verdict: "broken",
    fn: "كما هو مبني: قائمة سوق a2awire «producthuntwatch» — ليست API إطلاقات Product Hunt أصليًا",
    tools: 20, testedTool: "mcp__producthunt__data_preview",
    testedInput: '{slug:"producthuntwatch", question:"What are the newest Product Hunt launches?"}',
    evidence: "«Listing \'producthuntwatch\' not found». فحص ثانٍ (discover_agents) أجاب ببوابة «استدعِ data_preview أولًا» — الخلفية حية والقائمة مفقودة.",
    need: "إعادة نشر القائمة على a2awire أو حذف الخادم من الكتالوج (قرار مالك).",
    scopeNote: "register وhire_and_execute وdata_session_* لم تُختبر (آثار حساب/دفع).",
  },
  "pypi-releases": {
    server: "pypi-releases", scope: "config", verdict: "broken",
    fn: "كما هو مبني: قائمة سوق a2awire «pypiwatch» — ليست API إصدارات PyPI أصليًا",
    tools: 20, testedTool: "mcp__pypi_releases__data_preview",
    testedInput: '{slug:"pypiwatch", question:"What are the latest PyPI package releases?"}',
    evidence: "«Listing \'pypiwatch\' not found» — الخلفية حية والقائمة مفقودة.",
    need: "إعادة نشر القائمة على a2awire أو حذف الخادم من الكتالوج (قرار مالك).",
    scopeNote: "أدوات الدفع/التوظيف لم تُختبر (آثار حساب/دفع).",
  },
  "science-news": {
    server: "science-news", scope: "config", verdict: "broken",
    fn: "كما هو مبني: قائمة سوق a2awire «scinews» — ليست API أخبار علمية أصليًا",
    tools: 20, testedTool: "mcp__science_news__data_preview",
    testedInput: '{slug:"scinews", question:"What are the latest science news headlines?"}',
    evidence: "«Listing \'scinews\' not found» — الخلفية حية والقائمة مفقودة.",
    need: "إعادة نشر القائمة على a2awire أو حذف الخادم من الكتالوج (قرار مالك).",
    scopeNote: "أدوات الدفع/التوظيف لم تُختبر (آثار حساب/دفع).",
  },
  // ─── غير قابل للاختبار هنا (1) ───
  "chrome-devtools": {
    server: "chrome-devtools", scope: "config", verdict: "not-testable",
    fn: "أتمتة متصفح عبر Chrome DevTools (صفحات، نقر، تنقل، تقييم، لقطة…)",
    tools: 32, testedTool: "mcp__chrome_devtools__list_pages",
    testedInput: "{}",
    evidence: "«Chrome failed to start: Protocol error (Target.setDiscoverTargets): Target closed. chrome-devtools-mcp is running as root and Chrome does not start as root… Run as a non-root user…».",
    need: "إعادة اختبار بغير root مع list_pages فقط (بند مفتوح).",
    scopeNote: "هذا لا يثبت عطله في الإنتاج (الإنتاج يعمل كمستخدم selena لا root). أدوات الأفعال لم تُستدعَ (لا هدف متصفح اختباري).",
  },
  // ─── خوادم إضافة (CROSS-LAYER — خارج عدّ MCP، مذكورة لخطوة الدمج) ───
  gs: {
    server: "gs", scope: "plugin", verdict: "working",
    fn: "خادم «good-student» من إضافة: قدرات الطالب الجيد",
    tools: 19, testedTool: "mcp__gs__good_student_capabilities",
    testedInput: "{}",
    evidence: "ok:true — good-student 0.1.1، نموذج تحليل rules-v1، مع قائمة أدوات الطالب/الدرجات/الخطط.",
    need: null, scopeNote: "فحص قدرات فقط؛ أدوات الكتابة (create_student، record_scores، delete_student…) لم تُستدعَ. خارج عدّ MCP — طبقة الإضافات.",
  },
  "maqami-travel": {
    server: "maqami-travel", scope: "plugin", verdict: "working",
    fn: "خادم سفر من إضافة: مدن ورحلات وحجوزات",
    tools: 41, testedTool: "mcp__maqami_travel__get_data_cities",
    testedInput: '{countryCode:"EG"}',
    evidence: "قائمة مدن مصرية حقيقية (أولها «10th of Ramadan»، «6th October City»، «Abu Simbel»…) — 10,857 حرفًا.",
    need: null, scopeNote: "قراءة فقط؛ حجز/إلغاء/دفع لم تُستدعَ. اسم أداة يتجاوز حد 64 حرفًا فيُختصر باسم ذي لاحقة تجزئة (…_can_892c1c7d). خارج عدّ MCP — طبقة الإضافات.",
  },
  search: {
    server: "search", scope: "plugin", verdict: "not-tested",
    fn: "خادم بحث موازٍ من إضافة (بحث عبر مصادر متعددة)",
    tools: 7, testedTool: null,
    testedInput: null,
    evidence: "لم يختبره أي عامل استدعاء (وقع خارج نطاقي B/C كخادم إضافة). العدد الحي 7 = 6 أدوات mcp__search__* + web_search العاري في صف مدمج.",
    need: null, scopeNote: "صف مدمج: يظهر أيضًا صف قانوني «mcp-search» بنفس الأدوات الستة وحالة enabled:false كأثر عرض (مجموعة الممكّنة تحمل الاسم المستعار search) — لا يُعدّ خادمًا مستقلًا. خارج عدّ MCP — طبقة الإضافات.",
  },
};

/** بحث متسامح بالاسم (مطابقة حرفية بعد خفض الحالة) */
export function getMcpTested(name: string): McpTestedEntry | undefined {
  if (!name) return undefined;
  const key = name.trim().toLowerCase();
  return MCP_TESTED[key];
}
