// ═══════════════════════════════════════════════════════════════════
// الهوية البصرية لسيلينا (🎨) — لوحة الهوية الكاملة: العلامة بنسخها
// الـ١٣ + نظام الألوان + الخطوط + الوردمارك + قواعد الاستخدام.
// كل الأصول حقيقية من /brand — الصفحة عرض صافي بلا أي باك-إند.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState, type ReactNode } from "react";
import { PageFrame } from "./page-kit";

/* ─── بيانات الهوية ─── */
const PALETTE = [
  { name: "أوبسيديان", en: "Obsidian", hex: "#10100F", role: "الأساس الداكن — خلفيات الوضع الليلي", dark: true },
  { name: "عاجي دافئ", en: "Warm Ivory", hex: "#F7F5EF", role: "الأساس الفاتح — نصوص على أوبسيديان وخلفيات الوضع النهاري", dark: false },
  { name: "ذهبي فاتح", en: "Gold Light", hex: "#F4DE8A", role: "الإبرازات والنصوص الذهبية على الداكن", dark: false },
  { name: "ذهبي", en: "Gold", hex: "#DDB33F", role: "اللون الرئيسي — الشعار والأكسنت والتدرّج", dark: false },
  { name: "ذهبي عميق", en: "Gold Deep", hex: "#A97820", role: "الحدود الدافئة والتدرّج العميق والأزرار", dark: false },
];

const VERSIONS: { img: string; title: string; desc: string; tile: string; svg?: string }[] = [
  {
    img: "/brand/logo-gold-on-obsidian.png", svg: "/brand/logo-gold-on-obsidian.svg",
    title: "١ · الذهبي على أوبسيديان", desc: "النسخة الرئيسية — الوضع الليلي والتطبيق",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/logo-white-on-obsidian.png", svg: "/brand/logo-white-on-obsidian.svg",
    title: "٢ · الأبيض على أوبسيديان", desc: "الحد الأدنى الرسمي — خلفيات داكنة صافية",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/logo-obsidian-on-ivory.png", svg: "/brand/logo-obsidian-on-ivory.svg",
    title: "٣ · الأوبسيديان على العاجي", desc: "الطباعة والوضع النهاري والمستندات",
    tile: "bg-[#F7F5EF]",
  },
  {
    img: "/brand/logo-transparent.png", svg: "/brand/logo-transparent.svg",
    title: "٤ · الشفافة", desc: "التدرّج الذهبي بلا خلفية — تركيب حر",
    tile: "checker",
  },
  {
    img: "/brand/logo-mono-white.png", svg: "/brand/logo-mono-white.svg",
    title: "٥ · مونوكروم أبيض", desc: "الأبيض الصافي — علامات مائية وأوفرلاي",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/logo-mono-black.png", svg: "/brand/logo-mono-black.svg",
    title: "٦ · مونوكروم أسود", desc: "الأسود الصافي — فاكس/طباعة أحادية",
    tile: "checker",
  },
  {
    img: "/brand/app-icon.png", svg: "/brand/app-icon.svg",
    title: "٧ · أيقونة التطبيق", desc: "الأيقونة المربعة ٥١٢/١٩٢ — المتجر والشاشة",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/favicon-32.png", svg: "/brand/favicon.svg",
    title: "٨ · الفافيكون", desc: "الجلِيف المبسّط — واضح من ١٦ بكسل",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/icon-maskable-512.png",
    title: "٩ · PWA القابلة للقصّ", desc: "داخل منطقة الأمان ٨٠٪ — الأندرويد آمن",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/splash-mark.png",
    title: "١٠ · السبلاش", desc: "شاشة الإقلاع — علامة + وردمارك",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/watermark.png", svg: "/brand/watermark.svg",
    title: "١١ · العلامة المائية", desc: "أبيض ٨٪ شفافية — خلفيات المحتوى",
    tile: "bg-[#1E1D1A]",
  },
  {
    img: "/brand/logo-metallic-3d.png", svg: "/brand/logo-metallic.svg",
    title: "١٢ · المعدني ثلاثي الأبعاد", desc: "الذهب المصبوب — الإعلانات والمناسبات",
    tile: "bg-[#10100F]",
  },
  {
    img: "/brand/mascot.png",
    title: "١٣ · الماسكوت", desc: "الشخصية ثلاثية الأبعاد — الترحيب والتسويق",
    tile: "bg-[#10100F]",
  },
];

const RULES_DO = [
  "استخدم العلامة الذهبية على أوبسيديان في الوضع الليلي",
  "العيون الروبوتية دايمًا داخل الشريط الأفقي — دي بصمة سيلينا",
  "أصغر مقاس للعلامة الكاملة: ٢٤ بكسل (تحتها استخدم الفافيكون)",
  "مساحة التنفّس حول العلامة: ربع ارتفاعها من كل جهة",
  "خط الواجهة: Inter للاتيني + IBM Plex Sans Arabic للعربي",
];
const RULES_DONT = [
  "ممنوع إضافة S أو روبوت أو مخ أو دائرة أو عين خارج الشريط",
  "ممنوع قلب العلامة أو تدويرها أو تمديدها",
  "ممنوع تلوينها خارج عائلة الأوبسيديان/العاجي/الذهبيات",
  "ممنوع وضع النسخة الذهبية على خلفية فاتحة (استخدم ٣ أو ٦)",
  "ممنوع وضع العلامة فوق صور مزدحمة بدون طبقة أوبسيديان",
];

/* ─── مكوّنات العرض ─── */

function Tile({ children, kind, className = "" }: { children: ReactNode; kind: string; className?: string }) {
  const base = "relative flex h-36 items-center justify-center overflow-hidden rounded-xl";
  const style =
    kind === "checker"
      ? { backgroundImage: "conic-gradient(#2A2925 90deg, #1C1B18 90deg 180deg, #2A2925 180deg 270deg, #1C1B18 270deg)", backgroundSize: "16px 16px" }
      : undefined;
  return (
    <div className={`${base} ${kind === "checker" ? "" : kind} ${className}`} style={style}>
      {children}
    </div>
  );
}

function ColorSwatch({ c }: { c: (typeof PALETTE)[number] }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.hex);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch { /* clipboard مقفول — تجاهل صامت */ }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="group overflow-hidden rounded-xl border border-sl-line bg-sl-surface text-start transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-[#DDB33F]"
      aria-label={`نسخ ${c.name} ${c.hex}`}
    >
      <div className="flex h-24 items-end justify-between p-3" style={{ backgroundColor: c.hex }}>
        <span
          className="rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold"
          dir="ltr"
          style={{ color: c.dark ? "#F7F5EF" : "#10100F", backgroundColor: c.dark ? "rgba(247,245,239,0.14)" : "rgba(16,16,15,0.10)" }}
        >
          {c.hex}
        </span>
        <span
          className="rounded-md bg-black/25 px-1.5 py-0.5 text-[10px] font-bold text-white opacity-0 transition-opacity group-hover:opacity-100"
          dir="ltr"
        >
          {copied ? "تم النسخ ✓" : "نسخ"}
        </span>
      </div>
      <div className="p-3">
        <p className="text-sm font-extrabold text-sl-ink">{c.name} <span className="font-mono text-[10px] font-normal text-sl-dim" dir="ltr">{c.en}</span></p>
        <p className="mt-1 text-[11px] leading-4 text-sl-dim">{c.role}</p>
      </div>
    </button>
  );
}

function SectionTitle({ kicker, title, desc }: { kicker: string; title: string; desc?: string }) {
  return (
    <div className="mt-8 mb-4 first:mt-0">
      <p className="text-[11px] font-bold tracking-wide text-[#DDB33F]">{kicker}</p>
      <h2 className="mt-1 text-lg font-extrabold text-sl-ink">{title}</h2>
      {desc ? <p className="mt-1 text-xs text-sl-dim">{desc}</p> : null}
    </div>
  );
}

export function BrandIdentityPage() {
  return (
    <PageFrame
      icon="🎨"
      title="الهوية البصرية"
      subtitle="سيلينا — النظام الكامل: العلامة · الألوان · الخطوط · الوردمارك"
    >
      {/* ═══ البطل: العلامة + الوردمارك ═══ */}
      <section className="relative overflow-hidden rounded-2xl border border-[#DDB33F]/25 bg-[#10100F] p-6 sm:p-10">
        {/* توهج ذهبي خلفي */}
        <div aria-hidden className="pointer-events-none absolute -top-24 left-1/2 h-64 w-64 -translate-x-1/2 rounded-full bg-[#DDB33F]/15 blur-3xl" />
        {/* علامة مائية بالزوايا */}
        <img aria-hidden src="/brand/watermark.png" alt="" className="pointer-events-none absolute -bottom-10 -left-10 w-48 opacity-60 select-none" />
        <div className="relative flex flex-col items-center gap-5 text-center">
          <img
            src="/brand/logo-gold-on-obsidian.png"
            alt="شعار سيلينا — العلامة الذهبية على الأوبسيديان"
            width={128}
            height={128}
            fetchPriority="high"
            className="h-32 w-32 rounded-3xl shadow-[0_0_50px_rgba(221,179,63,0.30)] select-none"
          />
          <div className="flex flex-col items-center gap-2">
            <img
              src="/brand/wordmark-gold-transparent-1200w.png"
              alt="SELENA — الوردمارك الذهبي"
              className="h-8 w-auto max-w-[260px] select-none sm:h-10"
            />
            <p className="sl-grad-text text-xl font-extrabold">سيلينا</p>
            <p className="font-mono text-[11px] tracking-[0.3em] text-[#A6A093]" dir="ltr">FYG · FIND YOUR GREATNESS</p>
            <p className="text-sm font-bold text-[#DDB33F]">أوجد عظمتك</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5" aria-label="شريط الألوان">
            {PALETTE.map((c) => (
              <span key={c.hex} className="h-2.5 w-8 rounded-full border border-white/10" style={{ backgroundColor: c.hex }} />
            ))}
          </div>
        </div>
      </section>

      {/* ═══ النسخ الـ١٣ ═══ */}
      <SectionTitle kicker="الشعار" title="النسخ الثلاث عشرة" desc="لكل مقام نسخة — اضغط كرت لأي أصل SVG قابل للتحميل حيث توفر" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {VERSIONS.map((v) => {
          const inner = (
            <>
              <Tile kind={v.tile}>
                <img
                  src={v.img}
                  alt={v.title}
                  loading="lazy"
                  className="max-h-28 w-auto max-w-[80%] select-none object-contain"
                />
              </Tile>
              <div className="p-3">
                <p className="text-[13px] font-extrabold text-sl-ink">{v.title}</p>
                <p className="mt-1 text-[11px] leading-4 text-sl-dim">{v.desc}</p>
                {v.svg ? (
                  <p className="mt-2 inline-flex items-center gap-1 rounded-full border border-[#DDB33F]/30 bg-[#DDB33F]/10 px-2 py-0.5 text-[10px] font-bold text-[#DDB33F]">
                    SVG متاح
                  </p>
                ) : null}
              </div>
            </>
          );
          return v.svg ? (
            <a
              key={v.title}
              href={v.svg}
              download
              className="block overflow-hidden rounded-xl border border-sl-line bg-sl-surface transition-all hover:border-[#DDB33F]/40 hover:shadow-[0_0_24px_rgba(221,179,63,0.12)]"
              aria-label={`تحميل ${v.title}`}
            >
              {inner}
            </a>
          ) : (
            <div key={v.title} className="overflow-hidden rounded-xl border border-sl-line bg-sl-surface">
              {inner}
            </div>
          );
        })}
      </div>

      {/* ═══ الألوان ═══ */}
      <SectionTitle kicker="النظام اللوني" title="أوبسيديان · عاجي دافئ · ذهبيات" desc="اضغط أي لون لنسخ الكود — دي كل ألوان الهوية الرسمية" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {PALETTE.map((c) => <ColorSwatch key={c.hex} c={c} />)}
      </div>

      {/* ═══ الوردمارك ═══ */}
      <SectionTitle kicker="الوردمارك" title="SELENA" desc="IBM Plex Sans Bold بتتبّع حرفي فاخر — مسارات فيكتور حقيقية" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <a href="/brand/wordmark-gold-on-obsidian.svg" download className="group block overflow-hidden rounded-xl border border-sl-line bg-sl-surface transition-all hover:border-[#DDB33F]/40">
          <div className="flex h-28 items-center justify-center bg-[#10100F]">
            <img src="/brand/wordmark-gold-on-obsidian-600w.png" alt="الوردمارك الذهبي على أوبسيديان" loading="lazy" className="h-9 w-auto max-w-[82%] select-none object-contain" />
          </div>
          <p className="p-3 text-[13px] font-extrabold text-sl-ink">الذهبي على أوبسيديان <span className="text-[10px] font-normal text-sl-dim">— الأساسي</span></p>
        </a>
        <a href="/brand/wordmark-obsidian-on-ivory.svg" download className="group block overflow-hidden rounded-xl border border-sl-line bg-sl-surface transition-all hover:border-[#DDB33F]/40">
          <div className="flex h-28 items-center justify-center bg-[#F7F5EF]">
            <img src="/brand/wordmark-obsidian-on-ivory-1200w.png" alt="الوردمارك الأوبسيدياني على العاجي" loading="lazy" className="h-9 w-auto max-w-[82%] select-none object-contain" />
          </div>
          <p className="p-3 text-[13px] font-extrabold text-sl-ink">الأوبسيديان على العاجي <span className="text-[10px] font-normal text-sl-dim">— الطباعة</span></p>
        </a>
      </div>

      {/* ═══ الخطوط ═══ */}
      <SectionTitle kicker="الخطوط" title="Inter + IBM Plex Sans Arabic" desc="خطوط الواجهة الرسمية — مهنية، self-hosted، بلا أي طلب خارجي" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-sl-line bg-sl-surface p-4" dir="ltr">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-extrabold text-sl-ink">Inter</p>
            <p className="font-mono text-[10px] text-sl-dim">Latin · UI</p>
          </div>
          <p className="mt-3 text-5xl font-black leading-tight tracking-tight text-sl-ink">Aa</p>
          <p className="mt-2 text-xs leading-5 text-sl-dim">ABCDEFghijklm 0123456789 — Bold, professional, engineered.</p>
          <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-sl-dim">
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-normal">Regular 400</span>
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-semibold">Semi 600</span>
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-extrabold">Extra 800</span>
          </div>
        </div>
        <div className="rounded-xl border border-sl-line bg-sl-surface p-4">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-extrabold text-sl-ink">IBM Plex Sans Arabic</p>
            <p className="font-mono text-[10px] text-sl-dim" dir="ltr">Arabic · UI</p>
          </div>
          <p className="mt-3 text-5xl font-bold leading-tight text-sl-ink">أب</p>
          <p className="mt-2 text-xs leading-6 text-sl-dim">سيلينا — FYG · أوجد عظمتك · Find Your Greatness. أ ب ت ث ج ح خ.</p>
          <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-sl-dim">
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-normal">عادي ٤٠٠</span>
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-semibold">متوسط ٦٠٠</span>
            <span className="rounded-md bg-sl-surface2 px-2 py-1 font-bold">غامق ٧٠٠</span>
          </div>
        </div>
      </div>

      {/* ═══ الماسكوت والمعدني ═══ */}
      <SectionTitle kicker="الشخصية" title="الماسكوت والمعادن" desc="للترحيب والتسويق والإعلانات — نفس روح العلامة" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="overflow-hidden rounded-xl border border-sl-line bg-sl-surface">
          <div className="flex h-44 items-center justify-center bg-[#10100F]">
            <img src="/brand/mascot.png" alt="ماسكوت سيلينا — الشخصية ثلاثية الأبعاد" loading="lazy" className="h-full w-full object-cover select-none" />
          </div>
          <p className="p-3 text-[13px] font-extrabold text-sl-ink">الماسكوت <span className="text-[10px] font-normal text-sl-dim">— على أوبسيديان</span></p>
        </div>
        <div className="overflow-hidden rounded-xl border border-sl-line bg-sl-surface">
          <div className="flex h-44 items-center justify-center bg-[#F7F5EF]">
            <img src="/brand/mascot-ivory.png" alt="ماسكوت سيلينا على العاجي" loading="lazy" className="h-full w-full object-cover select-none" />
          </div>
          <p className="p-3 text-[13px] font-extrabold text-sl-ink">الماسكوت <span className="text-[10px] font-normal text-sl-dim">— على عاجي دافئ</span></p>
        </div>
        <a href="/brand/logo-metallic.svg" download className="overflow-hidden rounded-xl border border-sl-line bg-sl-surface transition-all hover:border-[#DDB33F]/40">
          <div className="flex h-44 items-center justify-center bg-[#10100F]">
            <img src="/brand/logo-metallic-3d.png" alt="العلامة المعدنية ثلاثية الأبعاد" loading="lazy" className="h-full w-full object-cover select-none" />
          </div>
          <p className="p-3 text-[13px] font-extrabold text-sl-ink">المعدني ٣D <span className="text-[10px] font-normal text-sl-dim">— الذهب المصبوب</span></p>
        </a>
      </div>

      {/* ═══ القواعد ═══ */}
      <SectionTitle kicker="الاستخدام" title="قواعد الهوية" desc="اللي يحفظ اتساق سيلينا في كل مكان" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-emerald-300/25 bg-emerald-300/5 p-4">
          <p className="text-sm font-extrabold text-emerald-300">✓ اعمل</p>
          <ul className="mt-2 space-y-2">
            {RULES_DO.map((r) => (
              <li key={r} className="flex items-start gap-2 text-xs leading-5 text-sl-ink">
                <span aria-hidden className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-300" />
                {r}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-red-300/25 bg-red-300/5 p-4">
          <p className="text-sm font-extrabold text-red-300">✕ ممنوع</p>
          <ul className="mt-2 space-y-2">
            {RULES_DONT.map((r) => (
              <li key={r} className="flex items-start gap-2 text-xs leading-5 text-sl-ink">
                <span aria-hidden className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-red-300" />
                {r}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* ═══ الحُزمة ═══ */}
      <SectionTitle kicker="التنزيل" title="كل الأصول" desc="الملفات الأصلية في مسار /brand — الأيقونات في /icons" />
      <div className="rounded-xl border border-sl-line bg-sl-surface p-4">
        <div className="flex flex-wrap gap-2">
          {[
            ["logo-gold-on-obsidian.svg", "الشعار الرئيسي"],
            ["logo-white-on-obsidian.svg", "الأبيض"],
            ["logo-obsidian-on-ivory.svg", "على العاجي"],
            ["logo-transparent.svg", "الشفافة"],
            ["logo-mono-white.svg", "مونوكروم أبيض"],
            ["logo-mono-black.svg", "مونوكروم أسود"],
            ["app-icon.svg", "أيقونة التطبيق"],
            ["favicon.svg", "الفافيكون"],
            ["watermark.svg", "العلامة المائية"],
            ["logo-metallic.svg", "المعدني SVG"],
            ["wordmark-gold-on-obsidian.svg", "الوردمارك"],
            ["wordmark-obsidian-on-ivory.svg", "الوردمارك فاتح"],
          ].map(([f, label]) => (
            <a
              key={f}
              href={`/brand/${f}`}
              download
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DDB33F]/30 bg-[#DDB33F]/10 px-3 py-1.5 text-[11px] font-bold text-[#DDB33F] transition-colors hover:bg-[#DDB33F]/20"
            >
              <span aria-hidden>⬇</span> {label}
            </a>
          ))}
        </div>
        <p className="mt-3 font-mono text-[10px] leading-4 text-sl-dim" dir="ltr">
          public/brand/ · public/icons/ — SVG حاد من ١٦px حتى ١٠٢٤px · PNG @1x
        </p>
      </div>
    </PageFrame>
  );
}

export default BrandIdentityPage;
