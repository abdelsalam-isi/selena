// ─── Phase 4 (Selena like Muse): مهام المشرف / الأبناء ───────────────
// عرض فقط (render-only): هذه المكوّنات تعرض حالة مهام المشرف الحية
// (قائمة، رسالة توجيه، إلغاء، انتظار، قراءة نتيجة) ولا تحتوي أي منطق
// خلفية — كل البيانات تأتي من Hermes عبر /v1/muse/tasks/*، وكل الأفعال
// تمر عبر المسار الرفيع app/selena/api/muse-tasks/route.ts.
// تُركَّب داخل صفحة المهام الموجودة (components/selena/tasks/tasks-view.tsx
// + task-detail.tsx) — لا صفحة جديدة. التوصيل (store + استدعاء المسار
// عند فتح الصفحة + تحديث دوري عبر after_id) موصوف في FIX.md §5 ولم
// يُبنَ هنا: المكوّن props-only حتى يراجعه المالك.
// ────────────────────────────────────────────────────────────────────

import type {
  SupervisorChild,
  SupervisorChildResult,
  SupervisorChildStatus,
} from "@/lib/selena/supervisor-tasks";

export type { SupervisorChild, SupervisorChildResult, SupervisorChildStatus } from "@/lib/selena/supervisor-tasks";

const STATUS_AR: Record<SupervisorChildStatus, string> = {
  pending: "بانتظار البدء",
  running: "يعمل الآن",
  waiting_approval: "بانتظار موافقتك",
  done: "انتهى",
  failed: "فشل",
  cancelled: "أُلغي",
};

const STATUS_COLOR: Record<SupervisorChildStatus, string> = {
  pending: "#F4DE8A",
  running: "#DDB33F",
  waiting_approval: "#e8833a",
  done: "#7bc47f",
  failed: "#e5534b",
  cancelled: "#9a9a9a",
};

export function SupervisorChildCard({
  child,
  result,
  onSend,
  onCancel,
  onWait,
}: {
  child: SupervisorChild;
  result?: SupervisorChildResult | null;
  onSend: (childId: string, message: string) => void;
  onCancel: (childId: string) => void;
  onWait: (childId: string) => void;
}) {
  const running =
    child.status === "running" || child.status === "waiting_approval";
  const refs = result?.result?.artifact_refs ?? [];
  return (
    <div
      data-child-id={child.id}
      style={{
        border: "1px solid #A97820",
        borderRadius: 12,
        padding: 12,
        marginBottom: 10,
        background: "#10100F",
        color: "#F7F5EF",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <strong style={{ color: "#F4DE8A" }}>
          مهمة فرعية · {child.id.slice(0, 12)}…
        </strong>
        <span style={{ color: STATUS_COLOR[child.status] }}>
          {STATUS_AR[child.status]}
          {child.cancelling ? " — جارٍ الإلغاء…" : ""}
        </span>
      </div>
      <p style={{ margin: "8px 0", whiteSpace: "pre-wrap" }}>{child.brief}</p>
      {result?.result ? (
        <div style={{ marginTop: 8 }}>
          <div>{result.result.summary}</div>
          {refs.map((r) => (
            <div key={r.artifact_id} style={{ color: "#F4DE8A" }}>
              📎 مرجع: artifact:{r.artifact_id} ({r.kind}) — {r.path}
            </div>
          ))}
          <div style={{ opacity: 0.8, fontSize: 12 }}>
            الرموز: {result.result.tokens_in} دخل / {result.result.tokens_out}{" "}
            خرج
            {result.result.partial ? " · عمل جزئي محفوظ" : ""}
          </div>
        </div>
      ) : null}
      {running ? (
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button
            type="button"
            onClick={() => {
              const msg = window.prompt("رسالة توجيه للمهمة الفرعية:");
              if (msg) onSend(child.id, msg);
            }}
            style={btnStyle}
          >
            وجّه
          </button>
          <button
            type="button"
            onClick={() => onCancel(child.id)}
            style={btnStyle}
          >
            ألغِ
          </button>
          <button
            type="button"
            onClick={() => onWait(child.id)}
            style={btnStyle}
          >
            انتظر
          </button>
        </div>
      ) : null}
    </div>
  );
}

const btnStyle: React.CSSProperties = {
  background: "#A97820",
  color: "#10100F",
  border: "none",
  borderRadius: 8,
  padding: "6px 12px",
  cursor: "pointer",
};

export function SupervisorTasksList({
  children,
  results,
  tokens,
  onSend,
  onCancel,
  onWait,
}: {
  children: SupervisorChild[];
  results: Record<string, SupervisorChildResult | null>;
  tokens?: { total_in: number; total_out: number; total: number };
  onSend: (childId: string, message: string) => void;
  onCancel: (childId: string) => void;
  onWait: (childId: string) => void;
}) {
  if (children.length === 0) {
    return <p style={{ color: "#F7F5EF" }}>لا توجد مهام فرعية جارية.</p>;
  }
  return (
    <div>
      {tokens ? (
        <p style={{ color: "#F4DE8A" }}>
          الرموز لهذا التشغيل: {tokens.total_in} دخل / {tokens.total_out} خرج
          ({tokens.total} إجمالًا)
        </p>
      ) : null}
      {children.map((c) => (
        <SupervisorChildCard
          key={c.id}
          child={c}
          result={results[c.id]}
          onSend={onSend}
          onCancel={onCancel}
          onWait={onWait}
        />
      ))}
    </div>
  );
}
