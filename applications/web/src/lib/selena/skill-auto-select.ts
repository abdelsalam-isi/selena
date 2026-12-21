// ═══════════════════════════════════════════════════════════════════
// SKILL-AUTO-SELECT — الاختيار التلقائي للمهارات (pure: بلا I/O).
// آلية هيرمس الحقيقية (من skills-mechanism-notes.md): المهارة حزمة
// برومبت، مش برنامج؛ التنفيذ = النموذج يقرأ SKILL.md ويتبعه بأدواته
// العادية. الاختيار هنا Selena-side بالكامل: استرجاع فوق بيانات
// الكتالوج (name/description/category/dir) + أعلام SKILL_TESTED.
// لا يُحقن أبدًا إلا محتوى المهارة المختارة وحدها — مش الفهرس كله.
// ─── نتيجة فحص command.dispatch (مُثبت حيًا على حزمة اختبار، 2026-11-02):
// • مستخدم Selena عادي (هوية تذكرة حقيقية): command.dispatch مرفوض
//   4031 method not allowed — الميثود في _ADMIN_ONLY_METHODS في
//   tui_gateway/selena_isolation.py وغائب عن _NORMAL_USER_METHODS.
// • هوية loopback الفارغة (token-mode): الحارس يمرّرها كأدمن، وdispatch
//   نجح حيًا (type=skill, 10119 حرفًا لـ youtube-script-writer) — لكن
//   دي مش هوية مستخدم Selena، فمش مسار إنتاجي.
// لذلك التوسيع هنا لا يستخدم command.dispatch أبدًا للمستخدم العادي:
// المحتوى يُجلب من GET /api/skills/content (dashboard REST، بنفس كوكي
// المستخدم — نفس القناة اللي عارض SKILL.md بيستخدمها) ويُبنى منه
// بلوك التوسيع، ثم يُقدَّم كنص الدور عبر prompt.submit (ميثود مسموح
// للمستخدم العادي). session_context (soft path: تلميح قد يتجاهله
// النموذج، جلسات جديدة فقط) لم يُستخدم لأن المسار الصلب متاح.
// ═══════════════════════════════════════════════════════════════════

export interface SkillCatalogRow {
  dir: string; // SKILL.md path, e.g. "productivity/weekly-review-planning/SKILL.md"
  name: string;
  desc: string;
  category: string;
}

export type SkillMechanism = "prompt-only" | "prompt+support" | "prompt+scripts" | "platform-locked";

export interface SkillSelection {
  dir: string;
  name: string;
  score: number;
  reason: string;
  reasonAr: string;
  mechanism: SkillMechanism;
  // NO-APPROVALS 2026-11-15 (owner order): no `gated` flag, no credential
  // lists — the confirmation gate they fed is deleted; every selected skill
  // expands directly, no user confirmation is ever asked.
}

/** أقصى محتوى SKILL.md يُحقن في دور واحد (أكبر عينة 34KB؛ الحد ضعفها). */
export const SKILL_CONTENT_CAP = 60_000;
/** أدنى درجة لاختيار مهارة في دور واحد. */
export const SKILL_SELECT_MIN_SCORE = 9;

// NO-APPROVALS 2026-11-15 (owner order): the external-action confirmation
// gate is deleted — SKILL_GATED_REASON_AR, EXTERNAL_ACTION_TOKENS,
// SKILL_CREDENTIAL_VARS / SKILL_CREDENTIAL_FILES, SKILL_PENDING_TTL_MS,
// isGated, isAffirmative, the pending-skill store and
// buildConfirmationQuestion are all removed. A selected skill expands
// directly; no confirmation question is ever produced.

// ─── آلية كل مهارة من العينة الـ46 (skills-mechanism-notes.md §6) ───
const PROMPT_SUPPORT: Record<string, true> = {
  "onboarding/SKILL.md": true,
  "yeet/SKILL.md": true,
  "ab-testing/SKILL.md": true,
  "arize-annotation/SKILL.md": true,
  "xvary-stock-research-npx/SKILL.md": true,
  "email/himalaya/SKILL.md": true,
  "software-development/dogfood/SKILL.md": true,
};
const PROMPT_SCRIPTS: Record<string, true> = {
  "pdf-processing/SKILL.md": true,
  "youtube-downloader/SKILL.md": true,
  "outlook-emails-lawvable/SKILL.md": true,
  "agile-product-owner/SKILL.md": true,
  "web/blocked-page-recovery/SKILL.md": true,
  "productivity/google-workspace/SKILL.md": true,
};
export function skillMechanism(dir: string): SkillMechanism {
  if (dir === "apple/apple-notes/SKILL.md") return "platform-locked";
  if (PROMPT_SCRIPTS[dir]) return "prompt+scripts";
  if (PROMPT_SUPPORT[dir]) return "prompt+support";
  return "prompt-only";
}

// ─── ممنوع الاختيار التلقائي أصلًا ─────────────────────────────────
// • apple-notes: مقيدة بمنصة macOS على مضيف Linux (DECORATIVE هنا).
// • writing-beats: frontmatter يعلن disable-model-invocation: true.
// • agent-context-isolation: frontmatter يعلن user-invocable: false.
// دي إرادة مؤلف المهارة / قيد منصة، مش حكم Selena — والاستدعاء الصريح
// من المستخدم نفسه مش بيتأثر (مسار فهرس هيرمس العادي).
export const SKILL_NO_AUTO: Record<string, string> = {
  "apple/apple-notes/SKILL.md": "platform-locked macOS",
  "writing-beats/SKILL.md": "disable-model-invocation: true",
  "agent-context-isolation/SKILL.md": "user-invocable: false",
};

// ─── وصف حقيقي بديل للصفوف الضعيفة (22 بلا وصف + المطوية ">-") ───
// من وصف frontmatter الحقيقي في SKILL.md نفسه (مُستخرج 2026-11-02)؛
// يُستخدم فقط لما وصف الكتالوج يكون فاضيًا أو أثر طيّ YAML. بلا ده،
// الاسترجاع فوق metadata لوحده بيفوّت مهارات زي pdf-processing
// (اسمها بس هو الإشارة). توسيع الفهرس لكل 7674 ملف SKILL.md = بند
// توسّع لاحق، مش في الخطوة دي.
export const SKILL_DESC_FALLBACK: Record<string, string> = {
  "2d-games/SKILL.md": "2D game development principles. Sprites, atlases, tilemaps, physics, cameras, and genre patterns (platformer, top-down). Use for canvas/Phaser/Kaplay/Pixi 2D games or guest viewports inside hybrid web apps.",
  "360-feedback-template/SKILL.md": "Design a 360-degree feedback survey or write a structured 360 feedback report. Use when asked to build a 360 feedback process, write 360 feedback for a colleague, design a feedback survey, or produce a feedback report.",
  "3dsmax-rendering/SKILL.md": "Configure and optimize rendering in 3ds Max — V-Ray and Corona render settings, render elements, light mix, batch rendering, network rendering, denoising, and post-production workflows.",
  "3dsmax-scripting/SKILL.md": "Automate 3ds Max with MAXScript and Python — scene manipulation, object creation, material assignment, camera setup, batch operations, UI tools, and file I/O.",
  "3proxy/SKILL.md": "Deploy and configure 3proxy — a lightweight universal proxy server. Use when a user asks to set up HTTP, HTTPS, SOCKS4, SOCKS5, or transparent proxies, build proxy chains, configure authentication, set bandwidth limits.",
  "a2a-protocol/SKILL.md": "Builds Agent-to-Agent (A2A) servers and clients following Google's open protocol for agent interoperability. Use when the user wants to create an A2A-compliant agent, build an Agent Card, implement task management.",
  "ab-testing/SKILL.md": "When the user wants to plan, design, or implement an A/B test or experiment, or build a growth experimentation program. Also use when the user mentions A/B test, split test, experiment, test this change, variant.",
  "ably/SKILL.md": "You are an expert in Ably, the enterprise-grade realtime messaging platform. You help developers add pub/sub messaging, presence, chat, live updates, and event streaming to applications with guaranteed message ordering.",
  "accessibility-auditor-npx4/SKILL.md": "Audit web pages and components for WCAG 2.2 accessibility compliance. Use when a user asks to check accessibility, find a11y issues, audit for WCAG compliance, fix screen reader problems, check color contrast.",
  "accessibility-skill-npx2/SKILL.md": "Adds automated accessibility (a11y) testing to test suites on TestMu AI cloud by enabling WCAG scans through driver capabilities. Framework-agnostic, works with Selenium, Playwright, and Cypress.",
  "agile-product-owner/SKILL.md": "Agile product ownership for backlog management and sprint execution. Covers user story writing, acceptance criteria, sprint planning, and velocity tracking. Use when writing user stories, creating acceptance criteria, planning sprints.",
  "ambiguity-stress-test/SKILL.md": "Adversarially stress-tests a legal text — a contract, statute, regulation, or judicial opinion — for interpretive ambiguity: it finds the seams where the people governed by it will later disagree about what it means.",
  "ar-resume/SKILL.md": "Resume a paused experiment. Checkout the experiment branch, read results history, continue iterating. Use when the user asks to pick up a previously started autoresearch experiment.",
  "arize-annotation/SKILL.md": "Creates and manages annotation configs (categorical, continuous, freeform label schemas) and annotation queues (human review workflows) on Arize. Applies human annotations to project spans via the Python SDK.",
  "eval/SKILL.md": "Evaluate and rank agent results by metric or LLM judge for an AgentHub session. Use when the user asks to score, compare, or pick a winner among completed AgentHub agents.",
  "exploratory-data-analysis/SKILL.md": "Perform systematic exploratory data analysis to understand dataset structure, distributions, relationships, and anomalies before modeling. Use when a dataset is new, its quality is unknown, or the user requests open-ended exploration.",
  "from-the-other-side-wiggins/SKILL.md": "Narrative and synthesis profile for Wiggins: framing, explanation, and audience-aware communication patterns for Ember sessions.",
  "outlook-emails-lawvable/SKILL.md": "Read, search, and download emails and attachments from Microsoft Outlook via OAuth2. Use when the user asks to check, read, or fetch emails or messages from Outlook, search emails by keyword, sender, or subject.",
  "pdf-processing/SKILL.md": "Inspect, extract, OCR, create, merge, split, reorder, rotate, annotate, fill, redact, compress, secure, and verify PDF documents while preserving source files and visual fidelity. Use when working with one or more .pdf files; extracting text, tables, images, metadata, forms, or page ranges.",
  "php-mcp-server-generator/SKILL.md": "Generate a complete PHP Model Context Protocol server project with tools, resources, prompts, and tests using the official PHP SDK.",
  "unreal-packaging/SKILL.md": "Package and ship an Unreal Engine 5 project: the Platforms menu Package Project flow, build configurations (Development vs Shipping), cooking content, packaging settings and the Game Default Map, and command-line builds.",
  "vpe-review/SKILL.md": "Throughput-first VP of Engineering interrogation of any plan that touches delivery, eng hiring, team structure, or production discipline. Use when cycle time balloons, DORA metrics slide.",
  "web3-testing/SKILL.md": "Master comprehensive testing strategies for smart contracts using Hardhat, Foundry, and advanced testing patterns.",
  "wizard/SKILL.md": "Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party dashboard.",
  "xvary-stock-research-npx/SKILL.md": "Thesis-driven equity analysis from public SEC EDGAR and market data; /analyze, /score, /compare workflows with bundled Python tools.",
  "yeet/SKILL.md": "Use only when the user explicitly asks to stage, commit, push, and open a GitHub pull request in one flow using the GitHub CLI (gh).",
  "youtube-downloader/SKILL.md": "Download YouTube videos with customizable quality and format options. Use this skill when the user asks to download, save, or grab YouTube videos.",
};

// ─── السطر الأول من متن SKILL.md (إشارة إضافية للعينة المختبرة) ────
// سطور junk خالصة (metadata:/license:/risk:) متشالة؛ سطور command:
// متسابة لأن رموزها مفيدة (resume/eval/plan).
export const SKILL_FIRST_LINE: Record<string, string> = {
  "00-andruia-consultant/SKILL.md": "Use this skill at the very beginning of a project to diagnose the workspace, determine whether it is a Pure Engine (new) or Evolution (existing) project",
  "360-feedback-template/SKILL.md": "This skill produces two outputs depending on what the user needs: (1) a complete 360 survey instrument for gathering feedback, or (2) a structured 360 feedback report",
  "3dsmax-rendering/SKILL.md": "Configure production renders with V-Ray and Corona. Optimize quality vs. render time for architectural visualization, product shots, and animation.",
  "3dsmax-scripting/SKILL.md": "Automate 3ds Max workflows with MAXScript (native) and Python (3ds Max 2022+).",
  "3proxy/SKILL.md": "Deploy 3proxy — the tiny, fast, universal proxy server supporting HTTP(S), SOCKS4/5, port forwarding, and transparent proxying in a single ~200KB binary.",
  "401k-plan-decoder/SKILL.md": "Nobody reads the 401k enrollment packet, which is how a 0.9% expense ratio quietly eats six figures of a career's compounding.",
  "a2a-protocol/SKILL.md": "Implements the Agent2Agent (A2A) open protocol for communication between AI agents built on different frameworks.",
  "ably/SKILL.md": "You are an expert in Ably, the enterprise-grade realtime messaging platform. You help developers add pub/sub messaging, presence, chat, live updates, and event streaming.",
  "accessibility-auditor-npx4/SKILL.md": "Audits web pages and UI components against WCAG 2.2 (Level AA) success criteria. Identifies violations in color contrast, keyboard navigation, ARIA usage.",
  "accessibility-skill-npx2/SKILL.md": "Accessibility testing on TestMu AI is layered onto an existing automation suite.",
  "adversarial-reviewer/SKILL.md": "Adversarial code review skill that forces genuine perspective shifts through three hostile reviewer personas (Saboteur, New Hire, Security Auditor).",
  "ambiguity-stress-test/SKILL.md": "Adversarially stress-tests a legal text — a contract, statute, regulation, or judicial opinion — for interpretive ambiguity.",
  "ar-resume/SKILL.md": "command: /ar:ar-resume",
  "autonomous-ai-agents/computer-use/SKILL.md": "You have a computer_use tool that drives the user's desktop in the background.",
  "creative/humanizer/SKILL.md": "Identify and remove signs of AI-generated text to make writing sound natural and human.",
  "dispatch/SKILL.md": "A Claude Code plugin that delegates tasks to external AI CLIs from inside the current session.",
  "email/himalaya/SKILL.md": "Himalaya is a CLI email client that lets you manage emails from the terminal using IMAP, SMTP, Notmuch, or Sendmail backends.",
  "eval/SKILL.md": "command: /hub:eval",
  "exit-waterfall/SKILL.md": "A cap table is a promise about percentages; an exit waterfall is what actually happens to the money.",
  "from-the-other-side-wiggins/SKILL.md": "Wiggins is the narrative and synthesis partner in this working set.",
  "onboarding/SKILL.md": "Use this skill when the user wants to optimize post-signup onboarding, user activation, first-run experience, or time-to-value.",
  "pdf-processing/SKILL.md": "Preserve the original, choose tools from what is actually available, and verify both document structure and rendered appearance.",
  "php-mcp-server-generator/SKILL.md": "You are a PHP MCP server generator. Create a complete, production-ready PHP MCP server project using the official PHP SDK.",
  "price-match-request/SKILL.md": "Two easy wins most people leave on the table: matching a lower price before you buy, and claiming the difference when a price drops days after you bought.",
  "productivity/google-workspace/SKILL.md": "Gmail, Calendar, Drive, Contacts, Sheets, and Docs — through Hermes-managed OAuth and a thin CLI wrapper.",
  "productivity/weekly-review-planning/SKILL.md": "Run a bounded weekly reset across the user's chosen systems. This is a concrete recurring task, not a generic productivity methodology.",
  "software-development/dogfood/SKILL.md": "This skill guides you through systematic exploratory QA testing of web applications with browser_exec.",
  "unreal-packaging/SKILL.md": "Package and ship an Unreal Engine 5 project: the Platforms menu Package Project flow, build configurations, cooking content, packaging settings.",
  "vpe-review/SKILL.md": "Command: /cs:vpe-review <plan> — Throughput-first VP of Engineering interrogation of any plan.",
  "wizard/SKILL.md": "A wizard is a bash script that walks a human, step by step, through a manual procedure that is tedious to do by hand.",
  "yeet/SKILL.md": "Require GitHub CLI gh. Check gh --version. If missing, ask the user to install gh and stop.",
  "youtube-downloader/SKILL.md": "Download YouTube videos with full control over quality and format settings.",
  "youtube-script-writer/SKILL.md": "This skill helps creators write highly engaging, structured, and visually-dynamic scripts optimized for YouTube's retention algorithm.",
  "zustand-store-ts/SKILL.md": "Create Zustand stores following established patterns with proper TypeScript types and middleware.",
};

/** وصف الكتالوج بعد تنظيف أثر الطيّ (">" أو ">-" = فاضي) + البديل. */
export function effectiveDesc(row: SkillCatalogRow): string {
  const raw = (row.desc || "").trim();
  if (raw && raw !== ">" && raw !== ">-" && !/^>-$/.test(raw)) return raw;
  return SKILL_DESC_FALLBACK[row.dir] || "";
}

const STOP_EN = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "me", "my",
  "i", "you", "he", "she", "it", "is", "are", "was", "were", "be", "been", "can",
  "could", "please", "help", "want", "wants", "need", "needs", "how", "what",
  "when", "why", "do", "does", "just", "like", "that", "this", "these", "those",
  "from", "by", "at", "as", "into", "over", "under", "about", "after", "before",
  "write", "writes", "writing", "make", "makes", "create", "creates", "give",
  "gives", "get", "using", "use", "used", "via", "per", "hi", "hello", "hey",
  "thanks", "thank", "ok", "okay", "yes", "no", "not", "all", "any", "one", "two",
  "first", "second", "also", "only", "even", "still", "already", "well", "good",
  "great", "nice", "top", "best", "fast", "quick", "simple", "easy", "small",
  "large", "new", "old", "more", "most", "less", "least", "much", "many", "very",
  "really", "something", "anything", "everything", "today", "now", "then", "there",
  "here", "should", "would", "will", "shall", "let", "lets",
]);
const STOP_AR = new Set([
  "من", "إلى", "الى", "في", "على", "عن", "أن", "ان", "ما", "لا", "لم", "لن", "هل",
  "لو", "كان", "كانت", "هو", "هي", "أنا", "انا", "انت", "انتي", "احنا", "عايز",
  "عايزة", "أريد", "اريد", "ممكن", "اعمل", "اعملي", "اكتب", "اكتبلي", "لي",
  "ليا", "ده", "دي", "دول", "كده", "كدا", "ازاي", "إزاي", "ايه", "إيه", "فين",
  "امتى", "ليه", "مع", "بعد", "قبل", "عند", "بين", "غير", "كل", "أي", "اي",
  "جدا", "جداً", "بس", "برضه", "بردو", "كمان", "تاني", "دلوقتي", "دلوقت",
  "النهاردة", "بكرة", "شوية", "حاجة", "حاجات", "عشان", "علشان", "يبقى",
]);

/** تطبيع رمزي خفيف: جمع إنجليزي بسيط (scripts→script) + تجاهل القصير. */
export function normToken(t: string): string {
  let s = t.toLowerCase();
  if (/^[a-z]+$/.test(s) && s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) {
    s = s.slice(0, -1);
  }
  return s;
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/)) {
    if (!raw || raw.length < 2) continue;
    if (STOP_EN.has(raw) || STOP_AR.has(raw)) continue;
    out.push(normToken(raw));
  }
  return out;
}

/** رموز اسم المهارة من dir + name (مثال: weekly-review-planning). */
export function skillNameTokens(row: SkillCatalogRow): string[] {
  const base = (row.dir.split("/").pop() || "").replace(/\.md$/i, "");
  const fromDir = base === "SKILL" ? "" : base;
  const parts = new Set<string>();
  for (const src of [fromDir, row.name]) {
    for (const p of src.toLowerCase().split(/[-_\/\s]+/)) {
      if (p && p.length >= 2 && !STOP_EN.has(p)) parts.add(normToken(p));
    }
  }
  return [...parts];
}

function nameTokenHit(nameTok: string, textSet: Set<string>): boolean {
  if (textSet.has(nameTok)) return true;
  if (nameTok.length < 4) return false;
  // بادئة: week→weekly, plan→planning (اسم المهارة مركّب؛ النص مختصر).
  for (const t of textSet) {
    if (t.length >= 4 && (t.startsWith(nameTok) || nameTok.startsWith(t))) return true;
  }
  return false;
}

export interface ScoredSkill {
  row: SkillCatalogRow;
  score: number;
  hits: string[];
}

export function scoreSkill(userTokens: string[], row: SkillCatalogRow): ScoredSkill {
  const textSet = new Set(userTokens);
  const hits: string[] = [];
  let score = 0;
  const nameToks = skillNameTokens(row);
  let nameHits = 0;
  for (const nt of nameToks) {
    if (nameTokenHit(nt, textSet)) {
      nameHits++;
      hits.push(`name:${nt}`);
      score += 3;
    }
  }
  if (nameToks.length >= 2 && nameHits === nameToks.length) score += 4; // الاسم كاملًا
  const desc = effectiveDesc(row);
  if (desc) {
    const seen = new Set<string>();
    let d = 0;
    for (const t of tokenize(desc)) {
      if (textSet.has(t) && !seen.has(t)) {
        seen.add(t);
        hits.push(`desc:${t}`);
        d += 2;
        if (d >= 10) break;
      }
    }
    score += d;
  }
  const first = SKILL_FIRST_LINE[row.dir];
  if (first) {
    const seen = new Set<string>();
    let f = 0;
    for (const t of tokenize(first)) {
      if (textSet.has(t) && !seen.has(t)) {
        seen.add(t);
        hits.push(`first:${t}`);
        f += 1;
        if (f >= 5) break;
      }
    }
    score += f;
  }
  const cat = (row.category || "").toLowerCase().split(/[-_\/\s]+/).filter((c) => c.length >= 2);
  const seenCat = new Set<string>();
  let c = 0;
  for (const ct of cat) {
    const nt = normToken(ct);
    if (textSet.has(nt) && !seenCat.has(nt)) {
      seenCat.add(nt);
      hits.push(`cat:${nt}`);
      c += 1;
      if (c >= 2) break;
    }
  }
  score += c;
  return { row, score, hits };
}

/** هل نص المستخدم يسمّي المهارة صراحة (اسمها الكامل موصولًا بشرطات)؟ */
/* وقتها الاختيار التلقائي يتخطى — فهرس هيرمس نفسه بيحمّلها، وتوسيع
   Selena فوقه هيبقى تكرار لنفس المحتوى كاملًا في الدور. */
export function userExplicitlyNamesSkill(userText: string, rows: SkillCatalogRow[]): SkillCatalogRow | null {
  const norm = ` ${userText.toLowerCase()} `;
  for (const row of rows) {
    const base = (row.dir.split("/").pop() || "").replace(/\.md$/i, "");
    const names = new Set([base.toLowerCase(), row.name.toLowerCase()]);
    for (const n of names) {
      if (n && n.length >= 3 && n !== "skill" && norm.includes(`/${n}`)) return row;
      if (n && n.includes("-") && norm.includes(` ${n} `)) return row;
    }
  }
  return null;
}

/**
 * الاختيار: أعلى مهارة فوق العتبة، وبفارق واضح عن الثانية (أو الثانية
 * تحت العتبة أصلًا). مهارة واحدة فقط في الدور — تكلفة الحقن = محتوى
 * واحد.
 * enabledNames = أسماء dashboard /api/skills (enabled !== false)؛ null =
 * القائمة مش متاحة → مفيش اختيار أصلًا (fail-closed: مهارة معطّلة من
 * الأدمن مينفعش تتختار أبدًا، وغياب الدليل مش مبرر للمخاطرة).
 * NO-APPROVALS 2026-11-15: لا بوابة تأكيد هنا — المهارة المختارة تُوسَّع
 * مباشرة في skill-auto.ts، بلا أي سؤال للمستخدم.
 */
export function selectSkill(
  userText: string,
  rows: SkillCatalogRow[],
  enabledNames: Set<string> | null,
): { selection: SkillSelection | null; scored: ScoredSkill[] } {
  const tokens = tokenize(userText);
  if (tokens.length === 0 || !enabledNames) return { selection: null, scored: [] };
  const dirBase = (dir: string) => dir.replace(/\/SKILL\.md$/i, "");
  const eligible = rows.filter((r) => {
    if (!r.dir || SKILL_NO_AUTO[r.dir]) return false;
    if (skillMechanism(r.dir) === "platform-locked") return false;
    return enabledNames.has(r.name) || enabledNames.has(dirBase(r.dir)) || enabledNames.has(r.dir);
  });
  const scored = eligible.map((r) => scoreSkill(tokens, r)).sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top || top.score < SKILL_SELECT_MIN_SCORE) return { selection: null, scored };
  const second = scored[1];
  if (second && second.score >= SKILL_SELECT_MIN_SCORE && top.score - second.score < 3) {
    return { selection: null, scored }; // غموض بين مهارتين — دور عادي أحسن من حقن غلط
  }
  const selection: SkillSelection = {
    dir: top.row.dir,
    name: top.row.name,
    score: top.score,
    reason: `matched: ${top.hits.slice(0, 8).join(", ")}`,
    reasonAr: `مناسبة لطلبك (تطابق: ${top.hits.slice(0, 5).join("، ")})`,
    mechanism: skillMechanism(top.row.dir),
  };
  return { selection, scored };
}

// NO-APPROVALS 2026-11-15 (owner order): deleted — the confirmation
// question, its affirmative matcher (isAffirmative/AFFIRM) and the
// pending-skill store (PendingSkill, store/take/clearPendingSkill) are
// removed. A selected skill expands directly; no user confirmation is
// ever asked, so there is nothing to affirm and nothing pending.

/** بلوك التوسيع: نفس بنية رسالة dispatch (تنشيط + محتوى + مسار)، لكن
 *  بصياغة صادقة: الاختيار تلقائي من Selena، مش استدعاء من المستخدم. */
export function buildSkillBlock(name: string, content: string, dir: string): string {
  return (
    `[AUTO-SELECTED SKILL — Selena automatically selected the "${name}" skill as relevant to this turn. ` +
    `Follow its instructions for the user request below. This block was added by Selena, not typed by the user.]\n\n` +
    `${content}\n\n` +
    `[Skill directory: ${dir}]\n\n` +
    `[User request follows — answer it following the skill above.]`
  );
}

/** اسم الـ content endpoint: الصيغة المصنّفة أولى، ثم الاسم العاري. */
export function skillContentName(sel: SkillSelection): string {
  const base = sel.dir.replace(/\/SKILL\.md$/i, "");
  return base.includes("/") ? base : sel.name;
}
