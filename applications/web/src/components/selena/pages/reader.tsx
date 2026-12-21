// ═══════════════════════════════════════════════════════════════════
// القارئ «📖» — متصفح صفحات الويب الحقيقي عبر RPC web.read: حطّ أي
// رابط والسيرفر بفتحه (User-Agent حقيقي) ويرجّع العنوان + النص
// المستخرج + الروابط. نفس محرك متصفح سيلينا اللي الشات بيستخدمه.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { BookOpen, Copy, Link2, Loader2, Globe } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, SectionCard, StatCard, EmptyState, ErrorBanner } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ReadDoc {
  url: string;
  title: string;
  text: string;
  links: string[];
}

const EXAMPLE_URLS = [
  "https://example.com",
  "https://news.ycombinator.com",
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function normalizeLinks(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of Array.isArray(raw) ? raw : []) {
    const s = String(l ?? "");
    if (!/^https?:\/\//i.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.slice(0, 40);
}

export default function ReaderPage() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [doc, setDoc] = useState<ReadDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (target?: string) => {
    const clean = (target ?? url).trim();
    if (!clean) {
      toast({ title: "حطّ رابط الصفحة الأول" });
      return;
    }
    if (!/^https?:\/\//i.test(clean)) {
      toast({ title: "الرابط لازم يبدأ بـ http أو https", variant: "destructive" });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = (await selenaApi.rpc("web.read", { url: clean })) as Record<string, unknown>;
      const text = String(res?.text ?? "");
      if (!text && !res?.title) throw new Error("الصفحة رجعت فاضية — يمكن محتواها JS أو محجوب");
      setDoc({
        url: String(res?.url ?? clean),
        title: String(res?.title ?? hostOf(clean)),
        text,
        links: normalizeLinks(res?.links),
      });
      toast({ title: "الصفحة اتقرت 📖", description: `${text.length.toLocaleString("en-US")} حرف مستخرج` });
    } catch (err) {
      const msg = (err as Error).message || "قراءة الصفحة فشلت";
      setError(msg);
      setDoc(null);
      toast({ title: "قراءة الصفحة فشلت", description: msg, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const copyText = async () => {
    if (!doc?.text) return;
    try {
      await navigator.clipboard.writeText(`${doc.title}\n${doc.url}\n\n${doc.text}`);
      toast({ title: "النص اتنسخ 📋" });
    } catch {
      toast({ title: "النسخ فشل في المتصفح ده", variant: "destructive" });
    }
  };

  return (
    <PageFrame
      title="القارئ"
      icon="📖"
      subtitle="متصفح صفحات حقيقي — افتح أي رابط واقرأ النص المستخرج منه عبر web.read"
    >
      {/* شريط الرابط */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Globe
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
              aria-hidden="true"
            />
            <Input
              dir="ltr"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void run();
              }}
              placeholder="https://example.com/article"
              aria-label="رابط الصفحة المطلوب قراءتها"
              className="h-11 rounded-xl border-sl-line bg-sl-bg ps-10 text-left font-mono text-sm text-sl-ink placeholder:text-sl-dim"
            />
          </div>
          <Button
            type="button"
            onClick={() => void run()}
            disabled={loading}
            className="h-11 rounded-xl px-6 text-sm font-extrabold sl-grad-bg text-white disabled:opacity-60 sm:w-auto"
            aria-label="اقرأ الصفحة"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            )}
            {loading ? "بنفتح الصفحة…" : "اقرأ"}
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-sl-dim">جرّب:</span>
          {EXAMPLE_URLS.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setUrl(ex);
                void run(ex);
              }}
              dir="ltr"
              className="min-h-9 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1.5 font-mono text-[11px] font-semibold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
              aria-label={`قراءة ${ex}`}
            >
              {ex.replace(/^https?:\/\//, "")}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorBanner error={error} onRetry={() => void run(url)} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="حروف المستخرجة" value={doc ? doc.text.length.toLocaleString("en-US") : "—"} />
        <StatCard label="الروابط" value={doc ? doc.links.length : "—"} />
        <StatCard label="كلمات تقريبية" value={doc ? (doc.text.split(/\s+/).filter(Boolean).length).toLocaleString("en-US") : "—"} />
        <StatCard label="الحالة" value={loading ? "بتتقرا" : doc ? "اتقرت" : "جاهز"} tone={loading ? "warn" : doc ? "good" : "default"} />
      </div>

      {/* المستند */}
      <SectionCard
        title={doc ? doc.title : "الصفحة المقروءة"}
        actions={
          doc ? (
            <button
              type="button"
              onClick={() => void copyText()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
              aria-label="نسخ نص الصفحة"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              نسخ النص
            </button>
          ) : undefined
        }
      >
        {loading ? (
          <div className="flex flex-col gap-3" role="status" aria-label="جاري قراءة الصفحة">
            <div className="h-6 w-2/3 animate-pulse rounded-lg bg-white/5" />
            <div className="h-3 w-full animate-pulse rounded bg-white/5" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-white/5" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-white/5" />
            <div className="h-3 w-full animate-pulse rounded bg-white/5" />
          </div>
        ) : doc ? (
          <>
            <a
              href={doc.url}
              target="_blank"
              rel="noopener noreferrer"
              dir="ltr"
              className="mb-3 inline-flex max-w-full items-center gap-1.5 truncate rounded-full bg-white/5 px-3 py-1.5 font-mono text-[11px] text-sl-dim transition-colors hover:text-violet-300"
              aria-label="فتح الصفحة الأصلية"
            >
              <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              {doc.url}
            </a>
            <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-sl-line bg-sl-bg p-4 text-sm leading-7 text-sl-ink slim-scroll" aria-label="نص الصفحة المستخرج" dir="auto">
              {doc.text || "— النص فاضي بس العنوان والروابط موجودين —"}
            </div>
          </>
        ) : (
          <EmptyState
            icon="📖"
            text="حطّ رابط أي صفحة فوق (مقالة/توثيق/خبر) — القارئ هيفتحها من السيرفر ويعرض النص المستخرج وروابطها."
          />
        )}
      </SectionCard>

      {/* الروابط */}
      {doc && doc.links.length > 0 ? (
        <SectionCard title={`روابط الصفحة (${doc.links.length})`}>
          <ul className="flex flex-col gap-1.5">
            {doc.links.map((l) => (
              <li key={l}>
                <a
                  href={l}
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="block truncate rounded-lg px-2 py-1.5 font-mono text-[11px] text-sl-dim transition-colors hover:bg-white/5 hover:text-violet-300"
                  aria-label={`فتح الرابط ${l}`}
                >
                  {l}
                </a>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        <span>
          القارئ بينادي على <span dir="ltr" className="font-mono">RPC web.read</span> — نفس محرك متصفح سيلينا: بفتح
          الرابط من السيرفر بـ User-Agent حقيقي، بيشيل السكريبتات والستايلات، وبيرجّع العنوان والنص والروابط.
          الصفحات اللي محتواها كله JavaScript ممكن ترجع فاضية.
        </span>
      </p>
    </PageFrame>
  );
}
