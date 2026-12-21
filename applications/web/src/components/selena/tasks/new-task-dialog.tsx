// ═══════════════════════════════════════════════════════════════════
// حوار مهمة جديدة — الهدف + المحرك (٤ كروت) + الموديلات (اختيار متعدد)
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { Rocket, Lock, Check } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export function NewTaskDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const engines = useSelena((s) => s.capEngines);
  const roster = useSelena((s) => s.roster);
  const createTask = useSelena((s) => s.createTask);
  const [goal, setGoal] = useState("");
  const [engine, setEngine] = useState("swarm");
  const [models, setModels] = useState<string[]>([]);

  const submit = () => {
    const g = goal.trim();
    if (!g) {
      toast({ title: "اكتب هدف المهمة الأول", variant: "destructive" });
      return;
    }
    void createTask(g, engine, models);
    setGoal("");
    setModels([]);
    onOpenChange(false);
  };

  const toggleModel = (id: string, unlocked: boolean) => {
    if (!unlocked) {
      toast({
        title: "الموديل ده للباقات المدفوعة 🔒",
        description: "طوّر باقتك من الحساب عشان تفتح التشكيلة كلها",
      });
      return;
    }
    setModels((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="slim-scroll max-h-[90dvh] overflow-y-auto border-sl-line bg-sl-surface text-sl-ink sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-extrabold text-sl-ink">مهمة جديدة</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          {/* الهدف */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="task-goal" className="text-sm font-bold text-sl-ink">
              هدف المهمة
            </label>
            <Textarea
              id="task-goal"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="اكتب هدف المهمة بالتفصيل…"
              rows={3}
              className="max-h-52 resize-none border-sl-line bg-sl-bg text-[15px] leading-8 placeholder:text-sl-dim focus-visible:ring-violet-400"
            />
          </div>

          {/* المحرك */}
          <div className="flex flex-col gap-2">
            <p className="text-sm font-bold text-sl-ink">المحرك</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {engines.map((e) => {
                const active = engine === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setEngine(e.id)}
                    aria-pressed={active}
                    aria-label={`محرك ${e.labelAr}`}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-2xl border p-3.5 text-start transition-all",
                      active
                        ? "sl-grad-border shadow-[0_0_22px_var(--sl-glow)]"
                        : "border-sl-line bg-sl-bg hover:border-violet-400/30"
                    )}
                  >
                    <span className="flex w-full items-center gap-2">
                      <span className="text-xl" aria-hidden="true">
                        {e.icon}
                      </span>
                      <span className="text-sm font-bold text-sl-ink">{e.labelAr}</span>
                      {active ? (
                        <Check className="ms-auto h-4 w-4 text-violet-300" aria-hidden="true" />
                      ) : null}
                    </span>
                    <span className="text-[11px] leading-5 text-sl-dim">{e.descriptionAr}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* الموديلات */}
          <div className="flex flex-col gap-2">
            <p className="text-sm font-bold text-sl-ink">
              الموديلات <span className="text-xs font-normal text-sl-dim">(اختياري — متعدد)</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {roster.map((m) => {
                const selected = models.includes(m.id);
                const locked = !m.unlocked;
                return (
                  <button
                    key={m.id || "default"}
                    type="button"
                    onClick={() => toggleModel(m.id, m.unlocked)}
                    aria-pressed={selected}
                    aria-label={`موديل ${m.name}${locked ? " (مدفوع)" : ""}`}
                    className={cn(
                      "inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-xs font-bold transition-colors",
                      selected
                        ? "border-violet-400/60 bg-violet-400/10 text-violet-200"
                        : "border-sl-line bg-sl-bg text-sl-dim hover:border-violet-400/30 hover:text-sl-ink",
                      locked && "opacity-55"
                    )}
                  >
                    {selected ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                    {locked ? <Lock className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" /> : null}
                    {m.name}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-sl-dim/80">
              الدافعين يختاروا من التشكيلة كلها — المجاني يشتغل بالموديل الافتراضي.
            </p>
          </div>
        </div>

        <DialogFooter>
          <button
            type="button"
            onClick={submit}
            className="sl-grad-bg flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-white shadow-[0_4px_20px_var(--sl-glow)] transition-transform hover:scale-[1.01] sm:w-auto sm:px-6"
            aria-label="إطلاق المهمة"
          >
            <Rocket className="h-4 w-4" aria-hidden="true" />
            انطلاق المهمة
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
