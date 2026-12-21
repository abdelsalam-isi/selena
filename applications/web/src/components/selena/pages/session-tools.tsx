// ═══════════════════════════════════════════════════════════════════
// V2-BUILD — أدوات الجلسة 🧰: الخمسة أفعال النائمة في rpc-registry
// (session.branch / undo / compress / usage / context_breakdown) —
// كلها لها باك-إند حقيقي في المرشح نفسه (Prisma + فحص ملكية الجلسة
// requireOwnedSession: 404 للمجهولة، 403 لغير المالك). الصفحة دي هي
// الواجهة الأولى لها بدل لوحة RPC فقط. التراجع (undo) حذف حقيقي —
// لذلك بزر تأكيد من خطوتين، بلا حذف تلقائي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { PageFrame, RefreshBtn, SectionCard, PageSkeleton, ErrorBanner, EmptyState } from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";

interface Conv { id: string; title: string; mode: string; updatedAt: string }

const VERBS = [
  { name: "session.branch", label: "تفريع المحادثة", icon: "🌿", desc: "نسخة جديدة بنفس الرسائل — جرّب فيها بدون خوف", needsTitle: true, needsTurns: false, danger: false },
  { name: "session.undo", label: "تراجع عن آخر تبادل", icon: "↩️", desc: "حذف حقيقي لآخر N تبادل (رسالتك + رد المساعد)", needsTitle: false, needsTurns: true, danger: true },
  { name: "session.compress", label: "ضغط سياق المحادثة", icon: "🗜", desc: "تجديد الملخص الدوّار فورًا — المحادثة تفضل فاكرة كل حاجة", needsTitle: false, needsTurns: false, danger: false },
  { name: "session.usage", label: "استهلاك المحادثة", icon: "📊", desc: "توكنات تقديرية + عدد الرسائل والمرفقات", needsTitle: false, needsTurns: false, danger: false },
  { name: "session.context_breakdown", label: "تفصيل السياق", icon: "🧩", desc: "شخصية/ملخص/رسايل/مرفقات بالتوكنات التقديرية", needsTitle: false, needsTurns: false, danger: false },
] as const;

function summarize(verb: string, out: unknown): string {
  if (!out || typeof out !== "object") return String(out ?? "");
  const o = out as Record<string, unknown>;
  if (verb === "session.branch") return `فرع جديد: ${String(o.title ?? "")} — ${Number(o.copiedMessages ?? 0)} رسالة منسوخة`;
  if (verb === "session.undo") return `اتحذف ${Number(o.deleted ?? 0)} رسالة (${Number(o.turns ?? 0)} تبادل)`;
  if (verb === "session.compress") return o.compacted ? `اتضغط ✓ — ${Number(o.messagesCovered ?? 0)} رسالة، ملخص ${Number(o.summaryChars ?? 0)} حرف` : String(o.noteAr ?? "مفيش حاجة تتضغط");
  if (verb === "session.usage") return `${Number(o.messages ?? 0)} رسالة · ${Number(o.estimatedTokens ?? 0)} توكن تقديري · ${Number(o.attachments ?? 0)} مرفق`;
  if (verb === "session.context_breakdown") return `إجمالي تقديري: ${Number(o.totalTokens ?? 0)} توكن — ${(Array.isArray(o.categories) ? o.categories : []).map((c: { keyAr?: string; tokens?: number }) => `${c.keyAr}: ${c.tokens}`).join(" · ")}`;
  return JSON.stringify(out).slice(0, 200);
}

export default function SessionToolsPage() {
  const closePage = useSelena((s) => s.closePage);
  const selectConversation = useSelena((s) => s.selectConversation);
  const [convs, setConvs] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [title, setTitle] = useState("");
  const [turns, setTurns] = useState(1);
  const [running, setRunning] = useState<string | null>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [results, setResults] = useState<Record<string, { ok: boolean; summary: string; raw: unknown }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await selenaApi.conversations();
      setConvs(list as Conv[]);
      if (!sessionId && list.length) setSessionId(list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر جلب محادثاتك");
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => { void load(); }, [load]);

  const run = async (verb: string, danger: boolean) => {
    if (!sessionId) { toast({ title: "اختار محادثة الأول", variant: "destructive" }); return; }
    if (danger && !confirmUndo) { setConfirmUndo(true); return; }
    setConfirmUndo(false);
    setRunning(verb);
    try {
      const params: Record<string, unknown> = { sessionId };
      if (verb === "session.branch" && title.trim()) params.title = title.trim().slice(0, 60);
      if (verb === "session.undo") params.turns = Math.max(1, Math.min(20, turns));
      const out = await selenaApi.rpc(verb, params);
      setResults((r) => ({ ...r, [verb]: { ok: true, summary: summarize(verb, out), raw: out } }));
      toast({ title: `${verb} نجحت ✓`, description: summarize(verb, out).slice(0, 120) });
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 200) : "فشل التنفيذ";
      setResults((r) => ({ ...r, [verb]: { ok: false, summary: msg, raw: null } }));
      toast({ title: `${verb} فشلت`, description: msg, variant: "destructive" });
    } finally {
      setRunning(null);
    }
  };

  const openBranch = async () => {
    const branchId = (results["session.branch"]?.raw as { branchId?: string } | null)?.branchId;
    if (!branchId) return;
    closePage();
    await selectConversation(branchId);
  };

  return (
    <PageFrame
      title="أدوات الجلسة"
      icon="🧰"
      subtitle="أفعال حقيقية على محادثاتك المملوكة — تفريع/تراجع/ضغط/استهلاك/تفصيل سياق"
      actions={<RefreshBtn onClick={load} loading={loading} />}
    >
      {loading && !convs.length ? <PageSkeleton rows={4} /> : error ? (
        <ErrorBanner error={error} onRetry={load} />
      ) : convs.length === 0 ? (
        <EmptyState text="مفيش محادثات عندك لسه — ابدأ محادثة من الشات وبعدين ارجع هنا." icon="💬" />
      ) : (
        <>
          <SectionCard title="اختار المحادثة" desc="الأفعال دي بتشتغل على محادثة مملوكة ليك بس — غير المالك بياخد 403، والمجهولة 404.">
            <label className="mb-1 block text-[11px] font-bold text-sl-dim" htmlFor="st-session">المحادثة</label>
            <select
              id="st-session"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="h-11 w-full rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink"
            >
              {convs.map((c) => (
                <option key={c.id} value={c.id}>{c.title} ({c.mode})</option>
              ))}
            </select>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold text-sl-dim" htmlFor="st-title">عنوان الفرع (للتفريع بس، اختياري)</label>
                <input id="st-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: تجربة بديلة" className="h-11 w-full rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-sl-dim" htmlFor="st-turns">عدد التبادلات للتراجع (١–٢٠)</label>
                <input id="st-turns" type="number" min={1} max={20} value={turns} onChange={(e) => setTurns(Number(e.target.value) || 1)} className="h-11 w-full rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink" />
              </div>
            </div>
          </SectionCard>

          <div className="mt-4 grid gap-3">
            {VERBS.map((v) => {
              const res = results[v.name];
              return (
                <SectionCard key={v.name} title={`${v.icon} ${v.label}`} desc={v.desc}>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={running === v.name}
                      onClick={() => void run(v.name, v.danger)}
                      className={`flex h-11 items-center rounded-xl px-4 text-xs font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 ${v.danger ? "bg-red-500/80" : "sl-grad-bg"}`}
                    >
                      {running === v.name ? "بيتنفذ…" : v.danger && confirmUndo ? "تأكيد الحذف؟ دوس تاني" : v.danger ? "نفّذ التراجع (حذف حقيقي)" : "نفّذ"}
                    </button>
                    {v.name === "session.branch" && res?.ok ? (
                      <button type="button" onClick={() => void openBranch()} className="flex h-11 items-center rounded-xl border border-sl-line px-4 text-xs font-bold text-sl-ink hover:bg-white/5">
                        افتح الفرع في الشات
                      </button>
                    ) : null}
                    {v.danger && confirmUndo ? (
                      <button type="button" onClick={() => setConfirmUndo(false)} className="flex h-11 items-center rounded-xl border border-sl-line px-4 text-xs font-bold text-sl-dim hover:bg-white/5">إلغاء</button>
                    ) : null}
                  </div>
                  {res ? (
                    <div className={`mt-3 rounded-xl border p-3 text-[11px] leading-5 ${res.ok ? "border-emerald-400/25 bg-emerald-400/5 text-emerald-200" : "border-red-400/25 bg-red-400/5 text-red-300"}`}>
                      <p className="font-bold">{res.ok ? "✓ نتيجة فعلية:" : "✗ فشل:"} {res.summary}</p>
                      {res.ok && res.raw ? (
                        <pre dir="ltr" className="slim-scroll mt-2 max-h-40 overflow-auto rounded-lg bg-black/30 p-2 font-mono text-[10px] leading-4">{JSON.stringify(res.raw, null, 2).slice(0, 2000)}</pre>
                      ) : null}
                    </div>
                  ) : null}
                </SectionCard>
              );
            })}
          </div>
          <p className="mt-3 px-1 text-[11px] leading-5 text-sl-dim">
            ملاحظة: «ضغط السياق» هنا هو ضغط سيلينا المحلي (ملخص دوّار في قاعدة بيانات سيلينا)،
            وهو غير ضغط سياق هرمس — لو ضغطت من صفحة «جلساتي» فده مسار هرمس المنفصل.
          </p>
        </>
      )}
    </PageFrame>
  );
}
