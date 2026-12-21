// ─── Phase 4 (Selena like Muse) — مهام المشرف / الأبناء ───────────────
// موديول نقي (بلا أي استيراد سيرفر — نفس نمط hermes-tool-labels):
// أنواع مهام المشرف + تطبيع صفوف البوابة + مخفّض أحداث `muse_events`
// (applySupervisorEvent) اللي بيتبع applyDelegationEvent بالظبط:
// دالة نقية (state, event) => state جديد، نسخ غير قابلة للتغيير، كل
// الوصول دفاعي، والطفل المنتهي لا يرجع أبدًا لحالة شغالة.
// البيانات كلها من هيرمس عبر المسار الرفيع /selena/api/muse-tasks
// (المصادقة هناك، والتخزين كله في هيرمس) — العميل هنا لا يرسل أي
// معرّف مالك أبدًا، فلا يمكن لعرض مستخدم أن يرى مهام مستخدم آخر.
// ────────────────────────────────────────────────────────────────────

export type SupervisorChildStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "done"
  | "failed"
  | "cancelled";

export const SUPERVISOR_CHILD_STATUSES: SupervisorChildStatus[] = [
  "pending",
  "running",
  "waiting_approval",
  "done",
  "failed",
  "cancelled",
];

export const SUPERVISOR_TERMINAL_STATUSES: ReadonlySet<SupervisorChildStatus> =
  new Set(["done", "failed", "cancelled"]);

export function isSupervisorChildRunning(status: SupervisorChildStatus): boolean {
  return status === "pending" || status === "running" || status === "waiting_approval";
}

export interface SupervisorChild {
  id: string;
  status: SupervisorChildStatus;
  brief: string;
  result_ref?: string | null;
  live?: boolean;
  cancelling?: boolean;
  created_at?: number;
  updated_at?: number;
}

export interface SupervisorChildResult {
  child_task_id: string;
  status: SupervisorChildStatus;
  result_ref?: string | null;
  result?: {
    status: string;
    summary: string;
    artifact_refs: { artifact_id: string; kind: string; path: string }[];
    tokens_in: number;
    tokens_out: number;
    partial?: boolean;
    error?: string;
  } | null;
}

export interface SupervisorRun {
  id: string;
  status: SupervisorChildStatus;
  brief: string;
  created_at?: number;
  updated_at?: number;
}

export interface SupervisorTokens {
  supervisor_task_id: string;
  per_task: { task_id: string; tokens_in: number; tokens_out: number; model: string }[];
  total_in: number;
  total_out: number;
  total: number;
}

/** صف حدث واحد من سجل `muse_events` كما يرجعه `?view=events`. */
export interface SupervisorEventRow {
  id: number;
  task_id: string;
  kind: string;
  payload?: Record<string, unknown> | string | null;
  created_at?: number;
}

// ─── أدوات دفاعية صغيرة ────────────────────────────────────────────

function subStr(v: unknown, cap = 2000): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t) return undefined;
  return t.length > cap ? `${t.slice(0, cap - 1)}…` : t;
}

function subNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string" && v.trim()) {
    try {
      const p: unknown = JSON.parse(v);
      if (p && typeof p === "object" && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeStatus(v: unknown, fallback: SupervisorChildStatus = "pending"): SupervisorChildStatus {
  const s = typeof v === "string" ? v.toLowerCase() : "";
  return (SUPERVISOR_CHILD_STATUSES as string[]).includes(s)
    ? (s as SupervisorChildStatus)
    : fallback;
}

/** ملخص المهمة: صف `muse_tasks` يحمل `brief` نصًا (brief.text())؛
 *  حدث `child:spawn` يحمل `brief` ككائن من ٤ أجزاء — نقبل الشكلين. */
function briefText(v: unknown): string {
  if (typeof v === "string") return v.slice(0, 2000);
  const r = asRecord(v);
  if (r) {
    const task = subStr(r.task, 2000);
    if (task) return task;
    const joined = ["task", "context", "constraints", "expected_return"]
      .map((k) => subStr(r[k], 500))
      .filter(Boolean)
      .join(" — ");
    if (joined) return joined.slice(0, 2000);
  }
  return "";
}

// ─── التطبيع (صفوف البوابة → أنواع العرض) ──────────────────────────

export function normalizeSupervisorChild(raw: unknown): SupervisorChild | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = subStr(r.id, 120);
  if (!id) return null;
  return {
    id,
    status: normalizeStatus(r.status, "pending"),
    brief: briefText(r.brief) || subStr(r.goal, 2000) || subStr(r.task, 2000) || "",
    result_ref: typeof r.result_ref === "string" ? r.result_ref : null,
    live: typeof r.live === "boolean" ? r.live : undefined,
    cancelling: typeof r.cancelling === "boolean" ? r.cancelling : undefined,
    created_at: subNum(r.created_at),
    updated_at: subNum(r.updated_at),
  };
}

export function normalizeSupervisorRun(raw: unknown): SupervisorRun | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = subStr(r.id, 120);
  if (!id) return null;
  return {
    id,
    status: normalizeStatus(r.status, "pending"),
    brief: briefText(r.brief) || subStr(r.goal, 2000) || "",
    created_at: subNum(r.created_at),
    updated_at: subNum(r.updated_at),
  };
}

export function normalizeSupervisorResult(raw: unknown): SupervisorChildResult | null {
  const r = asRecord(raw);
  if (!r) return null;
  const childId = subStr(r.child_task_id, 120) ?? subStr(r.id, 120);
  if (!childId) return null;
  const res = asRecord(r.result);
  let result: SupervisorChildResult["result"] = null;
  if (res) {
    const refs: { artifact_id: string; kind: string; path: string }[] = [];
    const rawRefs = res.artifact_refs;
    if (Array.isArray(rawRefs)) {
      for (const item of rawRefs.slice(0, 50)) {
        const a = asRecord(item);
        if (!a) continue;
        const artifactId = subStr(a.artifact_id, 120);
        if (!artifactId) continue;
        refs.push({
          artifact_id: artifactId,
          kind: subStr(a.kind, 80) ?? "",
          path: subStr(a.path, 500) ?? "",
        });
      }
    }
    result = {
      status: subStr(res.status, 80) ?? "",
      summary: typeof res.summary === "string" ? res.summary.slice(0, 4000) : "",
      artifact_refs: refs,
      tokens_in: subNum(res.tokens_in) ?? 0,
      tokens_out: subNum(res.tokens_out) ?? 0,
      partial: typeof res.partial === "boolean" ? res.partial : undefined,
      error: typeof res.error === "string" ? res.error.slice(0, 500) : undefined,
    };
  }
  return {
    child_task_id: childId,
    status: normalizeStatus(r.status, "pending"),
    result_ref: typeof r.result_ref === "string" ? r.result_ref : null,
    result,
  };
}

export function normalizeSupervisorTokens(raw: unknown): SupervisorTokens | null {
  const r = asRecord(raw);
  if (!r) return null;
  const perTask: SupervisorTokens["per_task"] = [];
  if (Array.isArray(r.per_task)) {
    for (const item of r.per_task.slice(0, 100)) {
      const p = asRecord(item);
      if (!p) continue;
      const taskId = subStr(p.task_id, 120);
      if (!taskId) continue;
      perTask.push({
        task_id: taskId,
        tokens_in: subNum(p.tokens_in) ?? 0,
        tokens_out: subNum(p.tokens_out) ?? 0,
        model: subStr(p.model, 120) ?? "",
      });
    }
  }
  const totalIn = subNum(r.total_in) ?? perTask.reduce((a, p) => a + p.tokens_in, 0);
  const totalOut = subNum(r.total_out) ?? perTask.reduce((a, p) => a + p.tokens_out, 0);
  return {
    supervisor_task_id: subStr(r.supervisor_task_id, 120) ?? "",
    per_task: perTask,
    total_in: totalIn,
    total_out: totalOut,
    total: subNum(r.total) ?? totalIn + totalOut,
  };
}

export function normalizeSupervisorEvent(raw: unknown): SupervisorEventRow | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = subNum(r.id);
  const taskId = subStr(r.task_id, 120);
  const kind = subStr(r.kind, 120);
  if (id === undefined || !taskId || !kind) return null;
  return { id, task_id: taskId, kind, payload: asRecord(r.payload) ?? undefined, created_at: subNum(r.created_at) };
}

/** أكبر معرّف حدث في القائمة — مؤشر `after_id` للاستطلاع التالي. */
export function supervisorEventCursor(events: SupervisorEventRow[]): number {
  let max = 0;
  for (const ev of events) if (ev.id > max) max = ev.id;
  return max;
}

// ─── مخفّض الأحداث (يتبع applyDelegationEvent) ─────────────────────

/**
 * تطبيق حدث `muse_events` واحد على قائمة أبناء التشغيل — دالة نقية.
 * أنواع الأحداث (من agent/muse_supervisor.py):
 * `child:spawn` → إضافة الطفل (أو تحديثه) بحالته الحية؛
 * `child:steer` → لا يغيّر الحالة (التوجيه يُسلَّم، لا يُبدّل الحالة)؛
 * `child:cancel_requested` → علّم `cancelling`؛
 * `child:done` → `done` + `result_ref` من الحمولة؛
 * `child:cancelled` → `cancelled`؛ `child:failed` / `child:interrupted`
 * → `failed`؛ `supervisor:synthesis` وأنواع أخرى → بلا تغيير.
 * الطفل المنتهي لا يرجع أبدًا لحالة شغالة (نفس حارس applyDelegationEvent).
 */
export function applySupervisorEvent(
  children: SupervisorChild[],
  ev: SupervisorEventRow | null | undefined,
): SupervisorChild[] {
  if (!ev || typeof ev !== "object") return children;
  const kind = ev.kind;
  const childId = ev.task_id;
  if (!childId) return children;
  const payload = asRecord(ev.payload) ?? {};
  const idx = children.findIndex((c) => c.id === childId);
  const prev = idx >= 0 ? children[idx] : undefined;

  // أحداث لا تمسّ حالة طفل بعينه
  if (kind === "child:steer" || kind === "supervisor:synthesis") return children;

  let next: SupervisorChild | null = null;
  if (kind === "child:spawn") {
    const brief = briefText(payload.brief) || prev?.brief || "";
    next = {
      id: childId,
      status: prev && SUPERVISOR_TERMINAL_STATUSES.has(prev.status) ? prev.status : "pending",
      brief,
      result_ref: prev?.result_ref ?? null,
      live: true,
      cancelling: false,
      created_at: prev?.created_at,
      updated_at: prev?.updated_at,
    };
  } else if (kind === "child:cancel_requested") {
    if (!prev) return children;
    if (SUPERVISOR_TERMINAL_STATUSES.has(prev.status)) return children;
    next = { ...prev, cancelling: true };
  } else if (kind === "child:done") {
    if (!prev) return children;
    next = {
      ...prev,
      status: "done",
      result_ref: typeof payload.result_ref === "string" ? payload.result_ref : prev.result_ref ?? null,
      live: false,
      cancelling: false,
    };
  } else if (kind === "child:cancelled") {
    if (!prev) return children;
    next = { ...prev, status: "cancelled", live: false, cancelling: false };
  } else if (kind === "child:failed" || kind === "child:interrupted") {
    if (!prev) return children;
    next = { ...prev, status: "failed", live: false, cancelling: false };
  } else {
    return children;
  }

  if (!next) return children;
  // حارس النهاية: لا عودة من حالة نهائية لحالة شغالة
  if (prev && SUPERVISOR_TERMINAL_STATUSES.has(prev.status) && isSupervisorChildRunning(next.status)) {
    return children;
  }
  return idx >= 0
    ? children.map((c, i) => (i === idx ? (next as SupervisorChild) : c))
    : [...children, next];
}

/** تطبيق قائمة أحداث بالترتيب (المخفّض يُستدعى حدثًا حدثًا). */
export function applySupervisorEvents(
  children: SupervisorChild[],
  events: SupervisorEventRow[],
): SupervisorChild[] {
  let next = children;
  for (const ev of events) next = applySupervisorEvent(next, ev);
  return next;
}
