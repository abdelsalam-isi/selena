// ═══════════════════════════════════════════════════════════════════
// T8 — تسميات أدوات هيرمس (مشترك بين الجسر والعميل): نفس الخريطة
// العربية بالظبط للبث الحي (hermes.tool SSE) وللترسيخ (Message.thinking
// = JSON مصفوفة [{tool,status,labelAr,detail}]) — الجسر (hermes-agent.ts)
// والعميل (client.ts/store.ts) الاتنين بيستخدموا الدوال دي عشان الرقايق
// الحية والمُرسّخة يطلعوا متطابقين. الموديول نقي: بلا أي استيراد سيرفر.
// ═══════════════════════════════════════════════════════════════════

/** عقد رقاقة الأداة — نفس شكل ToolEventUi في الواجهة وToolEvent في
 *  المحرك المحلي (توافق بنيوي كامل). */
export interface HermesToolEventRecord {
  tool: string;
  status: "running" | "done" | "failed";
  labelAr: string;
  detail?: string;
}

// ~٢٠ أداة هيرمس شائعة (أسماء tui_gateway الحقيقية) + MCP + fallback
export const HERMES_TOOL_LABELS: Record<string, string> = {
  read_file: "قراءة ملف",
  write_file: "كتابة ملف",
  patch: "تعديل ملف",
  search_files: "بحث في الملفات",
  tool_search: "بحث في الأدوات",
  tool_describe: "فحص أداة",
  tool_call: "تنفيذ أداة",
  execute_code: "تنفيذ كود",
  terminal: "تنفيذ أوامر",
  web_search: "بحث في الإنترنت",
  web_extract: "قراءة صفحة ويب",
  image_generate: "توليد صورة",
  vision_analyze: "تحليل صورة",
  text_to_speech: "تحويل نص لكلام",
  delegate_task: "تفويض مهمة فرعية",
  memory: "ذاكرة",
  fact_store: "تخزين حقائق",
  browser_exec: "متصفح",
  computer_use: "تحكم بالجهاز",
  cronjob_manage: "مهام مجدولة",
};

const MCP_PREFIX = "mcp__";

/** التسمية العربية لاسم أداة هيرمس: mcp__<server>__<tool> →
 *  «MCP — <server>/<tool>» · معروفة → تسميتها · وإلا «أداة: <name>». */
export function hermesToolLabel(name: string): string {
  const n = (name || "").trim();
  if (!n) return "أداة";
  if (n.startsWith(MCP_PREFIX)) {
    const parts = n.slice(MCP_PREFIX.length).split("__").filter(Boolean);
    if (parts.length >= 2) return `MCP — ${parts[0]}/${parts.slice(1).join("/")}`;
    if (parts.length === 1) return `MCP — ${parts[0]}`;
  }
  return HERMES_TOOL_LABELS[n] ?? `أداة: ${n}`;
}

const DETAIL_CAP = 120;

// مفاتيح الوسائط اللي بتوصف النداء بأقصر شكل (المسار/التعبير/الأمر…)
// — expression أولًا عشان أدوات MCP الحاسبة، path بعده لملفات القراءة.
const DETAIL_KEYS = [
  "expression", "expr", "path", "file_path", "filepath", "query", "command",
  "cmd", "code", "input", "url", "text", "prompt", "pattern", "name",
];

/** ملخص قصير لوسائط الأداة (≤120 حرف): المسار لقراءة/كتابة الملفات،
 *  التعبير لأدوات MCP الحاسبة، وإلا رأس JSON للوسائط. undefined لو
 *  مفيش وسائط مفهومة. args ممكن تكون object أو JSON string (MCP بيبعت
 *  string أحيانًا) أو قيمة خام. */
export function hermesToolDetail(name: string, args: unknown): string | undefined {
  let obj: Record<string, unknown> | null = null;
  let raw: string | null = null;
  if (typeof args === "string") {
    const s = args.trim();
    if (!s) return undefined;
    // JSON string (شكل MCP الشائع) → نفكه؛ وإلا النص نفسه هو الملخص
    try {
      const p = JSON.parse(s) as unknown;
      if (p && typeof p === "object" && !Array.isArray(p)) obj = p as Record<string, unknown>;
      else raw = s;
    } catch {
      raw = s;
    }
  } else if (args && typeof args === "object" && !Array.isArray(args)) {
    obj = args as Record<string, unknown>;
  } else if (args !== null && args !== undefined) {
    raw = String(args);
  }
  // أدوات الملفات: المسار هو الملخص (متقدم على الباقي)
  const keys =
    name === "read_file" || name === "write_file" || name === "patch"
      ? ["path", "file_path", "filepath", ...DETAIL_KEYS]
      : DETAIL_KEYS;
  let head = "";
  if (obj) {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "string" && v.trim()) { head = v.trim(); break; }
      if (typeof v === "number" && Number.isFinite(v)) { head = String(v); break; }
    }
    if (!head) {
      try { head = JSON.stringify(obj); } catch { head = ""; }
    }
  } else if (raw) {
    head = raw;
  }
  if (!head) return undefined;
  return head.length > DETAIL_CAP ? `${head.slice(0, DETAIL_CAP - 1)}…` : head;
}

/** حدث رقاقة جاهز من إطار hermes.tool — نفس الدالة في الجسر والعميل. */
export function hermesToolEventRecord(
  name: string,
  phase: "start" | "complete" | "error",
  args: unknown,
): HermesToolEventRecord {
  return {
    tool: name,
    status: phase === "start" ? "running" : phase === "error" ? "failed" : "done",
    labelAr: hermesToolLabel(name),
    detail: hermesToolDetail(name, args),
  };
}

/** دمج حدث أداة في قائمة الرقايق: start → إضافة في الآخر · complete →
 *  قلب آخر رقاقة running بنفس اسم الأداة (LIFO) مع الاحتفاظ بتفاصيل
 *  البدء لو الاكتمال جاي بدون وسائط. نفس المنطق في الجسر (الترسيخ)
 *  والعميل (البث الحي) عشان الحي = المُرسّخ. */
export function mergeHermesToolEvent(
  list: HermesToolEventRecord[],
  ev: HermesToolEventRecord,
): HermesToolEventRecord[] {
  if (ev.status === "running") return [...list, ev];
  for (let i = list.length - 1; i >= 0; i--) {
    const cur = list[i]!;
    if (cur.tool === ev.tool && cur.status === "running") {
      const next = [...list];
      next[i] = {
        ...ev,
        labelAr: ev.labelAr || cur.labelAr,
        detail: ev.detail ?? cur.detail,
      };
      return next;
    }
  }
  return [...list, ev];
}

/** نص حالة قصير من حمولة status.update (≤80 حرف): أول حقل نصي من
 *  text/status/message — null لو مفيش نص مفهوم (بنتجاهله). */
export function hermesStatusText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  for (const k of ["text", "status", "message"]) {
    const v = p[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 80);
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// (IMPL-20261017 · W2-A) الوكلاء الفرعيون — حالة التفويض لكل رسالة.
// نفس مبدأ رقايق الأدوات فوق: الموديول نقي (بلا استيراد سيرفر) عشان
// الجسر (hermes-agent.ts: بث SSE + ترسيخ moaMeta) والعميل (store.ts /
// client.ts: البث الحي + الـreplay + الترطيب من التاريخ) يستخدموا نفس
// الدوال — فالحي = المُرسّخ بالظبط. عقد السلك من W1-K §11:
// subagent.spawn_requested|start|progress|thinking|tool|complete على
// WS دور هيرمس + subagent.list للتوفيق + علامة اكتمال الوحدات الخلفية
// (display_kind=async_delegation_complete).
// ═══════════════════════════════════════════════════════════════════

/** تصنيف حالة الوكيل الفرعي — نفس تقسيم SubagentStatus في هيرمس
 *  (queued|running|completed|failed|error|timeout|interrupted) + stalled
 *  (الوحدات الخلفية اللي اتفرض إنهائها بعد سكون — W1-K §11.3). */
export type DelegationChildStatus =
  | "queued" | "running" | "completed" | "failed" | "error" | "timeout" | "interrupted" | "stalled";

/** الحالات النهائية — بعد كده مفيش توجيه/إيقاف (أزرار الكارت بتتعطل). */
export const DELEGATION_TERMINAL: ReadonlySet<string> = new Set([
  "completed", "failed", "error", "timeout", "interrupted", "stalled",
]);

/** صف وكيل فرعي واحد داخل كارت التفويض (كل الحقول الاختيارية دفاعية
 *  إلا subagent_id/goal/status). */
export interface DelegationChild {
  subagent_id: string;
  goal: string;
  model?: string;
  status: DelegationChildStatus;
  tool_count?: number;
  last_tool?: string;
  tokens?: number;
  cost_usd?: number;
  duration_ms?: number;
  exit_reason?: string;
  error?: string;
  steerQueued?: boolean;
  /** من roster هيرمس (subagent.list) — تعطيل زرار «وجّه» لما بيكون false */
  accepting_steer?: boolean;
  depth?: number;
  task_index?: number;
}

/** حالة التفويض المعلّقة على رسالة المساعد: {id, tasks} + علامة
 *  اكتمال الوحدات الخلفية لما توصل. */
export interface DelegationCompleteMarker {
  display_text?: string;
  task_count?: number;
  completed_count?: number;
  failed_count?: number;
  duration_seconds?: number;
}

export interface DelegationState {
  id: string;
  tasks: DelegationChild[];
  completed?: DelegationCompleteMarker;
}

/** حدث hermes.subagent على SSE — الشكل الموحد اللي الجسر بيبعته
 *  والعميل بيستهلكه (حي + replay + ترطيب). */
export interface SubagentSseEvent {
  type: "hermes.subagent";
  event:
    | "spawn_requested" | "start" | "progress" | "thinking" | "tool"
    | "complete" | "roster" | "delegation_complete";
  subagent_id?: string;
  parent_id?: string;
  delegation_id?: string;
  depth?: number;
  goal?: string;
  task_index?: number;
  task_count?: number;
  model?: string;
  status?: string;
  tool_count?: number;
  tool_name?: string;
  tool_preview?: string;
  input_tokens?: number;
  output_tokens?: number;
  api_calls?: number;
  cost_usd?: number;
  duration_seconds?: number;
  duration_ms?: number;
  exit_reason?: string;
  error?: string;
  summary?: string;
  // roster فقط
  subagents?: unknown[];
  // delegation_complete فقط
  display_text?: string;
  completed_count?: number;
  failed_count?: number;
}

// ── مساعدات استخراج دفاعية (كل حقول السلك اختيارية — W1-K §2.1) ──
const subNum = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const subStr = (v: unknown, cap = 400): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, cap) : undefined;

/** تطبيع نص الحالة لتصنيف DelegationChildStatus — المرادفات الشائعة
 *  + الأجانب بيتسقطوا على completed للـcomplete وrunning لغيره. */
export function normalizeDelegationStatus(raw: unknown, isComplete = false): DelegationChildStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "queued" || s === "running" || s === "completed" || s === "failed" ||
      s === "error" || s === "timeout" || s === "interrupted" || s === "stalled") {
    return s as DelegationChildStatus;
  }
  if (s === "success" || s === "done" || s === "ok") return "completed";
  if (s === "cancelled" || s === "canceled" || s === "cancel" || s === "abort" || s === "aborted") return "interrupted";
  if (s === "stall") return "stalled";
  return isComplete ? "completed" : "running";
}

/** مفتاح الوكيل الفرعي: subagent_id لو موجود · وإلا فهرس المهمة
 *  (spawn_requested ممكن يسبق توليد المعرف). */
function childKey(ev: SubagentSseEvent): string {
  return subStr(ev.subagent_id, 120) ?? `task-${subNum(ev.task_index) ?? 0}`;
}

/** تطبيق حدث subagent.* واحد على حالة التفويض (نسخ غير قابلة
 *  للتغيير — نفس نمط mergeHermesToolEvent). */
export function applyDelegationEvent(
  state: DelegationState | null | undefined,
  ev: SubagentSseEvent,
): DelegationState {
  if (!ev || typeof ev !== "object") return state ?? { id: "", tasks: [] };

  // roster (subagent.list) — توفيق الأبناء الحيين بدون مسح المنتهين
  if (ev.event === "roster") return mergeDelegationRoster(state, ev.subagents);

  // علامة اكتمال الوحدات الخلفية — ملخص + قفل الأبناء الجارين
  if (ev.event === "delegation_complete") {
    if (!state) {
      return { id: subStr(ev.delegation_id, 120) ?? "", tasks: [] };
    }
    const tasks = state.tasks.map((t) =>
      DELEGATION_TERMINAL.has(t.status)
        ? t
        : { ...t, status: "completed" as DelegationChildStatus, accepting_steer: false }
    );
    return {
      ...state,
      tasks,
      completed: {
        display_text: subStr(ev.display_text, 400),
        task_count: subNum(ev.task_count),
        completed_count: subNum(ev.completed_count),
        failed_count: subNum(ev.failed_count),
        duration_seconds: subNum(ev.duration_seconds),
      },
    };
  }

  // أحداث الطفل الواحد
  const key = childKey(ev);
  const goal = subStr(ev.goal, 300);
  const isComplete = ev.event === "complete";
  const status = normalizeDelegationStatus(ev.status, isComplete);
  const durationMs =
    subNum(ev.duration_ms) ??
    (subNum(ev.duration_seconds) != null ? Math.round((subNum(ev.duration_seconds) ?? 0) * 1000) : undefined);
  const tokensIn = subNum(ev.input_tokens);
  const tokensOut = subNum(ev.output_tokens);
  const tokens =
    tokensIn != null || tokensOut != null ? (tokensIn ?? 0) + (tokensOut ?? 0) : undefined;
  const base = state ?? {
    id: subStr(ev.delegation_id, 120) ?? `dlg-${key}`,
    tasks: [] as DelegationChild[],
  };
  const idx = base.tasks.findIndex((t) => t.subagent_id === key);
  const prev: DelegationChild | undefined = base.tasks[idx];
  const next: DelegationChild = {
    subagent_id: key,
    goal: goal ?? prev?.goal ?? "",
    model: subStr(ev.model, 120) ?? prev?.model,
    // spawn_requested → queued · start/tool/progress/thinking → running · complete → الحالة النهائية
    status:
      ev.event === "spawn_requested" ? "queued"
      : isComplete ? status
      : prev && DELEGATION_TERMINAL.has(prev.status) && ev.event !== "start" ? prev.status
      : "running",
    tool_count: subNum(ev.tool_count) ?? prev?.tool_count,
    last_tool: subStr(ev.tool_name ?? ev.tool_preview, 120) ?? prev?.last_tool,
    tokens: tokens ?? prev?.tokens,
    cost_usd: subNum(ev.cost_usd) ?? prev?.cost_usd,
    duration_ms: durationMs ?? prev?.duration_ms,
    exit_reason: subStr(ev.exit_reason, 120) ?? prev?.exit_reason,
    error: subStr(ev.error ?? (isComplete ? ev.summary : undefined), 300) ?? prev?.error,
    steerQueued: ev.event === "complete" ? undefined : prev?.steerQueued,
    accepting_steer: isComplete ? false : prev?.accepting_steer,
    depth: subNum(ev.depth) ?? prev?.depth,
    task_index: subNum(ev.task_index) ?? prev?.task_index,
  };
  // نضيف الحقول المعرفة فقط (نفس روح عقد الواجهة — بلا nulls)
  for (const k of Object.keys(next) as Array<keyof DelegationChild>) {
    if (next[k] === undefined) delete next[k];
  }
  const tasks = idx >= 0
    ? base.tasks.map((t, i) => (i === idx ? { ...t, ...next } : t))
    : [...base.tasks, next];
  const id = subStr(ev.delegation_id, 120) ?? base.id;
  return { ...base, id, tasks };
}

/** دمج roster هيرمس (subagent.list → subagents[]) في الحالة: تحديث
 *  الموجودين + إضافة الجارين الجدد — بلا مسح (السجل الحي بينسى
 *  المنتهين أصلاً فمفيش لازم نمسحهم من الكارت). */
export function mergeDelegationRoster(
  state: DelegationState | null | undefined,
  rows: unknown,
): DelegationState {
  if (!Array.isArray(rows)) return state ?? { id: "", tasks: [] };
  let base = state ?? { id: "", tasks: [] as DelegationChild[] };
  for (const raw of rows.slice(0, 40)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const sid = subStr(r.subagent_id, 120);
    if (!sid) continue;
    const goal = subStr(r.goal, 300) ?? "";
    const status = normalizeDelegationStatus(r.status);
    const idx = base.tasks.findIndex((t) => t.subagent_id === sid);
    const prev = idx >= 0 ? base.tasks[idx] : undefined;
    const child: DelegationChild = {
      subagent_id: sid,
      goal: goal || prev?.goal || "",
      model: subStr(r.model, 120) ?? prev?.model,
      status: prev && DELEGATION_TERMINAL.has(prev.status) ? prev.status : status,
      tool_count: subNum(r.tool_count) ?? prev?.tool_count,
      last_tool: subStr(r.last_tool, 120) ?? prev?.last_tool,
      tokens: prev?.tokens,
      cost_usd: prev?.cost_usd,
      duration_ms: prev?.duration_ms,
      accepting_steer: typeof r.accepting_steer === "boolean" ? r.accepting_steer : prev?.accepting_steer,
      depth: subNum(r.depth) ?? prev?.depth,
    };
    for (const k of Object.keys(child) as Array<keyof DelegationChild>) {
      if (child[k] === undefined) delete child[k];
    }
    base = idx >= 0
      ? { ...base, tasks: base.tasks.map((t, i) => (i === idx ? { ...t, ...child } : t)) }
      : { ...base, tasks: [...base.tasks, child] };
    if (!base.id) base = { ...base, id: subStr(r.delegation_id, 120) ?? base.id };
  }
  return base;
}

/** ترطيب دفاعي لصورة التفويض المُرسّخة (moaMeta.delegation) — null لو
 *  الصورة مش مفهومة (رسايل قديمة/تالفة). */
export function normalizeDelegationSnapshot(raw: unknown): DelegationState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.tasks) || !r.tasks.length) return null;
  const tasks: DelegationChild[] = [];
  for (const t of r.tasks.slice(0, 40)) {
    if (!t || typeof t !== "object") continue;
    const c = t as Record<string, unknown>;
    const sid = subStr(c.subagent_id, 120);
    if (!sid) continue;
    const child: DelegationChild = {
      subagent_id: sid,
      goal: subStr(c.goal, 300) ?? "",
      model: subStr(c.model, 120),
      status: normalizeDelegationStatus(c.status, true),
      tool_count: subNum(c.tool_count),
      last_tool: subStr(c.last_tool, 120),
      tokens: subNum(c.tokens),
      cost_usd: subNum(c.cost_usd),
      duration_ms: subNum(c.duration_ms),
      exit_reason: subStr(c.exit_reason, 120),
      error: subStr(c.error, 300),
      steerQueued: typeof c.steerQueued === "boolean" ? c.steerQueued : undefined,
      accepting_steer: typeof c.accepting_steer === "boolean" ? c.accepting_steer : undefined,
      depth: subNum(c.depth),
      task_index: subNum(c.task_index),
    };
    for (const k of Object.keys(child) as Array<keyof DelegationChild>) {
      if (child[k] === undefined) delete child[k];
    }
    tasks.push(child);
  }
  if (!tasks.length) return null;
  const cm = r.completed;
  return {
    id: subStr(r.id, 120) ?? "",
    tasks,
    completed: cm && typeof cm === "object" && !Array.isArray(cm)
      ? {
          display_text: subStr((cm as Record<string, unknown>).display_text, 400),
          task_count: subNum((cm as Record<string, unknown>).task_count),
          completed_count: subNum((cm as Record<string, unknown>).completed_count),
          failed_count: subNum((cm as Record<string, unknown>).failed_count),
          duration_seconds: subNum((cm as Record<string, unknown>).duration_seconds),
        }
      : undefined,
  };
}

/** هل في وكيل فرعي لسه شغال؟ (نبض الكارت + زرار «أوقف الكل») */
export function delegationHasLive(tasks: DelegationChild[]): boolean {
  return tasks.some((t) => !DELEGATION_TERMINAL.has(t.status));
}
