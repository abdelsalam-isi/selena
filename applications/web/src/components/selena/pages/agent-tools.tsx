// ═══════════════════════════════════════════════════════════════════
// أدوات الوكيل الفعلية (V28) — القايمة الحقيقية القابلة للاستدعاء
// (manifest.tools من GET /selena/api/sandbox): الأدوات زي ما محرك
// سيلينا بيشغلها فعليًا (web_search, file_read, sandbox_run,
// wait_continue, …).
// مشتركة بين صفحة المهارات وصفحة الأدوات — أعداد وأسماء حقيقية من
// السيرفر، مفيش أي قايمة ثابتة مزوّرة (الخريطة العربي للتسمية بس).
// V2-BUILD: الخريطة دي مرآة لـTOOL_LABELS في src/lib/selena/tools.ts —
// 35 تسمية: 32 أداة قابلة للتنفيذ + wait_continue (بروتوكول محرك، ليست
// أداة executeTool) + file_engine/moa_planner (كتل سياق/وضع دور، ليستا
// أدوات قابلة للنداء). الرقم القديم «٢٠» كان قديمًا ومضللًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { SectionCard } from "./page-kit";
import { cn } from "@/lib/utils";

// ─── التسمية العربية للأدوات الحقيقية (المعرّف من السيرفر) ────────
// مرآة كاملة لـTOOL_LABELS في src/lib/selena/tools.ts (32 أداة تنفيذية +
// 3 تسميات غير تنفيذية موضحة أدناه).
export const AGENT_TOOLS_AR: Record<string, string> = {
  web_search: "بحث",
  web_read: "قراءة صفحات",
  image_generate: "توليد صور",
  vision_describe: "تحليل صور",
  create_task: "مهام وكلاء",
  // V30 — وقفة الاستكمال المنظّمة (بروتوكول محرك — ليست executeTool)
  wait_continue: "استكمال بعد انتظار (بروتوكول محرك)", 
  pet_action: "البتكس",
  platform_call: "نداء المنصة",
  rpc_call: "بوابة RPC",
  file_engine: "محرك الملفات (كتلة سياق — ليست أداة)",
  moa_planner: "خلطة الوكلاء (وضع دور — ليست أداة)",
  terminal_run: "ترمنال",
  browser_action: "متصفح",
  file_list: "عرض الملفات",
  file_read: "قراءة ملف",
  file_metadata: "بيانات ملف",
  library_search: "بحث المكتبة",
  library_read: "قراءة مكتبة",
  // V33 — حفظ حقيقي لملف نصي في المكتبة (مرآة TOOL_LABELS)
  library_write: "حفظ في المكتبة",
  sandbox_run: "ساندبوكس",
  sandbox_install: "تثبيت حزم",
};

const arNum = (n: number): string => n.toLocaleString("ar-EG");

// ─── جلب أدوات الوكيل الحقيقية من manifest الساندبوكس ─────────────
export interface AgentToolsState {
  total: number;
  names: string[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

export function useAgentTools(): AgentToolsState {
  const [state, setState] = useState<{ total: number; names: string[]; loading: boolean; error: string | null }>({
    total: 0,
    names: [],
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // SIDEBAR-AUDIT-FIX — مهلة صريحة: النداء كان بلا مهلة فبدا
        // كتعليق أبدي عند بطء الداشبورد؛ الآن 35 ثانية ثم حالة خطأ
        // ظاهرة مع إعادة محاولة (القسم يعرض الخطأ أصلًا).
        const res = await fetch("/selena/api/sandbox", { cache: "no-store", credentials: "include", signal: AbortSignal.timeout(35000) });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
        }
        const d = (await res.json()) as {
          manifest?: { tools?: { total?: number; names?: string[] } };
        };
        if (!alive) return;
        setState({
          total: typeof d.manifest?.tools?.total === "number" ? d.manifest.tools.total : 0,
          names: Array.isArray(d.manifest?.tools?.names)
            ? d.manifest.tools.names.filter((n): n is string => typeof n === "string" && Boolean(n))
            : [],
          loading: false,
          error: null,
        });
      } catch (err) {
        if (!alive) return;
        const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        setState({
          total: 0,
          names: [],
          loading: false,
          error: isTimeout
            ? "انتهت مهلة جلب أدوات الوكيل (35 ثانية) — جرّب التحديث"
            : err instanceof Error ? err.message : "تعذر جلب أدوات الوكيل",
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  return { ...state, refresh };
}

// ─── رقاقة أداة واحدة (عربي + المعرّف الفعلي) ──────────────────────
function AgentToolChip({ name }: { name: string }) {
  const ar = AGENT_TOOLS_AR[name];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-sl-line bg-sl-bg px-3 py-2 text-[11px]">
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full sl-grad-bg" />
      {/* FIX-B3: كل أداة ليها تسمية — «أداة» fallback بيظهر بس لو السيرفر
          رجّع اسم مش في الخريطة (أداة جديدة محتاجة تسمية) */}
      <span className="font-bold text-sl-ink">{ar ?? `أداة (${name})`}</span>
      <span dir="ltr" className="font-mono text-[10px] text-sl-dim">{name}</span>
    </span>
  );
}

// ─── القسم المشترك: أدوات الوكيل الفعلية (رقاقات + عدد صادق) ───────
export function AgentToolsSection({
  title,
  desc,
  state,
}: {
  title: string;
  desc?: string;
  state: AgentToolsState;
}) {
  const { total, names, loading, error, refresh } = state;
  return (
    <SectionCard
      title={title}
      desc={desc}
      actions={
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums",
            loading ? "bg-white/10 text-sl-dim" : total > 0 ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"
          )}
        >
          {loading ? "…" : `${arNum(total)} أداة فعلية`}
        </span>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-sl-dim">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          بيجيب أدوات الوكيل من السيرفر…
        </div>
      ) : error ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button
            type="button"
            onClick={refresh}
            className="shrink-0 rounded-full border border-amber-300/40 px-3 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-400/10"
          >
            إعادة
          </button>
        </div>
      ) : names.length === 0 ? (
        <p className="rounded-xl border border-dashed border-sl-line p-3 text-center text-xs text-sl-dim">
          مفيش أدوات وكيل مكتشفة من السيرفر دلوقتي — جرّب التحديث لاحقًا.
        </p>
      ) : (
        <div className="slim-scroll flex max-h-64 flex-wrap gap-1.5 overflow-y-auto pe-1">
          {names.map((n) => (
            <AgentToolChip key={n} name={n} />
          ))}
        </div>
      )}
    </SectionCard>
  );
}
