// ═══════════════════════════════════════════════════════════════════
// استوديو الوسائط «🎬» — توليد صور حقيقي عبر RPC image.generate
// (نفس خط استوديو المنصة: zhipu cogview + سقوط Gemini). اكتب وصف،
// اختار المقاس، ودوس توليد — الصورة بتظهر هنا وتتخزن في معرض الجلسة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Download, ImageIcon, Loader2, Trash2, Wand2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, SectionCard, StatCard, EmptyState, ErrorBanner } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface GenImage {
  id: string;
  prompt: string;
  size: string;
  src: string;
  provider?: string;
  createdAt: string;
}

// المقاسات المدعومة (عقد image.generate)
const SIZES = [
  { value: "1024x1024", labelAr: "مربع ١:١", dims: "1024×1024", aspect: "aspect-square" },
  { value: "1344x768", labelAr: "عريض ٧:٤", dims: "1344×768", aspect: "aspect-[7/4]" },
  { value: "768x1344", labelAr: "طولي ٤:٧", dims: "768×1344", aspect: "aspect-[4/7]" },
] as const;

const EXAMPLE_PROMPTS = [
  "قطة فضائية بستايل رسم زيتي، خلفية مجرة بنفسجية",
  "مدينة عربية مستقبلية وقت الغروب، إضاءة دافئة",
  "شعار بسيط لمنصة ذكاء اصطناعي، خلفية داكنة",
];

function aspectOf(size: string): string {
  return SIZES.find((s) => s.value === size)?.aspect ?? "aspect-square";
}

export default function StudioPage() {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<string>("1024x1024");
  const [generating, setGenerating] = useState(false);
  const [gallery, setGallery] = useState<GenImage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const latest = gallery[0] ?? null;
  const totalPixels = useMemo(
    () => gallery.reduce((acc, g) => acc + Number(g.size.split("x")[0] ?? 0) * Number(g.size.split("x")[1] ?? 0), 0),
    [gallery]
  );

  const run = async (p: string, s: string) => {
    const clean = p.trim();
    if (!clean) {
      toast({ title: "اكتب وصف الصورة الأول", description: "الوصف النصي هو اللي بيتولد منه الرسم" });
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const res = (await selenaApi.rpc("image.generate", { prompt: clean, size: s })) as {
        imageBase64?: string;
        mime?: string;
        provider?: string;
      };
      const b64 = typeof res?.imageBase64 === "string" ? res.imageBase64 : "";
      if (!b64) throw new Error("التوليد رجّع صورة فاضية");
      const mime = typeof res?.mime === "string" && res.mime ? res.mime : "image/png";
      setGallery((g) => [
        {
          id: crypto.randomUUID(),
          prompt: clean,
          size: s,
          src: `data:${mime};base64,${b64}`,
          provider: typeof res?.provider === "string" ? res.provider : undefined,
          createdAt: new Date().toISOString(),
        },
        ...g,
      ]);
      toast({ title: "الصورة جاهزة 🎨", description: "اتولدت واتحفظت في معرض الجلسة" });
    } catch (err) {
      const msg = (err as Error).message || "توليد الصورة فشل";
      setError(msg);
      toast({ title: "توليد الصورة فشل", description: msg, variant: "destructive" });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <PageFrame
      title="استوديو الوسائط"
      icon="🎬"
      subtitle="توليد صور من وصف نصي — محرك الاستوديو الحقيقي للمنصة عبر image.generate"
    >
      {/* الملحن */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-sl-ink">
          <Wand2 className="h-4 w-4 text-violet-300" aria-hidden="true" />
          وصف الصورة
        </h2>

        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value.slice(0, 2000))}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void run(prompt, size);
          }}
          rows={3}
          maxLength={2000}
          placeholder="اكتب وصف الصورة اللي بتتخيلها… (مثال: قطة فضائية بستايل رسم زيتي)"
          aria-label="وصف الصورة المطلوب توليدها"
          className="min-h-24 rounded-xl border-sl-line bg-sl-bg text-sm leading-7 text-sl-ink placeholder:text-sl-dim"
        />
        <p className="mt-1 text-end text-[11px] text-sl-dim" dir="ltr">
          {prompt.length}/2000 · Ctrl+Enter للتوليد
        </p>

        {/* المقاس */}
        <div className="mt-3">
          <p className="mb-2 text-xs font-bold text-sl-dim">المقاس</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="مقاس الصورة">
            {SIZES.map((s) => {
              const on = size === s.value;
              return (
                <button
                  key={s.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSize(s.value)}
                  className={cn(
                    "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-2 text-center transition-colors",
                    on
                      ? "border-violet-400/60 bg-violet-400/10 text-violet-200"
                      : "border-sl-line bg-sl-surface2 text-sl-dim hover:border-violet-400/30 hover:text-sl-ink"
                  )}
                >
                  <span className="text-xs font-bold">{s.labelAr}</span>
                  <span className="text-[10px] tabular-nums" dir="ltr">
                    {s.dims}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* أمثلة */}
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setPrompt(ex)}
              className="min-h-9 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1.5 text-[11px] font-semibold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
              aria-label={`استخدام المثال: ${ex}`}
            >
              {ex}
            </button>
          ))}
        </div>

        <Button
          type="button"
          onClick={() => void run(prompt, size)}
          disabled={generating}
          className="mt-4 h-11 w-full rounded-xl text-sm font-extrabold sl-grad-bg text-white disabled:opacity-60"
          aria-label="توليد الصورة"
        >
          {generating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              شغّالين على رسمك…
            </>
          ) : (
            <>
              <Wand2 className="h-4 w-4" aria-hidden="true" />
              ولّد الصورة
            </>
          )}
        </Button>
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorBanner error={error} onRetry={() => void run(prompt || (latest?.prompt ?? ""), size)} />
        </div>
      ) : null}

      {/* الإحصائيات */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="صور الجلسة" value={gallery.length} />
        <StatCard label="آخر مقاس" value={latest ? latest.size : "—"} hint={latest ? "بكسل" : undefined} />
        <StatCard label="المحرك" value={latest?.provider ?? "الاستوديو"} hint="آخر مزود ولّد" />
        <StatCard label="إجمالي البكسلات" value={totalPixels ? totalPixels.toLocaleString("en-US") : "—"} />
      </div>

      {/* أحدث صورة */}
      <SectionCard title="أحدث صورة">
        {generating ? (
          <div
            className={cn("w-full animate-pulse rounded-2xl border border-sl-line bg-white/5", aspectOf(size))}
            role="status"
            aria-label="جاري توليد الصورة"
          >
            <div className="flex h-full items-center justify-center gap-2 text-sm font-semibold text-sl-dim">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              الاستوديو بيرسم…
            </div>
          </div>
        ) : latest ? (
          <figure className="overflow-hidden rounded-2xl border border-sl-line bg-sl-bg">
            { }
            <img
              src={latest.src}
              alt={latest.prompt}
              className={cn("w-full object-contain", aspectOf(latest.size))}
            />
            <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-sl-line px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[11px] text-sl-dim" title={latest.prompt}>
                {latest.prompt}
              </span>
              <a
                href={latest.src}
                download={`selena-studio-${latest.id.slice(0, 8)}.png`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
                aria-label="تحميل الصورة"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                تحميل
              </a>
            </figcaption>
          </figure>
        ) : (
          <EmptyState
            icon="🎨"
            text="لسه مفيش صور في الجلسة — اكتب وصف فوق ودوس «ولّد الصورة» وهتلاقيها هنا ومعرض تحتها."
          />
        )}
      </SectionCard>

      {/* المعرض */}
      <SectionCard
        title={`معرض الجلسة (${gallery.length})`}
        actions={
          gallery.length ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setGallery([]);
                toast({ title: "المعرض اتفرّغ" });
              }}
              className="h-9 gap-1.5 text-xs text-sl-dim hover:text-red-300"
              aria-label="مسح معرض الجلسة"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              مسح الكل
            </Button>
          ) : undefined
        }
      >
        {gallery.length === 0 ? (
          <EmptyState icon="🖼️" text="الصور المتولدة في الجلسة دي هتتجمّع هنا — تشيلها بتحميل ومسح." />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {gallery.map((g) => (
              <figure key={g.id} className="group relative overflow-hidden rounded-xl border border-sl-line bg-sl-bg">
                { }
                <img src={g.src} alt={g.prompt} className={cn("w-full object-cover", aspectOf(g.size))} loading="lazy" />
                <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-black/60 px-2 py-1.5 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
                  <span className="min-w-0 truncate text-[10px] text-sl-ink" title={g.prompt}>
                    {g.prompt}
                  </span>
                  <a
                    href={g.src}
                    download={`selena-studio-${g.id.slice(0, 8)}.png`}
                    aria-label={`تحميل الصورة: ${g.prompt}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sl-ink hover:bg-white/10"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        <span>
          الاستوديو بينادي على <span dir="ltr" className="font-mono">RPC image.generate</span> — نفس خط استوديو
          المنصة (zhipu cogview مع ترجمة العربية المرفوضة + سقوط لـ Gemini). الوصف بيتولد منه الصورة مباشرة،
          والصور بتتخزن في الجلسة فقط (مهو مش رافعينها للسيرفر من هنا).
        </span>
      </p>
    </PageFrame>
  );
}
