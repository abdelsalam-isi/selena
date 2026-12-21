// ═══════════════════════════════════════════════════════════════════
// V35 (§24) — شرائح الاقتراحات الذكية: خطوات جاية مولّدة من سياق
// المحادثة الفعلية (POST /api/suggestions بعد اكتمال الرد — مش أثناء
// التوليد). الضغطة بتملأ الكومبوزر بس — مفيش تنفيذ تلقائي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Sparkles } from "lucide-react";
import { selenaApi } from "@/lib/selena/client";
import { prefillComposer } from "./composer";
import { cn } from "@/lib/utils";

// كاش على مستوى الوحدة: نفس الرسالة مبتعيدش الطلب عند إعادة الرسم
const fetchedFor = new Set<string>();

export function SuggestionChips({
  sessionId,
  messageId,
}: {
  sessionId: string;
  messageId: string;
}) {
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (fetchedFor.has(messageId)) return;
    fetchedFor.add(messageId);
    let alive = true;
    void selenaApi
      .suggestions(sessionId, messageId)
      .then((res) => {
        if (alive && res?.suggestions?.length) setSuggestions(res.suggestions.slice(0, 3));
      })
      .catch(() => {
        // فشل → مفيش شرائح (صادق) — مش قايمة وهمية
        fetchedFor.delete(messageId);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, messageId]);

  if (!suggestions.length) return null;

  return (
    <div className="mb-3 mt-1 flex flex-col gap-1.5" aria-label="خطوات جاية مقترحة">
      <p className="flex items-center gap-1 px-1 text-[10px] font-bold text-sl-dim">
        <Sparkles className="h-3 w-3 text-amber-300" aria-hidden="true" />
        خطوات جاية؟
      </p>
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((s, i) => (
          <button
            key={`${messageId}-${i}`}
            type="button"
            onClick={() => prefillComposer(s)}
            aria-label={`ملء الاقتراح: ${s}`}
            className={cn(
              "flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full border border-sl-line",
              "bg-sl-surface2 px-3 py-1.5 text-start text-xs font-bold text-sl-ink",
              "transition-colors hover:border-violet-400/40 hover:bg-violet-400/10"
            )}
          >
            <span className="truncate">{s}</span>
            <ArrowLeft className="h-3 w-3 shrink-0 text-sl-dim" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}
