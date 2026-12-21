// ═══════════════════════════════════════════════════════════════════
// تحليل الصور «👁» — معمل رؤية حقيقي عبر RPC vision.describe: ارفع
// أي صورة (تتقرا محليًا بـ FileReader وتتبعت base64)، اكتب سؤالك
// اختياري، وخلّي محرك الرؤية يوصّفها ويجاوبك بالعربي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useRef, useState } from "react";
import { Copy, Eye, ImagePlus, Loader2, ScanEye, Trash2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, SectionCard, StatCard, EmptyState, ErrorBanner } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface PickedImage {
  name: string;
  dataUrl: string;
  base64: string;
  sizeKb: number;
}

const EXAMPLE_QUESTIONS = [
  "وصف الصورة دي بالتفصيل",
  "إيه الألوان المسيطرة في الصورة؟",
  "اكتب تعليق مضحك على الصورة دي",
];

function readFileAsImage(file: File): Promise<PickedImage> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("الملف لازم يكون صورة (PNG/JPG/WebP)"));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error("الصورة أكبر من ٨ ميجا — صغّرها الأول"));
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result ?? "");
      const comma = dataUrl.indexOf(",");
      const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      if (!base64) {
        reject(new Error("قراءة الصورة فشلت"));
        return;
      }
      resolve({ name: file.name, dataUrl, base64, sizeKb: Math.round(file.size / 1024) });
    };
    reader.onerror = () => reject(new Error("قراءة الصورة فشلت"));
    reader.readAsDataURL(file);
  });
}

export default function VisionLabPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<PickedImage | null>(null);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const img = await readFileAsImage(file);
      setImage(img);
      setAnswer(null);
      setAsked(null);
      setError(null);
      toast({ title: "الصورة جاهزة للتحليل", description: `${img.name} (${img.sizeKb} كيلوبايت)` });
    } catch (err) {
      toast({ title: "اختيار الصورة فشل", description: (err as Error).message, variant: "destructive" });
    }
  };

  const analyze = async (q?: string) => {
    if (!image) {
      toast({ title: "اختار صورة الأول", description: "محرك الرؤية محتاج صورة يشوفها" });
      return;
    }
    const clean = (q ?? question).trim();
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, unknown> = { imageBase64: image.base64 };
      if (clean) params.question = clean;
      const res = (await selenaApi.rpc("vision.describe", params)) as { text?: unknown };
      const text = typeof res?.text === "string" ? res.text : String(res ?? "");
      if (!text) throw new Error("محرك الرؤية رجّع رد فاضي");
      setAnswer(text);
      setAsked(clean || "وصف الصورة دي بالتفصيل");
      toast({ title: "التحليل جاهز 👁" });
    } catch (err) {
      const msg = (err as Error).message || "تحليل الصورة فشل";
      setError(msg);
      toast({ title: "تحليل الصورة فشل", description: msg, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const copyAnswer = async () => {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
      toast({ title: "التحليل اتنسخ 📋" });
    } catch {
      toast({ title: "النسخ فشل في المتصفح ده", variant: "destructive" });
    }
  };

  return (
    <PageFrame
      title="تحليل الصور"
      icon="👁"
      subtitle="معمل الرؤية — ارفع صورة واسأل عنها أي حاجة عبر vision.describe"
    >
      {/* الرفع + المعاينة */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-sl-ink">
          <ImagePlus className="h-4 w-4 text-violet-300" aria-hidden="true" />
          الصورة
        </h2>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="اختيار صورة للتحليل"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />

        {image ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <figure className="relative mx-auto w-full max-w-xs overflow-hidden rounded-xl border border-sl-line bg-sl-bg sm:mx-0 sm:w-44">
              { }
              <img src={image.dataUrl} alt={image.name} className="max-h-56 w-full object-contain" />
              <figcaption className="truncate border-t border-sl-line px-2 py-1 text-[10px] text-sl-dim" dir="ltr">
                {image.name} · {image.sizeKb}KB
              </figcaption>
            </figure>
            <div className="flex flex-1 flex-col gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => fileRef.current?.click()}
                className="h-11 rounded-xl border-sl-line text-sm font-bold"
                aria-label="تغيير الصورة"
              >
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                غيّر الصورة
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setImage(null);
                  setAnswer(null);
                  setAsked(null);
                  setError(null);
                }}
                className="h-11 rounded-xl border-red-400/30 text-sm font-bold text-red-300 hover:bg-red-400/10"
                aria-label="مسح الصورة"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                امسحها
              </Button>
              <p className="text-[11px] leading-5 text-sl-dim">
                الصورة بتتقرا في المتصفح بتاعك وبتتبعت base64 لمحرك الرؤية — مش بتتخزن على السيرفر من هنا.
              </p>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-sl-line bg-sl-surface2 px-4 py-6 text-center transition-colors hover:border-violet-400/40"
            aria-label="اختيار صورة للتحليل"
          >
            <ImagePlus className="h-8 w-8 text-sl-dim" aria-hidden="true" />
            <span className="text-sm font-bold text-sl-ink">اختار صورة</span>
            <span className="text-[11px] text-sl-dim">PNG / JPG / WebP — حتى ٨ ميجا</span>
          </button>
        )}

        {/* السؤال */}
        <div className="mt-4">
          <label htmlFor="vision-question" className="mb-2 block text-xs font-bold text-sl-dim">
            سؤالك عن الصورة (اختياري)
          </label>
          <Input
            id="vision-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value.slice(0, 1000))}
            onKeyDown={(e) => {
              if (e.key === "Enter") void analyze();
            }}
            maxLength={1000}
            placeholder="اسأل أي حاجة عن الصورة… (لو فاضي: وصف كامل)"
            aria-label="السؤال عن الصورة"
            className="h-11 rounded-xl border-sl-line bg-sl-bg text-sm text-sl-ink placeholder:text-sl-dim"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {EXAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuestion(q)}
                className="min-h-9 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1.5 text-[11px] font-semibold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
                aria-label={`استخدام السؤال: ${q}`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <Button
          type="button"
          onClick={() => void analyze()}
          disabled={loading || !image}
          className="mt-4 h-11 w-full rounded-xl text-sm font-extrabold sl-grad-bg text-white disabled:opacity-60"
          aria-label="حلّل الصورة"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              العين بتشوف…
            </>
          ) : (
            <>
              <ScanEye className="h-4 w-4" aria-hidden="true" />
              حلّل الصورة
            </>
          )}
        </Button>
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorBanner error={error} onRetry={() => void analyze()} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="حالة الصورة" value={image ? "مرفوعة" : "فاضية"} tone={image ? "good" : "default"} />
        <StatCard label="حجم الصورة" value={image ? `${image.sizeKb}KB` : "—"} />
        <StatCard label="طول التحليل" value={answer ? answer.length.toLocaleString("en-US") : "—"} hint="حرف" />
        <StatCard label="الحالة" value={loading ? "بتحلّل" : answer ? "خلصنا" : "جاهز"} tone={loading ? "warn" : answer ? "good" : "default"} />
      </div>

      {/* التحليل */}
      <SectionCard
        title="تحليل محرك الرؤية"
        actions={
          answer ? (
            <button
              type="button"
              onClick={() => void copyAnswer()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
              aria-label="نسخ التحليل"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              نسخ
            </button>
          ) : undefined
        }
      >
        {loading ? (
          <div className="flex flex-col gap-3" role="status" aria-label="جاري تحليل الصورة">
            <div className="h-3 w-full animate-pulse rounded bg-white/5" />
            <div className="h-3 w-11/12 animate-pulse rounded bg-white/5" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-white/5" />
          </div>
        ) : answer ? (
          <>
            {asked ? (
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-violet-300">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {asked}
              </p>
            ) : null}
            <div
              className="whitespace-pre-wrap rounded-xl border border-sl-line bg-sl-bg p-4 text-sm leading-7 text-sl-ink"
              aria-label="نص تحليل الصورة"
            >
              {answer}
            </div>
          </>
        ) : (
          <EmptyState
            icon="👁"
            text={
              image
                ? "الصورة مرفوعة وجاهزة — اكتب سؤالك (أو سيبه فاضي) ودوس «حلّل الصورة»."
                : "مفيش صورة لسه — اختار صورة فوق الأول وبعدين اسأل عنها."
            }
          />
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <ScanEye className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        <span>
          المعمل بينادي على <span dir="ltr" className="font-mono">RPC vision.describe</span> — سلسلة الرؤية
          الحقيقية للمنصة (Qwen Vision + سقوط Gemini). الصورة بتتبعت base64 مع سؤالك، والرد بيوصفها بالعربي
          بالتفصيل.
        </span>
      </p>
    </PageFrame>
  );
}
