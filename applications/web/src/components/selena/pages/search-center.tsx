// ═══════════════════════════════════════════════════════════════════
// مركز البحث «🔎» — بحث ويب حقيقي عبر RPC search.web (DuckDuckGo من
// السيرفر + سقوط Gemini grounding). اكتب استعلامك، حدد عدد النتائج،
// وشوف النتائج الحقيقية بمقاصدها وروابطها الخارجية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { ExternalLink, Loader2, Search, SearchX } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, SectionCard, StatCard, EmptyState, ErrorBanner, PageSkeleton } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

const NUM_OPTIONS = [4, 6, 8, 10] as const;

const EXAMPLE_QUERIES = ["أسعار الذهب اليوم في مصر", "أخبار الذكاء الاصطناعي آخر ساعة", "Next.js 16 release notes"];

function normalizeResult(r: unknown): WebResult | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  const url = String(o.url ?? o.link ?? o.href ?? "");
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    title: String(o.title ?? o.name ?? url),
    url,
    snippet: String(o.snippet ?? o.description ?? o.body ?? ""),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function faviconOf(url: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(url))}&sz=64`;
}

export default function SearchCenterPage() {
  const [query, setQuery] = useState("");
  const [num, setNum] = useState<number>(6);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<WebResult[]>([]);
  const [searched, setSearched] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (q?: string) => {
    const clean = (q ?? query).trim();
    if (!clean) {
      toast({ title: "اكتب كلمات البحث الأول" });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = (await selenaApi.rpc("search.web", { query: clean, num })) as { results?: unknown };
      const list = (Array.isArray(res?.results) ? res.results : [])
        .map(normalizeResult)
        .filter((x): x is WebResult => x !== null);
      setResults(list);
      setSearched(clean);
      toast({
        title: list.length ? `لقيت ${list.length} نتيجة` : "مفيش نتائج للاستعلام ده",
        description: list.length ? "النتائج حقيقية من الإنترنت" : "جرّب كلمات تانية أو بصّص في مصدر تاني",
      });
    } catch (err) {
      const msg = (err as Error).message || "البحث فشل";
      setError(msg);
      setResults([]);
      toast({ title: "البحث فشل", description: msg, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageFrame
      title="مركز البحث"
      icon="🔎"
      subtitle="بحث حقيقي في الإنترنت — نتائج مباشرة من محركات الويب عبر search.web"
    >
      {/* ملحن البحث */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void run();
              }}
              placeholder="ابحث في الإنترنت… مثال: أسعار الذهب اليوم"
              aria-label="كلمات البحث"
              className="h-11 rounded-xl border-sl-line bg-sl-bg ps-10 text-sm text-sl-ink placeholder:text-sl-dim"
            />
          </div>
          <Button
            type="button"
            onClick={() => void run()}
            disabled={loading}
            className="h-11 rounded-xl px-6 text-sm font-extrabold sl-grad-bg text-white disabled:opacity-60 sm:w-auto"
            aria-label="ابحث"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            {loading ? "بندوّر…" : "ابحث"}
          </Button>
        </div>

        {/* عدد النتائج */}
        <div className="mt-3">
          <p className="mb-2 text-xs font-bold text-sl-dim">عدد النتائج</p>
          <div className="flex gap-2" role="radiogroup" aria-label="عدد النتائج">
            {NUM_OPTIONS.map((n) => {
              const on = num === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setNum(n)}
                  className={cn(
                    "min-h-11 min-w-11 rounded-xl border px-3 text-sm font-bold tabular-nums transition-colors",
                    on
                      ? "border-violet-400/60 bg-violet-400/10 text-violet-200"
                      : "border-sl-line bg-sl-surface2 text-sl-dim hover:border-violet-400/30 hover:text-sl-ink"
                  )}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </div>

        {/* استعلامات سريعة */}
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLE_QUERIES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQuery(ex.trim());
                void run(ex.trim());
              }}
              className="min-h-9 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1.5 text-[11px] font-semibold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
              aria-label={`بحث سريع: ${ex}`}
            >
              {ex.trim()}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorBanner error={error} onRetry={() => void run(searched ?? query)} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="النتائج" value={results.length} hint={searched ? `«${searched}»` : "لسه مفيش بحث"} />
        <StatCard label="المصادر الخارجية" value={new Set(results.map((r) => hostOf(r.url))).size} />
        <StatCard label="آخر استعلام" value={searched ?? "—"} />
        <StatCard label="الوضع" value={loading ? "بندوّر…" : results.length ? "خلصنا" : "جاهز"} tone={loading ? "warn" : results.length ? "good" : "default"} />
      </div>

      {/* النتائج */}
      <SectionCard title={searched ? `نتائج «${searched}»` : "النتائج"}>
        {loading ? (
          <PageSkeleton rows={4} />
        ) : results.length === 0 ? (
          <EmptyState
            icon="🔎"
            text={searched ? "مفيش نتائج للاستعلام ده — جرّب صياغة تانية أو زوّد عدد النتائج." : "اكتب استعلام فوق وشوف نتائج الإنترنت الحقيقية هنا."}
          />
        ) : (
          <ol className="flex flex-col gap-3">
            {results.map((r, i) => (
              <li key={`${r.url}-${i}`}>
                <article className="rounded-2xl border border-sl-line bg-sl-surface2 p-4 transition-colors hover:border-violet-400/30">
                  <div className="flex items-start gap-3">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/5 text-xs font-extrabold text-sl-dim tabular-nums"
                      aria-hidden="true"
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block break-words text-sm font-extrabold leading-6 text-sl-ink hover:text-violet-300"
                        aria-label={`فتح النتيجة: ${r.title}`}
                      >
                        {r.title}
                      </a>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-sl-dim">
                        { }
                        <img
                          src={faviconOf(r.url)}
                          alt=""
                          width={14}
                          height={14}
                          className="h-3.5 w-3.5 rounded-sm"
                          loading="lazy"
                        />
                        <span dir="ltr" className="truncate font-mono">
                          {hostOf(r.url)}
                        </span>
                      </div>
                      {r.snippet ? (
                        <p className="mt-2 break-words text-xs leading-6 text-sl-dim">{r.snippet}</p>
                      ) : null}
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-1.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
                        aria-label={`فتح المصدر في تاب جديد: ${hostOf(r.url)}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        فتح المصدر
                      </a>
                    </div>
                  </div>
                </article>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <SearchX className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        <span>
          المركز بينادي على <span dir="ltr" className="font-mono">RPC search.web</span> من السيرفر — بحث حقيقي
          (DuckDuckGo lite مجانًا + سقوط لـ Gemini grounding) وبيشتغل من الإنتاج والسندبوكس. الروابط بتفتح في
          تاب جديد، والمقاصد جاية من محرك البحث نفسه.
        </span>
      </p>
    </PageFrame>
  );
}
