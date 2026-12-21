// ═══════════════════════════════════════════════════════════════════
// الأدوات 🔧 — كتالوج أدوات المنصة من الداشبورد (GET /api/tools/
// toolsets): أقسام بالفئات وكل قسم صفوف أدوات (الاسم/الوصف/
// التكلفة/شارة الصلاحية آمنة-أدمن).
//
// V28: قسم جديد فوق — «أدوات سيلينا الفعلية القابلة للاستدعاء»:
// الـ١٩ أداة الحقيقية من manifest الساندبوكس بأعداد صادقة من
// السيرفر (مش الكتالوج التخطيطي — اللي بيستناه تحت زي ما هو).
// V35 §34: كتالوج الـDEMO للمعاينة (preview:true) بس بشارة — فشل/
// فراغ الإنتاج = ملاحظة «مفيش مجموعات» صادقة (القسم الفعلي فوق
// من الـmanifest الحقيقي زي ما هو).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, type ReactNode } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard,
  PreviewNote, PageSkeleton, ErrorBanner, EmptyState, usePlatformData,
} from "./page-kit";
import { useAgentTools, AgentToolsSection } from "./agent-tools";
import { cn } from "@/lib/utils";

// ─── شكل الكتالوج الموحّد ─────────────────────────────────────────
type Permission = "safe" | "admin";

interface ToolRow {
  name: string;
  desc: string;
  cost: string;
  permission: Permission;
}
interface ToolCategory {
  key: string;
  label: string;
  icon: string;
  tools: ToolRow[];
}

type ToolsPayload = Array<Record<string, unknown>>;

// ─── ميتاداتا الأدوات المعروفة (للإنتاج) ─────────────────────────
// V36-6b (أمانة): الوصف والتكلفة والصلاحية هنا ميتاداتا تقديرية من
// سيلينا — مش من الباك-إند (رد /api/tools/toolsets بيرجع أسماء الأدوات
// بس). الأعداد والفئات حقيقية؛ أي رقم/حكم جنب اسم الأداة بيتعرض
// بشارة «تقديري» صريحة تحت.
const KNOWN_TOOLS: Record<string, { desc: string; cost: string; permission: Permission }> = {
  web_search: { desc: "بحث ويب حي بنتائج حقيقية", cost: "0.001$/نداء", permission: "safe" },
  web_read: { desc: "قراءة صفحة واستخلاص محتواها", cost: "مجاني", permission: "safe" },
  web_extract: { desc: "استخلاص بيانات منظمة من صفحة", cost: "0.001$", permission: "safe" },
  navigate: { desc: "فتح رابط في متصفح التحكم", cost: "0.003$", permission: "admin" },
  click: { desc: "النقر على عنصر في الصفحة", cost: "0.003$", permission: "admin" },
  type: { desc: "الكتابة في حقول الإدخال", cost: "0.003$", permission: "admin" },
  scroll: { desc: "تمرير الصفحة لأعلى/أسفل", cost: "0.003$", permission: "admin" },
  screenshot: { desc: "لقطة شاشة للصفحة الحالية", cost: "0.002$", permission: "admin" },
  terminal: { desc: "تنفيذ أمر طرفية بالكامل", cost: "مجاني", permission: "admin" },
  process: { desc: "عرض وإدارة العمليات الجارية", cost: "مجاني", permission: "admin" },
  read: { desc: "قراءة ملف من أي مسار", cost: "مجاني", permission: "safe" },
  write: { desc: "كتابة أو تحديث ملف", cost: "مجاني", permission: "admin" },
  patch: { desc: "تعديل جزئي دقيق على ملف", cost: "مجاني", permission: "admin" },
  search: { desc: "بحث في الملفات والمجلدات", cost: "مجاني", permission: "safe" },
  execute_code: { desc: "تشغيل كود معزول ببيئة آمنة", cost: "0.001$", permission: "safe" },
  vision_analyze: { desc: "تحليل صورة واستخلاص ما فيها", cost: "0.004$", permission: "safe" },
  video_analyze: { desc: "تحليل فيديو ومشاهده الزمنية", cost: "0.02$", permission: "safe" },
  image_generate: { desc: "توليد صورة من وصف نصي", cost: "0.01$", permission: "safe" },
  video_generate: { desc: "توليد فيديو من نص أو صورة", cost: "0.05$", permission: "safe" },
  text_to_speech: { desc: "تحويل نص لكلام بصوت طبيعي", cost: "0.005$", permission: "safe" },
  x_search: { desc: "بحث في منشورات X (تويتر)", cost: "0.002$", permission: "safe" },
  todo_list: { desc: "قائمة مهام تخطيط الوكيل", cost: "مجاني", permission: "safe" },
  delegate_task: { desc: "تفويض مهمة لوكيل فرعي", cost: "حسب المهمة", permission: "admin" },
  clarify: { desc: "سؤال توضيحي للمستخدم عند الغموض", cost: "مجاني", permission: "safe" },
};

const CATEGORY_META: Record<string, { label: string; icon: string; permission: Permission }> = {
  web: { label: "الويب والبحث", icon: "🔍", permission: "safe" },
  browser: { label: "أتمتة المتصفح", icon: "🌐", permission: "admin" },
  terminal: { label: "الطرفية والتنفيذ", icon: "💻", permission: "admin" },
  file: { label: "عمليات الملفات", icon: "📁", permission: "safe" },
  code_execution: { label: "تنفيذ الكود", icon: "⚡", permission: "safe" },
  vision: { label: "تحليل الصور", icon: "👁", permission: "safe" },
  video: { label: "تحليل الفيديو", icon: "🎬", permission: "safe" },
  image_gen: { label: "توليد الصور", icon: "🎨", permission: "safe" },
  video_gen: { label: "توليد الفيديو", icon: "🎞", permission: "safe" },
  tts: { label: "التحويل الصوتي", icon: "🔊", permission: "safe" },
  stt: { label: "التعرف على الكلام", icon: "🎙", permission: "safe" },
  skills: { label: "المهارات", icon: "📚", permission: "safe" },
  todo: { label: "تخطيط المهام", icon: "📋", permission: "safe" },
  kanban: { label: "كانبان", icon: "📌", permission: "safe" },
  memory: { label: "الذاكرة", icon: "💾", permission: "safe" },
  context_engine: { label: "محرك السياق", icon: "🧩", permission: "safe" },
  session_search: { label: "بحث الجلسات", icon: "🔎", permission: "safe" },
  connections: { label: "الوصلات", icon: "🔌", permission: "admin" },
  clarify: { label: "التوضيح", icon: "❓", permission: "safe" },
  delegation: { label: "تفويض المهام", icon: "👥", permission: "admin" },
  cronjob: { label: "المهام المجدولة", icon: "⏰", permission: "admin" },
  homeassistant: { label: "البيت الذكي", icon: "🏠", permission: "admin" },
  spotify: { label: "سبوتيفاي", icon: "🎵", permission: "admin" },
  discord: { label: "ديسكورد", icon: "💬", permission: "admin" },
  discord_admin: { label: "إدارة ديسكورد", icon: "🛡", permission: "admin" },
  yuanbao: { label: "يوان باو", icon: "🤖", permission: "admin" },
  computer_use: { label: "التحكم بالحاسوب", icon: "🖱", permission: "admin" },
};

/** تطبيع الـpayload: مجموعات أدوات الداشبورد أو فئات جاهزة */
function toCategories(payload: ToolsPayload | Record<string, unknown> | null): ToolCategory[] {
  let list: Array<Record<string, unknown>> = [];
  if (Array.isArray(payload)) list = payload;
  else if (payload && Array.isArray(payload.categories)) list = payload.categories as Array<Record<string, unknown>>;

  const out: ToolCategory[] = [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const key = typeof e.name === "string" ? e.name : "";
    if (!key || !Array.isArray(e.tools)) continue;
    const meta = CATEGORY_META[key] ?? { label: typeof e.label === "string" ? e.label : key, icon: "🔧", permission: "safe" as Permission };

    const tools: ToolRow[] = [];
    for (const t of e.tools) {
      if (typeof t === "string") {
        // شكل الداشبورد الحقيقي — اسم الأداة بس
        const known = KNOWN_TOOLS[t];
        tools.push({
          name: t,
          desc: known?.desc ?? (typeof e.description === "string" && e.description ? e.description : `أداة من مجموعة ${meta.label}`),
          cost: known?.cost ?? "—",
          permission: known?.permission ?? meta.permission,
        });
      } else if (t && typeof t === "object") {
        // شكل الكائنات الجاهزة (لو الباك-إند رجّع أدوات ككائنات موصوفة)
        const o = t as Record<string, unknown>;
        if (typeof o.name !== "string") continue;
        tools.push({
          name: o.name,
          desc: typeof o.desc === "string" ? o.desc : `أداة من مجموعة ${meta.label}`,
          cost: typeof o.cost === "string" ? o.cost : "—",
          permission: o.permission === "admin" ? "admin" : "safe",
        });
      }
    }
    out.push({
      key,
      label: typeof e.label === "string" && e.label ? e.label : meta.label,
      icon: typeof e.icon === "string" && e.icon ? e.icon : meta.icon,
      tools,
    });
  }
  return out;
}

// ─── شارة الصلاحية (تقديرية — ميتاداتا سيلينا مش من الباك-إند) ──
function PermissionBadge({ permission }: { permission: Permission }) {
  return permission === "safe" ? (
    <span className="shrink-0 rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300" title="تقديرية من ميتاداتا سيلينا — بتشتغل تلقائيًا بدون موافقة">
      آمنة · تقديري
    </span>
  ) : (
    <span className="shrink-0 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300" title="تقديرية من ميتاداتا سيلينا — بتحتاج موافقة أدمن قبل التشغيل">
      أدمن · تقديري
    </span>
  );
}

function ToolRowCard({ t }: { t: ToolRow }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full sl-grad-bg" />
        <div className="min-w-0">
          <p dir="ltr" className="truncate text-start font-mono text-xs font-bold text-sl-ink">{t.name}</p>
          <p className="truncate text-[11px] leading-4 text-sl-dim">{t.desc}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {/* V36-6b: التكلفة تقديرية من ميتاداتا سيلينا — الباك-إند بيرجع
            أسماء الأدوات بس، فالرقم بيتعرض بعلامة «تقديري» صريحة */}
        <span
          className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", t.cost === "مجاني" ? "bg-white/10 text-sl-dim" : "bg-white/10 text-sl-ink")}
          dir="auto"
          title="تكلفة تقديرية من ميتاداتا سيلينا — مش رقم من الباك-إند"
        >
          {t.cost === "—" ? "—" : `${t.cost} · تقديري`}
        </span>
        <PermissionBadge permission={t.permission} />
      </div>
    </div>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ToolsPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<ToolsPayload>(
    "dashboard", "/api/tools/toolsets", "GET"
  );
  // الأدوات الفعلية القابلة للاستدعاء — من manifest الساندبوكس (V28)
  const agentTools = useAgentTools();

  // V36: داتا حقيقية بس — null = كتالوج فاضي صادق (مفيش ?? DEMO_TOOLS)
  const categories = useMemo(() => toCategories(data), [data]);
  const allTools = categories.flatMap((c) => c.tools);
  const adminCount = allTools.filter((t) => t.permission === "admin").length;

  const content: ReactNode = (
    <>
      {/* ═══ أدوات سيلينا الفعلية القابلة للاستدعاء (V28) ═══ */}
      <AgentToolsSection
        title="أدوات سيلينا الفعلية القابلة للاستدعاء"
        desc="اللي وكيل سيلينا بيستدعيه فعليًا وقت الشغل — أعداد وأسماء حقيقية من manifest السيرفر (مستقلة عن الكتالوج التخطيطي تحت)"
        state={agentTools}
      />

      {/* كتالوق المنصة التخطيطي (الداشبورد) */}
      <div className="mt-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            label="أدوات فعلية"
            value={agentTools.loading ? "…" : agentTools.error ? "—" : agentTools.total.toLocaleString("ar-EG")}
            tone="good"
            hint="قابلة للاستدعاء الآن"
          />
          <StatCard label="فئات الكتالوج" value={categories.length} hint="مجموعات أدوات الداشبورد" />
          <StatCard label="أدوات الكتالوج" value={allTools.length} hint="كتالوج تخطيطي" />
          <StatCard label="تحتاج أدمن" value={adminCount} tone={adminCount > 0 ? "warn" : "default"} hint="تقديري — بتصنيف سيلينا" />
        </div>
      </div>

      {categories.length === 0 ? (
        <div className="mt-4">
          <EmptyState text="مفيش مجموعات أدوات راجعة من البوابة — جرّب التحديث أو راجع الصلاحيات." icon="🔧" />
        </div>
      ) : (
        categories.map((c) => (
          <SectionCard
            key={c.key}
            title={`${c.icon} ${c.label}`}
            actions={
              <span dir="ltr" className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-sl-dim">
                {c.key} · {c.tools.length}
              </span>
            }
          >
            <div className="flex flex-col gap-2">
              {c.tools.map((t) => (
                <ToolRowCard key={`${c.key}-${t.name}`} t={t} />
              ))}
              {c.tools.length === 0 ? <p className="text-[11px] text-sl-dim">المجموعة مفعّلة بس مفيهاش أدوات مسجلة</p> : null}
            </div>
          </SectionCard>
        ))
      )}

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">أدوات فعلية vs كتالوج تخطيطي:</strong> القسم الأول فوق هو اللي
        وكيل سيلينا بيستدعيه <strong className="text-emerald-300">فعليًا</strong> الآن (من manifest السيرفر)،
        والكتالوج تحت هو مجموعات الداشبورد التخطيطية: بحث وقراءة ويب، متصفح تحكم كامل، ملفات، طرفية،
        توليد وسائط وتحليل بصري — أسماء الأدوات والأعداد والفئات <strong className="text-sl-ink">حقيقية من
        الباك-إند</strong>، لكن الوصف والتكلفة والصلاحيات جنب كل أداة <strong className="text-amber-300">ميتاداتا
        تقديرية من سيلينا</strong> (الباك-إند بيرجع الأسماء بس) — لذلك بتظهر بعلامة «تقديري» صريحة.
      </p>
    </>
  );

  return (
    <PageFrame
      title="الأدوات"
      icon="🔧"
      subtitle="كتالوج أدوات المنصة — الفئات · التكلفة · الصلاحيات"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <ErrorBanner error={`تعذر قراءة كتالوج الأدوات: ${error}`} onRetry={refresh} />
      ) : null}
      {loading ? <PageSkeleton rows={7} /> : content}
    </PageFrame>
  );
}
