// ═══════════════════════════════════════════════════════════════════
// مختبر القرارات (jev-lab 🎯) — محرك Jev System One (typesafe/jev):
// بدل نص طويل بيرجّع قرار مطبوع {choice, confidence, reasoning, mode}.
// النداء RPC jev.decide {question, options} — الوضعين: typesafe-api
// (الـAPI الأصلية) أو local-jev (المحرك المحلي المتوافق). تاريخ القرارات
// بيتمسك داخل الجلسة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { Target } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, SectionCard, EmptyState } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner, arNum } from "../ui-bits";
import { cn } from "@/lib/utils";

interface JevDecision {
  question: string;
  options: string[];
  choice: string;
  confidence: number; // 0..1
  reasoning: string;
  mode: string;
  at: number;
}

// شارة الوضع: أصلية (API) / متوافق (محلي)
const MODE_BADGE: Record<string, { labelAr: string; cls: string; titleAr: string }> = {
  "typesafe-api": {
    labelAr: "أصلية",
    cls: "bg-emerald-400/15 text-emerald-300",
    titleAr: "قرار System One من الـAPI الحقيقية (typesafe.ai)",
  },
  "local-jev": {
    labelAr: "متوافق",
    cls: "bg-violet-400/15 text-violet-300",
    titleAr: "محرك Jev المحلي المتوافق — نفس المخرجات المطبوعة",
  },
};

// ثقة Jev بتوصل 0..1 — لو البوابة بعتت نسبة مئوية بنحولها
function normalizeConfidence(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0.5;
  const c = n > 1 ? n / 100 : n;
  return Math.min(1, Math.max(0, c));
}

// فصل الاختيارات بفواصل إنجليزية/عربية
function parseOptions(raw: string): string[] {
  return raw
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
}

// ─── كارت القرار: اختيار كبير + شريط ثقة + تبرير + شارة الوضع ────
function DecisionCard({ d }: { d: JevDecision }) {
  const pct = Math.round(d.confidence * 100);
  const badge = MODE_BADGE[d.mode] ?? {
    labelAr: d.mode || "—",
    cls: "bg-white/10 text-sl-dim",
    titleAr: "",
  };
  return (
    <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          title={badge.titleAr}
          className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", badge.cls)}
        >
          {badge.labelAr}
        </span>
        <span className="text-[11px] font-semibold text-sl-dim">
          {new Date(d.at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>

      {/* القرار */}
      <p dir="auto" className="mt-3 break-words text-xl font-extrabold leading-9 sl-grad-text">
        {d.choice}
      </p>

      {/* شريط الثقة */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs font-bold">
          <span className="text-sl-dim">الثقة في القرار</span>
          <span className="text-sl-ink tabular-nums">{arNum(pct)}٪</span>
        </div>
        <div
          className="h-2.5 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`الثقة في القرار ${pct} بالمية`}
        >
          <div
            className="sl-grad-bg h-full rounded-full transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* التبرير */}
      {d.reasoning ? (
        <div className="mt-4 rounded-xl border border-sl-line bg-sl-bg p-3">
          <p className="text-[11px] font-bold text-sl-dim">التبرير</p>
          <p dir="auto" className="mt-1 break-words text-sm leading-7 text-sl-ink">{d.reasoning}</p>
        </div>
      ) : null}

      {/* الاختيارات المتاحة */}
      {d.options.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {d.options.map((o, i) => (
            <span
              key={i}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[10px] font-bold",
                o === d.choice
                  ? "border-violet-400/40 bg-violet-400/20 text-violet-200"
                  : "border-sl-line bg-white/5 text-sl-dim"
              )}
            >
              {o}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function JevLabPage() {
  const [question, setQuestion] = useState("");
  const [optionsRaw, setOptionsRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<JevDecision | null>(null);
  const [history, setHistory] = useState<JevDecision[]>([]);

  const decide = async () => {
    const q = question.trim();
    if (!q || busy) return;
    const opts = parseOptions(optionsRaw);
    setBusy(true);
    try {
      const res = (await selenaApi.rpc("jev.decide", { question: q, options: opts })) as {
        choice?: unknown;
        confidence?: unknown;
        reasoning?: unknown;
        mode?: unknown;
      };
      const choice = typeof res?.choice === "string" ? res.choice.trim() : "";
      if (!choice) throw new Error("المحرك رجع قرار فاضي");
      const d: JevDecision = {
        question: q,
        options: opts,
        choice,
        confidence: normalizeConfidence(res?.confidence),
        reasoning: typeof res?.reasoning === "string" ? res.reasoning : "",
        mode: typeof res?.mode === "string" ? res.mode : "",
        at: Date.now(),
      };
      setCurrent(d);
      setHistory((h) => [d, ...h].slice(0, 20));
      toast({ title: "القرار اتاخد 🎯", description: d.choice.slice(0, 60) });
    } catch (err) {
      toast({
        title: "القرار فشل",
        description: err instanceof Error ? err.message : "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame
      title="مختبر القرارات"
      icon="🎯"
      subtitle="Jev System One — محرك قرارات مطبوعة: اختيار + ثقة + تبرير، بدل نص طويل"
    >
      {/* السؤال + الاختيارات */}
      <SectionCard title="اطرح السؤال على Jev">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={3}
          maxLength={4000}
          aria-label="سؤال القرار"
          placeholder="اكتب السؤال اللي محتاج فيه قرار… مثال: أستمر في شغلي الحالي ولا أبدأ مشروعي الخاص؟"
          className="slim-scroll w-full resize-none rounded-2xl border border-sl-line bg-sl-bg p-3 text-[15px] leading-8 text-sl-ink placeholder:text-sl-dim focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
        />
        <Input
          value={optionsRaw}
          onChange={(e) => setOptionsRaw(e.target.value)}
          dir="auto"
          aria-label="الاختيارات مفصولة بفواصل (اختياري)"
          placeholder="اختيارات اختيارية مفصولة بفواصل — مثال: أستمر, أبدأ مشروعي, أأجل سنة"
          className="mt-3 h-11 rounded-2xl border-sl-line bg-sl-bg text-sm text-sl-ink placeholder:text-sl-dim"
        />
        <Button
          onClick={() => void decide()}
          disabled={busy || !question.trim()}
          aria-label="خذ القرار"
          className="mt-4 h-11 w-full gap-2 rounded-2xl text-sm font-bold sl-grad-bg text-white hover:opacity-90"
        >
          {busy ? <Spinner /> : <Target className="h-4 w-4" aria-hidden="true" />}
          {busy ? "بيفكّر Jev…" : "خُذ القرار"}
        </Button>
        <p className="mt-2 text-center text-[11px] text-sl-dim/70">
          Jev بيرجّع قرار واحد مطبوع — مفيش مقدمات ولا نص زايد.
        </p>
      </SectionCard>

      {/* القرار الحالي */}
      <SectionCard title="القرار" actions={current ? <span className="text-[11px] text-sl-dim">{history.length ? `قرار ${arNum(history.length)} في الجلسة` : ""}</span> : undefined}>
        {busy ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-sl-line py-10 text-sm font-bold text-sl-dim">
            <Spinner className="text-violet-300" />
            Jev بيزن الثقة…
          </div>
        ) : current ? (
          <DecisionCard d={current} />
        ) : (
          <EmptyState
            icon="🎯"
            text="اكتب سؤال فوق ودوس «خُذ القرار» — أول قرار هيظهر هنا مع شريط الثقة والتبرير."
          />
        )}
      </SectionCard>

      {/* تاريخ الجلسة */}
      {history.length ? (
        <SectionCard title="قرارات الجلسة">
          <div className="flex flex-col gap-2">
            {history.map((d, i) => {
              const pct = Math.round(d.confidence * 100);
              const badge = MODE_BADGE[d.mode] ?? { labelAr: d.mode || "—", cls: "bg-white/10 text-sl-dim", titleAr: "" };
              return (
                <button
                  key={`${d.at}-${i}`}
                  type="button"
                  onClick={() => setCurrent(d)}
                  aria-label={`عرض قرار: ${d.choice.slice(0, 40)}`}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-2xl border border-sl-line bg-sl-surface2 p-3 text-start transition-colors hover:border-violet-400/40",
                    current === d && "border-violet-400/50 bg-violet-400/5"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-sl-dim">{d.question}</p>
                    <p dir="auto" className="truncate text-sm font-bold text-sl-ink">→ {d.choice}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", badge.cls)}>{badge.labelAr}</span>
                    <span className="text-[10px] font-bold tabular-nums text-sl-dim">{arNum(pct)}٪</span>
                  </div>
                </button>
              );
            })}
          </div>
        </SectionCard>
      ) : null}

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">إيه هو Jev؟</strong> محرك قرارات «System One» من TypeSafe AI — بدل ما يكتب
        نص طويل، بيرجّع قرار مطبوع: الاختيار + نسبة الثقة + تبرير في سطر. أسرع وأرخص من موديلات الشات
        في القرارات. على المنصة بيتنفذ بالـAPI الأصلية لو مفتاحها موجود، ومحرك محلي متوافق بيشتغل
        كسقوط — الشارة بتقولك الوضع الحالي.
      </p>
    </PageFrame>
  );
}
