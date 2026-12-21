// ═══════════════════════════════════════════════════════════════════
// SKILL-AUTO — تنسيق الاختيار + التوسيع لدور شات واحد (I/O هنا فقط).
// القنوات (كلها موجودة أصلًا، بلا تغيير في هيرمس):
// • الكتالوج: GET {SELENA_CATALOG_BASE}/skills?q= (خدمة 8942 — قراءة فقط)
// • التبديلات: GET dashboard /api/skills عبر gatewayCall (بنفس كوكي
//   المستخدم) — enabled !== false هو مصدر حقيقة التفعيل/التعطيل.
//   غياب القائمة = مفيش اختيار (fail-closed)، مش افتراض تفعيل.
// • المحتوى: GET dashboard /api/skills/content?name= (نفس القناة اللي
//   عارض SKILL.md بيستخدمها) — محتوى المهارة المختارة وحدها.
// • التقديم: prompt.submit بالنص الموسّع (ميثود مسموح للمستخدم العادي).
// الأمان:
// • السجن/العزل: الكود ده لا يلمس ملفات ولا مسارات ولا هيرمس نفسه —
//   مدخلاته نص الدور + كوكي المستخدم فقط. قراءة ملف مستخدم آخر تظل
//   محكومة بسور read_file في هيرمس (لم يُمسّ؛ لا يوجد Hermes diff
//   في هذه الخطوة أصلًا).
// • مفاتيح/أسرار: أسماء فقط في كل مكان (السجلات: dir + score فقط).
//   نص المستخدم نفسه لا يُسجَّل أبدًا.
// • NO-APPROVALS 2026-11-15 (owner order): لا سؤال تأكيد ولا سجل
//   معلّق — المهارة المختارة تُوسَّع مباشرة في نفس الدور.
// ═══════════════════════════════════════════════════════════════════
import { gatewayCall } from "./gateway";
import {
  selectSkill,
  userExplicitlyNamesSkill,
  buildSkillBlock,
  skillContentName,
  SKILL_CONTENT_CAP,
  type SkillCatalogRow,
  type SkillSelection,
} from "./skill-auto-select";

export type SkillAutoStatus =
  | "none"
  | "selected_expanded"
  | "expansion_failed_plain"
  | "catalog_unavailable_plain"
  | "toggle_unavailable_plain"
  | "explicit_name_plain";

export interface SkillAutoInfo {
  status: SkillAutoStatus;
  dir?: string;
  name?: string;
  score?: number;
  reason?: string;
  expandedChars?: number;
  mechanism?: string;
}

export interface SkillAutoResolution {
  /** نص الدور الموسّع (null = الدور يمشي عادي بنص المستخدم). */
  expandedText: string | null;
  /** محجوز لتوافق العقد — دائمًا null: لا سؤال تأكيد يُرسَّخ أبدًا
   *  (NO-APPROVALS 2026-11-15: لا سؤال تأكيد يُرسَّخ هنا؛ F7/F8 ما زالتا ساريتين). */
  assistantText: string | null;
  /** نص بديل للدور عند فشل التوسّع — null = نص المستخدم الحالي كما هو. */
  plainText: string | null;
  info: SkillAutoInfo;
}

const CATALOG_TTL_MS = 5 * 60 * 1000;
const TOGGLE_TTL_MS = 5 * 60 * 1000;

let catalogCache: { rows: SkillCatalogRow[]; ts: number } | null = null;
let toggleCache: { names: Set<string>; ts: number } | null = null;

function catalogBase(): string {
  return process.env.SELENA_CATALOG_BASE || "http://127.0.0.1:8942";
}

function cleanDesc(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.trim();
  if (t === ">" || t === ">-") return "";
  return t;
}

async function fetchCatalogRows(): Promise<SkillCatalogRow[] | null> {
  if (catalogCache && Date.now() - catalogCache.ts < CATALOG_TTL_MS) return catalogCache.rows;
  try {
    const res = await fetch(`${catalogBase()}/skills?q=`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { skills?: unknown } | null;
    if (!j || !Array.isArray(j.skills)) return null;
    const rows: SkillCatalogRow[] = [];
    for (const s of j.skills as Record<string, unknown>[]) {
      const dir = typeof s.dir === "string" ? s.dir : "";
      const name = typeof s.name === "string" ? s.name : "";
      if (!dir || !name) continue;
      rows.push({
        dir,
        name,
        desc: cleanDesc(s.desc),
        category: typeof s.category === "string" ? s.category : "",
      });
    }
    catalogCache = { rows, ts: Date.now() };
    return rows;
  } catch {
    return null;
  }
}

async function fetchEnabledNames(cookie: string): Promise<Set<string> | null> {
  if (toggleCache && Date.now() - toggleCache.ts < TOGGLE_TTL_MS) return toggleCache.names;
  try {
    const res = await gatewayCall("dashboard", "/api/skills", "GET", undefined, undefined, cookie, 8000);
    if (!res.ok || !Array.isArray(res.data)) return null;
    const names = new Set<string>();
    for (const s of res.data as Record<string, unknown>[]) {
      if (typeof s.name === "string" && s.name && s.enabled !== false) names.add(s.name);
    }
    toggleCache = { names, ts: Date.now() };
    return names;
  } catch {
    return null;
  }
}

async function fetchSkillContent(cookie: string, sel: SkillSelection): Promise<string | null> {
  try {
    const res = await gatewayCall(
      "dashboard",
      "/api/skills/content",
      "GET",
      undefined,
      { name: skillContentName(sel) },
      cookie,
      10000,
    );
    if (!res.ok) return null;
    const data = res.data as { content?: unknown } | null;
    if (!data || typeof data.content !== "string" || !data.content.trim()) return null;
    const content = data.content;
    return content.length > SKILL_CONTENT_CAP
      ? `${content.slice(0, SKILL_CONTENT_CAP)}\n\n[Skill content truncated at ${SKILL_CONTENT_CAP} chars by Selena.]`
      : content;
  } catch {
    return null;
  }
}

function logSkillAuto(info: SkillAutoInfo): void {
  // أبدًا نص المستخدم — dir + score فقط.
  console.log(
    `[skill-auto] status=${info.status} dir=${info.dir ?? "-"} score=${info.score ?? "-"} expandedChars=${info.expandedChars ?? "-"}`,
  );
}

/**
 * حلّ الاختيار لدور واحد. يُستدعى قبل فتح WS هيرمس (فلا يمسّ دورًا
 * قائمًا)، ويرجع إما نصًا موسّعًا أو لا شيء (دور عادي) — بلا أي سؤال
 * تأكيد في هذا المسار (NO-APPROVALS 2026-11-15؛ F7/F8 ما زالتا ساريتين).
 */
export async function resolveSkillAuto(args: {
  userText: string;
  sessionId: string;
  cookie: string;
}): Promise<SkillAutoResolution> {
  // sessionId stays in the args type for caller compatibility
  // (hermes-agent.ts passes it); it is no longer used — the per-session
  // pending-confirmation record is deleted with the gate.
  const { userText, cookie } = args;
  const none = (
    status: SkillAutoStatus,
    extra?: Partial<SkillAutoInfo>,
    plainText: string | null = null,
  ): SkillAutoResolution => {
    const info: SkillAutoInfo = { status, ...extra };
    logSkillAuto(info);
    return { expandedText: null, assistantText: null, plainText, info };
  };

  // 1) الكتالوج + التبديلات (فشل أيهما = دور عادي صادق، مش تخمين).
  const rows = await fetchCatalogRows();
  if (!rows) return none("catalog_unavailable_plain");
  const enabled = await fetchEnabledNames(cookie);
  if (!enabled) return none("toggle_unavailable_plain");

  // 2) تسمية صريحة من المستخدم → فهرس هيرمس يتولاها؛ بلا توسّع مزدوج.
  if (userExplicitlyNamesSkill(userText, rows)) {
    return none("explicit_name_plain");
  }

  // 3) اختيار تلقائي واحد.
  const { selection } = selectSkill(userText, rows, enabled);
  if (!selection) return none("none");

  // 4) توسّع صلب: محتوى المهارة وحدها + طلب المستخدم، كنص الدور.
  // NO-APPROVALS: بلا بوابة تأكيد — حتى المهارات الخارجية/المعتمدة
  // تُوسَّع مباشرة في نفس الدور.
  const content = await fetchSkillContent(cookie, selection);
  if (!content) return none("expansion_failed_plain", { dir: selection.dir, name: selection.name });
  const block = buildSkillBlock(selection.name, content, selection.dir);
  const expandedText = `${block}\n\n${userText}`;
  const info: SkillAutoInfo = {
    status: "selected_expanded",
    dir: selection.dir,
    name: selection.name,
    score: selection.score,
    reason: selection.reason,
    expandedChars: expandedText.length,
    mechanism: selection.mechanism,
  };
  logSkillAuto(info);
  return { expandedText, assistantText: null, plainText: null, info };
}
