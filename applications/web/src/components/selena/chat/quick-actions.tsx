// ═══════════════════════════════════════════════════════════════════
// V2-BUILD — شرائح إجراءات سريعة للشات (وضع الشغل فقط):
// الضغطة لا تنفّذ شيئًا بذاتها — تملأ الكومبوزر برسالة جاهزة تسمّي
// سيرفر MCP/الأداة المطلوبة، والتنفيذ نفسه يحصل داخل دور هرمس في
// وضع الشغل (سيلينا لا تنادي MCP مباشرة أبدًا). في الوضع السريع لا
// توجد أدوات، لذلك هذه الشرائح لا تظهر إلا في شاشة شات الشغل.
// المالية: قراءة فقط — لا صفقات ولا أوامر ولا تحويلات في أي شريحة.
// arxiv-ai وarxiv-papers مدموجتان في شريحة واحدة (ازدواجية في الأسطول).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { prefillComposer } from "./composer";
import { cn } from "@/lib/utils";

export interface QuickChip {
  id: string;
  label: string;
  prompt: string;
}

export const SEARCH_CHIPS: QuickChip[] = [
  { id: "exa", label: "🔎 Exa", prompt: "استخدم سيرفر MCP «exa» وابحث عن: " },
  { id: "duckduckgo", label: "🦆 DuckDuckGo", prompt: "استخدم سيرفر MCP «duckduckgo» وابحث عن: " },
  { id: "wikipedia", label: "📕 ويكيبيديا", prompt: "استخدم سيرفر MCP «wikipedia» وابحث عن: " },
  { id: "weather", label: "🌦 الطقس", prompt: "استخدم سيرفر MCP «weather» وهات طقس: " },
  { id: "can-i-use", label: "🌐 Can I Use", prompt: "استخدم سيرفر MCP «can-i-use» وابحث عن توافق: " },
];

export const RESEARCH_CHIPS: QuickChip[] = [
  // arxiv مدموجة: arxiv-ai وarxiv-papers سيرفرا بحث أوراق مكرران في الأسطول.
  { id: "arxiv", label: "📄 arXiv", prompt: "استخدم سيرفر arXiv (arxiv-ai/arxiv-papers) وابحث في الأوراق عن: " },
  { id: "pubmed", label: "🧬 PubMed", prompt: "استخدم سيرفر MCP «pubmed» وابحث في الأدبيات الطبية عن: " },
  { id: "deepwiki", label: "📚 DeepWiki", prompt: "استخدم سيرفر MCP «deepwiki» وابحث في توثيق المستودعات عن: " },
  { id: "context7", label: "📖 Context7", prompt: "استخدم سيرفر MCP «context7» وهات توثيق المكتبة: " },
];

export const FINANCE_CHIPS: QuickChip[] = [
  { id: "yahoo-finance", label: "📈 Yahoo Finance", prompt: "قراءة فقط (لا صفقات ولا أوامر): استخدم سيرفر MCP «yahoo-finance» وهات بيانات: " },
  { id: "coinpaprika", label: "🪙 Coinpaprika", prompt: "قراءة فقط (لا صفقات ولا أوامر): استخدم سيرفر MCP «coinpaprika» وهات بيانات: " },
  { id: "finance-agg", label: "💹 تجميع مالي", prompt: "قراءة فقط (لا صفقات ولا أوامر): استخدم سيرفر MCP «finance-agg» وهات بيانات: " },
];

export const EXTRA_CHIPS: QuickChip[] = [
  // كلها مدعومة بأدوات مفعّلة مثبتة: public-holidays إضافة (A)،
  // mcpcalc وhtml2img سيرفرا MCP مفعّلان. لا شريحة ترجمة (لا سيرفر
  // ترجمة مثبّت) ولا توليد صور (لا أداة توليد صور مثبتة) — رُفضتا
  // عمدًا بدل زر تزييني.
  { id: "holidays", label: "📅 العطل وأيام العمل", prompt: "استخدم إضافة «public-holidays» وهات العطل الرسمية في: " },
  { id: "mcpcalc", label: "🧮 حسابات وتحليل", prompt: "استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: " },
  { id: "html2img", label: "🖼️ تحويل لصورة", prompt: "استخدم سيرفر MCP «html2img» وحوّل للصورة: " },
];

function ChipRow({ title, chips }: { title: string; chips: QuickChip[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="px-1 text-[11px] font-bold text-sl-dim">{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => prefillComposer(c.prompt)}
            aria-label={`ملء الشات: ${c.label}`}
            className={cn(
              "flex min-h-[36px] items-center rounded-full border border-sl-line bg-sl-surface2",
              "px-3 py-1.5 text-xs font-bold text-sl-ink transition-colors",
              "hover:border-violet-400/40 hover:bg-violet-400/10"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function QuickActionChips() {
  return (
    <div className="flex w-full flex-col gap-3" aria-label="إجراءات سريعة في شات الشغل">
      <ChipRow title="🔎 بحث سريع (عبر MCP داخل دور الشغل)" chips={SEARCH_CHIPS} />
      <ChipRow title="📚 بحث علمي" chips={RESEARCH_CHIPS} />
      <ChipRow title="💹 مالية — قراءة فقط، بلا أي تنفيذ صفقات" chips={FINANCE_CHIPS} />
      <ChipRow title="⚡ إجراءات إضافية (تواريخ، حساب، تحويل)" chips={EXTRA_CHIPS} />
      <p className="px-1 text-[10px] leading-5 text-sl-dim">
        الشريحة بتملأ رسالتك بس — كمّل كتابة موضوعك ودوس إرسال، والتنفيذ بيحصل جوه دور هرمس.
      </p>
    </div>
  );
}

/** نص تحويل ملف جاهز لدور شغل — يُستخدم من صفحة ملفاتي على ملف مملوك. */
export function fileConversionPrompt(fileName: string, tool: "file2markdown" | "markitdown" | "html2img"): string {
  if (tool === "html2img") {
    return `حوّل الملف «${fileName}» لصورة باستخدام سيرفر MCP «html2img» (الملف موجود في ملفاتي) — واحفظ الناتج في ملفاتي وورّيني إياه.`;
  }
  return `حوّل الملف «${fileName}» لماركداون باستخدام سيرفر MCP «${tool}» (الملف موجود في ملفاتي) — واحفظ الناتج في ملفاتي وورّيني ملخصه.`;
}
