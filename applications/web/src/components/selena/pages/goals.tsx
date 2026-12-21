// ═══════════════════════════════════════════════════════════════════
// صفحة الأهداف (🎯) — Phase 2 (Selena like Muse).
// العرض فقط: الأهداف مخزنة في هيرمس (GOALS.md + صف Task دائم) وتتقرأ
// وتتعدل من هنا عبر /selena/api/muse-goals. مفيش بيانات وهمية —
// الفشل/الفراغ = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
} from "./page-kit";
import { Input } from "@/components/ui/input";

type GoalStatus = "active" | "blocked" | "done" | "cancelled";

interface Goal {
  id: string;
  title: string;
  status: GoalStatus;
  plan?: string;
  next_action?: string;
  blocked_on?: string;
  created?: string;
  updated?: string;
}

const STATUS_LABEL: Record<GoalStatus, string> = {
  active: "نشط",
  blocked: "متعطل",
  done: "تم",
  cancelled: "ملغي",
};

export default function GoalsPage() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [newTitle, setNewTitle] = useState("");
  const [newPlan, setNewPlan] = useState("");
  const [newNext, setNewNext] = useState("");

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/muse-goals", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as { goals?: Goal[] } | null;
        if (!alive) return;
        if (!res.ok || !j || !Array.isArray(j.goals)) throw new Error("تعذر تحميل الأهداف");
        setGoals(j.goals);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الأهداف");
        setGoals([]);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  async function callApi(
    method: string,
    path: string,
    body?: Record<string, unknown>
  ): Promise<boolean> {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(j?.error?.message ?? "تعذر تنفيذ الطلب");
      }
      return true;
    } catch (err) {
      setError((err as Error).message ?? "تعذر تنفيذ الطلب");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function createGoal() {
    const title = newTitle.trim();
    if (!title) return;
    const ok = await callApi("POST", "/selena/api/muse-goals", {
      title,
      plan: newPlan.trim(),
      next_action: newNext.trim(),
    });
    if (ok) {
      setNewTitle("");
      setNewPlan("");
      setNewNext("");
      setNotice("تم إنشاء الهدف");
      refresh();
    }
  }

  async function setStatus(goal: Goal, status: GoalStatus) {
    if (goal.status === status) return;
    const ok = await callApi("PATCH", `/selena/api/muse-goals?id=${encodeURIComponent(goal.id)}`, {
      status,
    });
    if (ok) refresh();
  }

  async function saveFields(goal: Goal, fields: Partial<Goal>) {
    const ok = await callApi("PATCH", `/selena/api/muse-goals?id=${encodeURIComponent(goal.id)}`, fields);
    if (ok) {
      setNotice("تم حفظ التعديل");
      refresh();
    }
  }

  async function deleteGoal(goal: Goal) {
    if (!window.confirm(`حذف الهدف «${goal.title}» نهائيًا؟`)) return;
    const ok = await callApi("DELETE", `/selena/api/muse-goals?id=${encodeURIComponent(goal.id)}`);
    if (ok) refresh();
  }

  const active = goals.filter((g) => g.status === "active").length;
  const blocked = goals.filter((g) => g.status === "blocked").length;
  const done = goals.filter((g) => g.status === "done").length;

  return (
    <PageFrame
      title="الأهداف"
      icon="🎯"
      subtitle="أهدافك وخططها — سيلينا بتقراها كل رد وبتتابع تقدمها"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}
      {notice ? (
        <p className="mb-3 rounded-2xl border border-emerald-300/25 bg-emerald-300/10 p-3 text-sm font-bold text-emerald-200">
          {notice}
        </p>
      ) : null}
      {loading && goals.length === 0 ? (
        <PageSkeleton rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="نشط" value={active} tone="good" />
            <StatCard label="متعطل" value={blocked} />
            <StatCard label="تم" value={done} />
          </div>

          <SectionCard title="هدف جديد">
            <div className="flex flex-col gap-2">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="عنوان الهدف…"
                aria-label="عنوان الهدف"
                className="h-11 bg-sl-bg text-sm"
              />
              <Input
                value={newPlan}
                onChange={(e) => setNewPlan(e.target.value)}
                placeholder="الخطة (اختياري)…"
                aria-label="خطة الهدف"
                className="h-11 bg-sl-bg text-sm"
              />
              <div className="flex gap-2">
                <Input
                  value={newNext}
                  onChange={(e) => setNewNext(e.target.value)}
                  placeholder="الخطوة الجاية (اختياري)…"
                  aria-label="الخطوة الجاية"
                  className="h-11 flex-1 bg-sl-bg text-sm"
                />
                <button
                  type="button"
                  onClick={createGoal}
                  disabled={saving || !newTitle.trim()}
                  className="h-11 shrink-0 rounded-xl bg-amber-400 px-4 text-sm font-extrabold text-black disabled:opacity-40"
                >
                  إضافة الهدف
                </button>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={`أهدافي — ${goals.length}`}>
            {goals.length === 0 ? (
              <EmptyState text="مفيش أهداف لسه — اكتب أول هدف فوق وسيلينا هتتابعه معاك." icon="🎯" />
            ) : (
              <div>
                {goals.map((goal) => (
                  <GoalRow
                    key={goal.id}
                    goal={goal}
                    saving={saving}
                    onStatus={(s) => setStatus(goal, s)}
                    onSave={(fields) => saveFields(goal, fields)}
                    onDelete={() => deleteGoal(goal)}
                  />
                ))}
              </div>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الأهداف دي بتتقرأ كل رد.</strong> سيلينا بتشوف
            الأهداف النشطة والمتعطلة مع الخطوة الجاية والعائق في كل محادثة، من غير ما تسألها.
            غيّر الحالة من القائمة، وعدّل الخطوة الجاية أو العائق من الحقول — الحفظ فوري.
          </p>
        </>
      )}
    </PageFrame>
  );
}

function GoalRow({
  goal,
  saving,
  onStatus,
  onSave,
  onDelete,
}: {
  goal: Goal;
  saving: boolean;
  onStatus: (s: GoalStatus) => void;
  onSave: (fields: Partial<Goal>) => void;
  onDelete: () => void;
}) {
  const [next, setNext] = useState(goal.next_action ?? "");
  const [blockedOn, setBlockedOn] = useState(goal.blocked_on ?? "");
  const dirty = next !== (goal.next_action ?? "") || blockedOn !== (goal.blocked_on ?? "");
  return (
    <div className="border-b border-sl-line/60 py-3 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-extrabold text-sl-ink">{goal.title}</p>
          {goal.plan ? <p className="mt-1 break-words text-xs leading-5 text-sl-dim">{goal.plan}</p> : null}
        </div>
        <select
          value={goal.status}
          onChange={(e) => onStatus(e.target.value as GoalStatus)}
          disabled={saving}
          aria-label={`حالة الهدف ${goal.title}`}
          className="h-9 shrink-0 rounded-xl border border-sl-line bg-sl-bg px-2 text-xs font-bold text-sl-ink"
        >
          {(Object.keys(STATUS_LABEL) as GoalStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Input
          value={next}
          onChange={(e) => setNext(e.target.value)}
          placeholder="الخطوة الجاية…"
          aria-label="الخطوة الجاية"
          className="h-10 flex-1 bg-sl-bg text-xs"
        />
        <Input
          value={blockedOn}
          onChange={(e) => setBlockedOn(e.target.value)}
          placeholder="متعطل بسبب… (اختياري)"
          aria-label="العائق"
          className="h-10 flex-1 bg-sl-bg text-xs"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onSave({ next_action: next, blocked_on: blockedOn })}
            disabled={saving || !dirty}
            className="h-10 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-ink disabled:opacity-40"
          >
            حفظ
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={saving}
            className="h-10 rounded-xl border border-red-400/30 px-3 text-xs font-bold text-red-300 disabled:opacity-40"
          >
            حذف
          </button>
        </div>
      </div>
      {goal.updated ? (
        <p className="mt-1 text-[10px] text-sl-dim">آخر تحديث: {goal.updated}</p>
      ) : null}
    </div>
  );
}
