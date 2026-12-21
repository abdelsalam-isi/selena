// ═══════════════════════════════════════════════════════════════════
// صفحة «اكتشف قدرات سيلينا» 🧭 — واجهة اكتشاف للمستخدم (AUDIT-FRONTEND
// 2026-10-31): لوحة القدرات (RpcPanel) كانت السطح الوحيد لاكتشاف
// القدرات وهي بمصطلحات RPC/MCP خام + تنفيذ ميثودز يدويًا، وقائمة
// «+» في الكومبوزر تصل لصفحتين فقط. هذه الصفحة سطح واحد بلغة
// المستخدم: قدرات حقيقية من GET /selena/api/capabilities (نفس سجل
// القدرات الموحّد V32 — للمستخدم العادي بلا أسماء ميثودز RPC قابلة
// للنداء، حسب حارس المسار نفسه) + بحث وتصنيف + زر «جرّبها في الشات»
// يعبّئ الكومبوزر فعلًا (لا تنفيذ وهمي ولا نتائج مزيفة) + روابط
// تنقّل حقيقية للأسطح الموجودة. أي فشل في الجلب = خطأ صادق + إعادة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, RefreshCw } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import { PageFrame, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { prefillComposer } from "../chat/composer";
import { rankedSearch } from "@/lib/selena/skill-match";
import { cn } from "@/lib/utils";

// P2 (b): الصفحة كانت بتعرض القايمة كلها مرة واحدة بلا ترقيم. حجم
// الدفعة 25 + زر «عرض المزيد» — والبحث مرتّب (skill-match) مش
// substring، فيرجع الأنسب الأول.
const PAGE_SIZE = 25;

interface DiscoverCapability {
  id: string;
  nameAr: string;
  category: string;
  descriptionAr: string;
  status?: string;
  statusNoteAr?: string;
  sideEffect?: string;
  plan?: { minPlan?: string; noteAr?: string };
}

const CATEGORY_AR: Record<string, string> = {
  scheduling: "مهام مجدولة",
  messaging: "مراسلة",
  files: "ملفات",
  library: "مكتبة",
  research: "بحث",
  media: "وسائط",
  vision: "رؤية",
  voice: "صوت",
  memory: "ذاكرة",
  agents: "وكلاء",
  platform: "منصة",
  account: "حساب",
  conversations: "محادثات",
  health: "صحة",
  pets: "الحيوان الأليف",
};

const STATUS_AR: Record<string, { label: string; cls: string }> = {
  live: { label: "شغالة", cls: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" },
  sandbox: { label: "معاينة", cls: "border-cyan-400/40 bg-cyan-400/10 text-cyan-300" },
  blocked: { label: "متوقفة مؤقتًا", cls: "border-red-400/40 bg-red-400/10 text-red-300" },
  "requires-config": { label: "تحتاج تفعيل", cls: "border-amber-400/40 bg-amber-400/10 text-amber-300" },
};

function QuickLink({ label, icon, onClick }: { label: string; icon: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 rounded-full border border-sl-line bg-sl-surface px-3.5 py-2 text-xs font-bold text-sl-ink transition-colors hover:border-violet-400/40 hover:bg-sl-surface2"
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </button>
  );
}

export default function DiscoverPage() {
  const closePage = useSelena((s) => s.closePage);
  const openPage = useSelena((s) => s.openPage);
  const openOverlay = useSelena((s) => s.openOverlay);
  const setLiveOpen = useSelena((s) => s.setLiveOpen);
  const setView = useSelena((s) => s.setView);
  const [items, setItems] = useState<DiscoverCapability[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [visible, setVisible] = useState(PAGE_SIZE);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch("/selena/api/capabilities", {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`القدرات غير متاحة الآن (${res.status})`);
        const j = (await res.json()) as { capabilities?: DiscoverCapability[] };
        const list = Array.isArray(j?.capabilities) ? j.capabilities : [];
        if (alive) setItems(list);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "تعذّر تحميل القدرات");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const categories = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of items) seen.set(c.category, (seen.get(c.category) ?? 0) + 1);
    return Array.from(seen.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const filtered = useMemo(() => {
    const needle = query.trim();
    const pool = category === "all" ? items : items.filter((c) => c.category === category);
    if (!needle) return pool;
    // P2 (d/e): بحث مرتّب حتمي (اسم دقيق أولًا، تطبيع عربي، BM25-lite)
    // بدل substring — وبلا توكنات LLM.
    const byId = new Map(items.map((c) => [c.id, c]));
    const ranked = rankedSearch(
      pool.map((c) => ({ name: c.nameAr, description: c.descriptionAr, category: c.category, tags: [c.id] })),
      needle
    );
    return ranked
      .map((m) => byId.get(m.tags?.[0] ?? ""))
      .filter((c): c is DiscoverCapability => c !== undefined);
  }, [items, query, category]);

  // P2 (b): أي تغيير في البحث/التصنيف/القايمة يرجّع الترقيم لأول دفعة.
  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [query, category, items]);

  const shown = filtered.slice(0, visible);

  const tryInChat = (cap: DiscoverCapability) => {
    closePage();
    prefillComposer(`عايز أستخدم قدرة «${cap.nameAr}»: ${cap.descriptionAr}`);
  };

  const go = (fn: () => void) => {
    closePage();
    fn();
  };

  return (
    <PageFrame
      title="اكتشف قدرات سيلينا"
      icon="🧭"
      subtitle="كل اللي سيلينا تقدر تعمله فعلًا — ابحث وجرّب من الشات نفسه"
      actions={
        <button
          type="button"
          onClick={() => setTick((t) => t + 1)}
          aria-label="تحديث القدرات"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      }
    >
      {/* روابط سريعة لأسطح حقيقية موجودة — تنقّل فقط، بلا بطاقات زخرفية */}
      <div className="mb-4 flex flex-wrap gap-2">
        <QuickLink icon="🎯" label="المهارات" onClick={() => go(() => openPage("skills"))} />
        <QuickLink icon="🔧" label="الأدوات" onClick={() => go(() => openPage("tools"))} />
        <QuickLink icon="🌐" label="MCP" onClick={() => go(() => openPage("mcp"))} />
        <QuickLink icon="⏰" label="المهام المجدولة" onClick={() => go(() => openPage("scheduled"))} />
        <QuickLink icon="📁" label="ملفاتي" onClick={() => go(() => openPage("myfiles"))} />
        <QuickLink icon="🎬" label="فيديو شرح للمحاضرة" onClick={() => go(() => openPage("video-lectures"))} />
        <QuickLink icon="📚" label="المكتبة" onClick={() => go(() => openOverlay("library"))} />
        <QuickLink icon="📋" label="المهام" onClick={() => go(() => setView("tasks"))} />
        <QuickLink icon="🎙" label="الوضع الحي" onClick={() => go(() => setLiveOpen(true))} />
        <QuickLink icon="✨" label="قدرات المنصة (متقدم)" onClick={() => go(() => openOverlay("rpc"))} />
      </div>

      {/* بحث */}
      <div className="relative mb-3">
        <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ابحث باسم القدرة أو وصفها…"
          aria-label="بحث في قدرات سيلينا"
          className="w-full rounded-xl border border-sl-line bg-sl-surface px-3 py-3 ps-9 text-sm text-sl-ink outline-none placeholder:text-sl-dim/70 focus-visible:outline-2 focus-visible:outline-violet-400"
        />
      </div>

      {/* تصنيفات */}
      {categories.length > 0 ? (
        <div className="mb-4 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCategory("all")}
            aria-pressed={category === "all"}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-bold",
              category === "all"
                ? "sl-grad-bg text-white"
                : "border-sl-line text-sl-dim hover:text-sl-ink"
            )}
          >
            الكل ({items.length})
          </button>
          {categories.map(([cat, n]) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              aria-pressed={category === cat}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-bold",
                category === cat
                  ? "sl-grad-bg text-white"
                  : "border-sl-line text-sl-dim hover:text-sl-ink"
              )}
            >
              {CATEGORY_AR[cat] ?? cat} ({n})
            </button>
          ))}
        </div>
      ) : null}

      {loading ? (
        <PageSkeleton rows={6} />
      ) : error ? (
        <ErrorBanner error={error} onRetry={() => setTick((t) => t + 1)} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="🔍"
          text={
            items.length === 0
              ? "مفيش قدرات معروضة — سجل القدرات رجع فاضي، جرّب التحديث."
              : "مفيش نتيجة مطابقة — جرّب كلمة تانية أو امسح التصنيف."
          }
        />
      ) : (
        <>
          <p className="mb-3 text-xs text-sl-dim">
            عرض {shown.length} من {filtered.length} قدرة {query || category !== "all" ? "مطابقة" : "متاحة"} — اضغط «جرّبها في الشات» فيكتب الطلب في الكومبوزر وتبعته أنت.
          </p>
          <div className="flex flex-col gap-2.5">
            {shown.map((cap) => {
              const st = cap.status ? STATUS_AR[cap.status] : undefined;
              return (
                <div
                  key={cap.id}
                  className="rounded-2xl border border-sl-line bg-sl-surface p-4"
                >
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold text-sl-ink">{cap.nameAr}</p>
                      <p className="mt-1 text-xs leading-6 text-sl-dim">{cap.descriptionAr}</p>
                    </div>
                    {st ? (
                      <span className={cn("shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold", st.cls)}>
                        {st.label}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-sl-dim">
                      {CATEGORY_AR[cap.category] ?? cap.category}
                    </span>
                    {cap.plan?.noteAr ? (
                      <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[10px] font-bold text-amber-300">
                        {cap.plan.noteAr}
                      </span>
                    ) : null}
                    {cap.statusNoteAr ? (
                      <span className="text-[10px] text-sl-dim">{cap.statusNoteAr}</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => tryInChat(cap)}
                      aria-label={`جرّب قدرة ${cap.nameAr} في الشات`}
                      className="sl-grad-bg ms-auto flex h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-bold text-white transition-transform hover:scale-[1.02]"
                    >
                      💬 جرّبها في الشات
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {visible < filtered.length ? (
            <button
              type="button"
              onClick={() => setVisible((v) => v + PAGE_SIZE)}
              className="mt-4 w-full rounded-xl border border-sl-line bg-sl-surface py-3 text-sm font-bold text-sl-ink transition-colors hover:bg-sl-surface2"
            >
              عرض المزيد ({filtered.length - visible} متبقية)
            </button>
          ) : null}
        </>
      )}
    </PageFrame>
  );
}
