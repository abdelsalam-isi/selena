// Selena :3100 — /selena/goals (G2, Function 11, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// List page + create form + check-in wiring. Progress/pace come from
// Hermes (computed, never typed by the user). New route only; no
// existing page, button, or component is moved, restyled, or touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  checkInGoal,
  createGoal,
  listGoals,
  type GoalItem,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { GoalsListView } from "@/components/selena/surfaces/goals-view";

export default function GoalsPage() {
  const [items, setItems] = useState<GoalItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listGoals()
      .then((res) => {
        setItems(res.items);
        setLoading(false);
      })
      .catch(() => {
        setError("تعذّر تحميل أهدافك — حاول مرة أخرى.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onCheckIn = useCallback(
    (goal: GoalItem, milestoneId: string | null, note?: string) => {
      const key = `${goal.id}:${milestoneId ?? ""}`;
      setCheckingInId(key);
      checkInGoal(goal.id, { note: note ?? "", milestone_id: milestoneId })
        .then((updated) => {
          setCheckingInId(null);
          setItems((prev) =>
            prev === null
              ? prev
              : prev.map((g) => (g.id === goal.id ? updated : g)),
          );
        })
        .catch(() => {
          setCheckingInId(null);
          setError("تعذّر تسجيل المتابعة — حاول مرة أخرى.");
        });
    },
    [],
  );

  const onCreate = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!newTitle.trim()) return;
      setCreating(true);
      setFormError(null);
      createGoal({ title: newTitle.trim(), category: "other" })
        .then((created) => {
          setCreating(false);
          setNewTitle("");
          setItems((prev) => (prev === null ? [created] : [created, ...prev]));
        })
        .catch(() => {
          setCreating(false);
          setFormError("تعذّر إنشاء الهدف — حاول مرة أخرى.");
        });
    },
    [newTitle],
  );

  return (
    <SurfaceShell
      title="أهدافي"
      subtitle="أهدافك وخططها وتقدمك — محطات ومتابعات، لا أرقام بلا معنى."
    >
      <form onSubmit={onCreate} className="mb-4 flex gap-2">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="هدف جديد… مثال: إنهاء مراجعة الكيمياء الحيوية"
          aria-label="عنوان الهدف الجديد"
          maxLength={200}
          className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={creating || !newTitle.trim()}
          className="shrink-0 rounded-full border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300 disabled:opacity-50"
        >
          أضف هدفاً
        </button>
      </form>
      {formError ? (
        <p className="mb-4 text-sm text-amber-300" role="alert">
          {formError}
        </p>
      ) : null}
      <GoalsListView
        items={items}
        loading={loading}
        error={error}
        onRetry={load}
        onCheckIn={onCheckIn}
        checkingInId={checkingInId}
      />
    </SurfaceShell>
  );
}
