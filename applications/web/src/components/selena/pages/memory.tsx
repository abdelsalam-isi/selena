// ═══════════════════════════════════════════════════════════════════
// صفحة الذاكرة (🧠) — V36-2c: المصدر الأساسي بقى ذاكرة سيلينا
// المحلية الحقيقية (MemoryNote عبر GET /selena/api/memory — الملاحظات
// اللي الوكيل بيكتبها فعليًا بأداة memory_save وبتتُحقن في السياق)،
// وعلى الإنتاج بيتفضل رد هيرمس الأغنى (memory/stats) لو البوابة
// متاحة. مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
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
import { selenaApi } from "@/lib/selena/client";
import { Input } from "@/components/ui/input";

interface MemoryEntry {
  key: string;
  value: string;
  scope?: string;
  updated?: string;
}
interface MemoryStats {
  entries?: number;
  keys?: number;
  sessions?: number;
  updatedToday?: number;
  lastUpdate?: string;
}
interface MemoryPayload {
  stats?: MemoryStats;
  entries?: MemoryEntry[];
  items?: MemoryEntry[];
  total?: number;
}

export default function MemoryPage() {
  // V36-2c — الذاكرة المحلية الحقيقية أولًا + إثراء هيرمس على الإنتاج
  const [data, setData] = useState<MemoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/memory", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as MemoryPayload | null;
        if (!alive) return;
        if (!res.ok || !j) throw new Error("تعذر تحميل الذاكرة المحلية");
        let payload: MemoryPayload = j;
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/abdelsalam/memory/stats",
            method: "GET",
          })) as { ok?: boolean; data?: MemoryPayload };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...payload, ...dash.data };
          }
        } catch {
          // بوابة مش متاحة (معاينة) — الذاكرة المحلية كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الذاكرة");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const [query, setQuery] = useState("");
  // ── تحصين ضد أي شكل باك-إند (إصلاح انهيار الصفحة): نقبل المصفوفات بس.
  // الباك-إند بيرجع أسماء مختلفة (entries/items/memories) — و"items"
  // ممكن يكون رقم (عدد) مش مصفوفة. أي حاجة مش مصفوفة بتتشال.
  const entries: MemoryEntry[] = useMemo(() => {
    const candidates = [data?.entries, data?.items, (data as { memories?: unknown } | undefined)?.memories];
    for (const c of candidates) {
      if (Array.isArray(c)) {
        return c
          .filter((e): e is MemoryEntry => Boolean(e) && typeof (e as MemoryEntry).key === "string")
          .map((e) => ({
            key: String(e.key),
            value: String(e.value ?? "—"),
            scope: typeof e.scope === "string" ? e.scope : undefined,
            updated: typeof e.updated === "string" ? e.updated : undefined,
          }));
      }
    }
    return [];
  }, [data]);
  const st = data?.stats ?? {};

  // بحث فوري من جهة العميل — مفتاح أو قيمة أو نطاق
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.key.toLowerCase().includes(q) ||
        e.value.toLowerCase().includes(q) ||
        (e.scope ?? "").toLowerCase().includes(q)
    );
  }, [entries, query]);

  const totalEntries = st.entries ?? (typeof data?.total === "number" ? data.total : entries.length);

  return (
    <PageFrame
      title="الذاكرة"
      icon="🧠"
      subtitle="ذاكرة سيلينا المحفوظة عنك — ومتصفح القيم المحفوظة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}
      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إجمالي القيود" value={totalEntries} hint="مفتاح/قيمة محفوظ" tone="good" />
            <StatCard label="المفاتيح الفريدة" value={st.keys ?? entries.length} />
            <StatCard label="جلسات محفوظة" value={st.sessions ?? "—"} />
            <StatCard label="تحديثات النهارده" value={st.updatedToday ?? "—"} />
          </div>

          {/* متصفح الذاكرة */}
          <SectionCard
            title="متصفح الذاكرة — كل اللي سيلينا فاكراه"
            actions={
              <span className="text-[11px] font-bold text-sl-dim tabular-nums">
                {filtered.length} من {entries.length}
              </span>
            }
          >
            <div className="relative mb-3">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث في المفاتيح والقيم…"
                aria-label="بحث في الذاكرة"
                className="h-11 bg-sl-bg ps-10 text-sm"
              />
            </div>
            {entries.length === 0 ? (
              <EmptyState text="الذاكرة فاضية لسه — سيلينا بتبدأ تحفظ من أول محادثة." icon="🧠" />
            ) : filtered.length === 0 ? (
              <EmptyState text={`مفيش قيم بتطابق «${query.trim()}» — جرّب كلمة تانية.`} icon="🔎" />
            ) : (
              <div>
                {filtered.map((e, i) => (
                  <div
                    key={`${e.key}-${i}`}
                    className="flex items-start justify-between gap-3 border-b border-sl-line/60 py-2.5 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-sl-dim">{e.key}</p>
                      <p className="mt-0.5 break-words text-sm font-semibold text-sl-ink">{e.value}</p>
                      {e.updated ? <p className="mt-1 text-[10px] text-sl-dim">{e.updated}</p> : null}
                    </div>
                    <span className="shrink-0 rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-sl-dim">
                      {e.scope ?? "ذاكرة"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          {/* Phase 2 — ملفات الذاكرة: تعديل مباشر لملفات SOUL/USER/MEMORY/GOALS */}
          <MemoryFilesSection />

          {/* تفاصيل الحفظ */}
          <SectionCard title="تفاصيل الحفظ">
            <DataRow label="آخر تحديث" value={st.lastUpdate ?? "—"} />
            <DataRow label="النطاق" value="حسابك بس — بياناتك ملكك" />
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الذاكرة دي بتاع إيه؟</strong> الوكيل بيكتب الحقائق
            المهمة عنك (بأداة الحفظ أثناء المحادثة) في قيم مفتاح/قيمة عشان الردود تبقى شخصية.
            ابحث فوق بأي كلمة، ولو حابب تعدّل أو تمسح قيمة، ده متاح من إعدادات الحساب على الإنتاج.
          </p>
        </>
      )}
    </PageFrame>
  );
}

// ─── Phase 2 (Selena like Muse): ملفات الذاكرة — تعديل مباشر ────────
// بيقرأ ملفات SOUL.md / USER.md / MEMORY.md / GOALS.md من هيرمس وبيحفظ
// التعديل فيها؛ سيلينا بتقرا الملفات دي في كل رد، فالتعديل هنا بيظهر
// في الرد الجاي من غير ما تسألها. صفحات الأشخاص بتتحذف من هنا بضغطة.
// ────────────────────────────────────────────────────────────────────
interface MuseFileEntry {
  name: string;
  exists?: boolean;
  bytes?: number;
  updated?: string | null;
}
interface MuseFilesPayload {
  files?: { core?: MuseFileEntry[]; daily?: MuseFileEntry[]; people?: MuseFileEntry[] };
  people?: { name: string; file: string; updated?: string | null }[];
  goals?: { id: string; title: string; status: string }[];
}

const CORE_FILE_LABELS: Record<string, string> = {
  "SOUL.md": "الشخصية (SOUL)",
  "USER.md": "عنّي (USER)",
  "MEMORY.md": "الذاكرة (MEMORY)",
  "GOALS.md": "الأهداف (GOALS)",
};

function MemoryFilesSection() {
  const [payload, setPayload] = useState<MuseFilesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState("MEMORY.md");
  const [content, setContent] = useState("");
  const [contentLoading, setContentLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/muse-memory", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as MuseFilesPayload | null;
        if (!alive) return;
        if (!res.ok || !j || !j.files) throw new Error("تعذر تحميل ملفات الذاكرة");
        setPayload(j);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل ملفات الذاكرة");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const loadFile = useCallback(async (name: string) => {
    setSelected(name);
    setContentLoading(true);
    setSavedAt(null);
    try {
      const res = await fetch(`/selena/api/muse-memory?name=${encodeURIComponent(name)}`, {
        cache: "no-store",
      });
      const j = (await res.json().catch(() => null)) as { content?: string } | null;
      setContent(res.ok && j && typeof j.content === "string" ? j.content : "");
    } catch {
      setContent("");
    } finally {
      setContentLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFile("MEMORY.md");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveFile() {
    setSaving(true);
    setSavedAt(null);
    try {
      const res = await fetch("/selena/api/muse-memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: selected, content }),
        cache: "no-store",
      });
      if (!res.ok) throw new Error("تعذر حفظ الملف");
      setSavedAt("تم الحفظ — سيلينا هتشوفه في الرد الجاي");
      setTick((t) => t + 1);
    } catch (err) {
      setError((err as Error).message ?? "تعذر حفظ الملف");
    } finally {
      setSaving(false);
    }
  }

  async function deletePerson(file: string, name: string) {
    if (!window.confirm(`حذف صفحة «${name}» من الذاكرة نهائيًا؟`)) return;
    try {
      const res = await fetch(`/selena/api/muse-memory?name=${encodeURIComponent(file)}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("تعذر حذف الصفحة");
      setTick((t) => t + 1);
    } catch (err) {
      setError((err as Error).message ?? "تعذر حذف الصفحة");
    }
  }

  const core = payload?.files?.core ?? [];
  const daily = payload?.files?.daily ?? [];
  const people = payload?.people ?? [];

  return (
    <SectionCard title="ملفات الذاكرة — تعديل مباشر">
      {error ? <ErrorBanner error={error} onRetry={() => setTick((t) => t + 1)} /> : null}
      {loading && !payload ? (
        <PageSkeleton rows={3} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            {core.map((f) => (
              <button
                key={f.name}
                type="button"
                onClick={() => void loadFile(f.name)}
                className={`h-9 rounded-xl border px-3 text-xs font-bold ${
                  selected === f.name
                    ? "border-amber-400/60 bg-amber-400/15 text-amber-200"
                    : "border-sl-line text-sl-dim"
                }`}
              >
                {CORE_FILE_LABELS[f.name] ?? f.name}
              </button>
            ))}
          </div>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={contentLoading || saving}
            dir="auto"
            aria-label={`محتوى ${selected}`}
            placeholder={contentLoading ? "جاري التحميل…" : "اكتب هنا…"}
            className="min-h-44 w-full rounded-2xl border border-sl-line bg-sl-bg p-3 text-sm leading-6 text-sl-ink"
          />
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={saveFile}
              disabled={saving || contentLoading}
              className="h-10 rounded-xl bg-amber-400 px-4 text-sm font-extrabold text-black disabled:opacity-40"
            >
              حفظ الملف
            </button>
            {savedAt ? <span className="text-xs font-bold text-emerald-300">{savedAt}</span> : null}
          </div>

          <div className="mt-4">
            <p className="mb-2 text-xs font-extrabold text-sl-ink">صفحات الأشخاص ({people.length})</p>
            {people.length === 0 ? (
              <p className="text-xs leading-5 text-sl-dim">
                مفيش صفحات أشخاص لسه — بتتضاف بس لما تسمّي شخص بنفسك.
              </p>
            ) : (
              people.map((p) => (
                <div key={p.file} className="flex items-center justify-between gap-3 border-b border-sl-line/60 py-2 last:border-0">
                  <button
                    type="button"
                    onClick={() => void loadFile(p.file)}
                    className="min-w-0 text-right text-sm font-bold text-sl-ink"
                  >
                    {p.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deletePerson(p.file, p.name)}
                    className="h-8 shrink-0 rounded-lg border border-red-400/30 px-2.5 text-[11px] font-bold text-red-300"
                  >
                    حذف
                  </button>
                </div>
              ))
            )}
          </div>

          {daily.length > 0 ? (
            <div className="mt-4">
              <p className="mb-2 text-xs font-extrabold text-sl-ink">اليوميات ({daily.length})</p>
              <div className="flex flex-wrap gap-2">
                {daily.slice(0, 14).map((d) => (
                  <button
                    key={d.name}
                    type="button"
                    onClick={() => void loadFile(d.name)}
                    className="h-8 rounded-lg border border-sl-line px-2.5 text-[11px] font-bold text-sl-dim"
                  >
                    {d.name.replace("memory/", "")}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}
