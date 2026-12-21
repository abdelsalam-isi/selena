// ═══════════════════════════════════════════════════════════════════
// GitHub (🐙) — تكامل المستودع الخاص عبر مندوب selena-billing:
// GET /gh/contents?path=… (خدمة billing مباشرة على :8087 — نفس كوكيز
// جلسة الأدمن، GH_TOKEN بيفضل جنب السيرفر).
// V36-6b (إصلاح مزدوج):
//  (1) المسار القديم كان «dashboard» + /api/billing/gh/contents — ده
//      بادئة nginx للمتصفح بس، الداشبورد :8000 مفيهوش /api/billing/*
//      → 404 دايمًا. الصح: service=billing + /gh/contents (index.js:759).
//  (2) شكل الرد الحقيقي: {ok,status,rateRemaining,message,data:[…]} —
//      بنفك الغلاف وناخد data (فهرس GitHub الحي).
// V36: مفيش شجرة معاينة وهمية — المندوب مش متاح هنا = حالة
// «غير متصل» صادقة؛ التصفح بيشتغل على الإنتاج بالفهرس الحي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Github, Folder, FolderUp, FileText, RotateCw, ExternalLink, GitBranch, HardDriveDownload } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface GhEntry {
  name: string;
  path: string;
  type: "dir" | "file";
  size: number | null;
}

/** غلاف رد المندوب الحقيقي (billing index.js:774-779) */
interface GhEnvelope {
  ok?: boolean;
  status?: number;
  rateRemaining?: string | number | null;
  message?: string | null;
  data?: unknown;
}

const REPO_FULL = "ygfiouyg/selena-platform";
const REPO_URL = "https://github.com/ygfiouyg/selena-platform";

// ─── ترويض الرد الحقيقي: فك غلاف المندوب ثم فهرس GitHub ───────────
function envelopeOf(payload: unknown): GhEnvelope | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  return payload as GhEnvelope;
}

function entriesFrom(payload: unknown): GhEntry[] | null {
  // المندوب بيرجّع {ok,status,rateRemaining,message,data} — الفهرس
  // الحقيقي جوه data. لو الجواب نفسه مصفوفة (شكل قديم) بنقبلها.
  let arr: unknown = payload;
  const env = envelopeOf(payload);
  if (env) {
    if (!Array.isArray(env.data)) return null;
    arr = env.data;
  }
  if (!Array.isArray(arr)) return null;
  const out: GhEntry[] = [];
  for (const it of arr) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name : "";
    const type = typeof o.type === "string" ? o.type : "";
    if (!name || (type !== "dir" && type !== "file")) continue;
    out.push({
      name,
      path: typeof o.path === "string" ? o.path : name,
      type,
      size: typeof o.size === "number" && Number.isFinite(o.size) ? o.size : null,
    });
  }
  if (!out.length) return null;
  return out.sort((a, b) =>
    a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1
  );
}

// ─── أدوات عرض ────────────────────────────────────────────────────
function fmtBytes(b: number | null): string {
  if (b === null) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

function entryIcon(e: GhEntry) {
  return e.type === "dir" ? (
    <Folder className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
  ) : (
    <FileText className="h-4 w-4 shrink-0 text-sl-dim" aria-hidden="true" />
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function GithubPage() {
  const [cwd, setCwd] = useState("");

  // V36-6b: الخدمة billing + المسار الجذري /gh/contents (routes at ROOT
  // level على :8087 — بادئة /api/billing دي بادئة nginx للمتصفح بس).
  const ghPath = useMemo(
    () => `/gh/contents${cwd ? `?path=${encodeURIComponent(cwd)}` : ""}`,
    [cwd]
  );

  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "billing", ghPath, "GET"
  );

  const liveEntries = useMemo(() => entriesFrom(data), [data]);
  // V36 — الفهرس الحي بس؛ مفيش شجرة معاينة وهمية (الديمو اتشال بصدق)
  const entries = liveEntries ?? [];
  const env = useMemo(() => envelopeOf(data), [data]);
  // رسالة upstream الحقيقية (لو GitHub رجّع خطأ في المسار مثلًا)
  const upstreamMessage = env && typeof env.message === "string" && env.message ? env.message : null;
  const rateRemaining = env && env.rateRemaining != null && `${env.rateRemaining}` !== "" ? `${env.rateRemaining}` : null;

  const dirs = entries.filter((e) => e.type === "dir").length;
  const files = entries.filter((e) => e.type === "file").length;
  const sizeTotal = entries.reduce((s, e) => s + (e.size ?? 0), 0);

  const segments = cwd ? cwd.split("/") : [];

  return (
    <PageFrame
      title="GitHub"
      icon="🐙"
      subtitle={`مستودع المنصة — ${REPO_FULL}`}
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* كرت اتصال المستودع */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line bg-sl-surface2">
            <Github className="h-5 w-5 text-sl-ink" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="sl-grad-text font-mono text-sm font-extrabold underline decoration-transparent transition-colors hover:decoration-current"
              >
                {REPO_FULL}
              </a>
              <span className="rounded-full border border-amber-300/40 bg-amber-300/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                خاص
              </span>
              {/* شارة صادقة: متصل فقط لما الفهرس الحي رجع فعلًا من المندوب */}
              {entries.length > 0 && !error ? (
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  متصل
                </span>
              ) : (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">
                  غير متصل — المندوب مش متاح هنا
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-sl-dim">
              تكامل المنصة مع المستودع الخاص — التصفح عبر مندوب selena-billing (للقراءة فقط)
            </p>
          </div>
          {/* FIX-B2 — مزامنة حقيقية مش موجودة على السيرفر: معطّل بصدق */}
          <div className="flex flex-col items-center gap-1">
            <Button
              disabled
              aria-disabled="true"
              title="المزامنة غير مهيأة على السيرفر — مفيش مسار مزامنة حقيقي للمستودع"
              className="sl-grad-bg h-11 cursor-not-allowed gap-2 text-white opacity-50"
              aria-label="مزامنة المستودع — غير متاح"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              مزامنة (غير متاحة)
            </Button>
            <span className="max-w-[220px] text-center text-[10px] leading-4 text-sl-dim">
              المزامنة غير مهيأة على السيرفر — التصفح للقراءة بس من المندوب
            </span>
          </div>
        </div>

        <div className="mt-3 grid gap-0 sm:grid-cols-2">
          <DataRow
            label="الفرع"
            value={
              <span dir="ltr" className="inline-flex items-center gap-1.5 font-mono text-xs">
                <GitBranch className="h-3.5 w-3.5 text-sl-dim" aria-hidden="true" />
                main
              </span>
            }
          />
          <DataRow
            label="نقطة النهاية"
            value={<span dir="ltr" className="font-mono text-[11px]">GET /gh/contents (billing)</span>}
          />
          <DataRow label="المصادقة" value="كوكيز جلسة الأدمن (توكن GitHub جنب السيرفر)" />
          <DataRow
            label="رصيد GitHub API"
            value={
              rateRemaining != null ? (
                <span dir="ltr" className="font-mono text-xs tabular-nums text-emerald-300">{rateRemaining} نداء متبقي</span>
              ) : (
                <span className="text-xs text-sl-dim">غير متاح في الرد</span>
              )
            }
          />
          <DataRow
            label="العرض على GitHub"
            value={
              <a
                href={cwd ? `${REPO_URL}/tree/main/${cwd}` : REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-bold text-violet-300 hover:underline"
              >
                افتح المجلد الحالي
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            }
          />
        </div>
      </div>

      {/* إحصائيات المجلد الحالي */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="العناصر" value={entries.length.toLocaleString("ar-EG")} hint={cwd || "الجذر"} />
        <StatCard label="المجلدات" value={dirs.toLocaleString("ar-EG")} />
        <StatCard label="الملفات" value={files.toLocaleString("ar-EG")} />
        <StatCard label="حجم المجلد" value={sizeTotal ? fmtBytes(sizeTotal) : "—"} hint="ملفات فقط" />
      </div>

      {/* متصفح المحتويات */}
      <SectionCard title="محتويات المستودع">
        {/* مسار التنقل */}
        <nav
          dir="ltr"
          aria-label="مسار المجلد الحالي"
          className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2 font-mono text-xs"
        >
          <button
            type="button"
            onClick={() => setCwd("")}
            className={cn("rounded-md px-1.5 py-0.5 font-bold transition-colors", cwd ? "text-violet-300 hover:bg-white/10" : "text-sl-ink")}
          >
            selena-platform
          </button>
          {segments.map((seg, i) => (
            <span key={seg + i} className="flex items-center gap-1">
              <span className="text-sl-dim">/</span>
              <button
                type="button"
                onClick={() => setCwd(segments.slice(0, i + 1).join("/"))}
                className={cn("rounded-md px-1.5 py-0.5 font-bold transition-colors", i === segments.length - 1 ? "text-sl-ink" : "text-violet-300 hover:bg-white/10")}
              >
                {seg}
              </button>
            </span>
          ))}
        </nav>

        {/* رسالة upstream الحقيقية لو المندوب رجّع خطأ (زي مسار غلط) */}
        {upstreamMessage && !liveEntries && !preview ? (
          <p className="mb-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-200" dir="auto">
            رد GitHub: {upstreamMessage}
          </p>
        ) : null}

        {loading ? (
          <PageSkeleton rows={6} />
        ) : entries.length === 0 ? (
          <EmptyState
            text={liveEntries === null && !preview && !upstreamMessage
              ? "المندوب رجّع رد من غير فهرس — جرّب الرجوع للجذر أو التحديث."
              : "المجلد ده فاضي — جرّب الرجوع للجذر أو التحديث."}
            icon="🐙"
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-sl-line">
            {cwd ? (
              <button
                type="button"
                onClick={() => setCwd(cwd.split("/").slice(0, -1).join("/"))}
                aria-label="الرجوع للمجلد الأعلى"
                className="flex h-11 w-full items-center gap-2.5 border-b border-sl-line/60 bg-white/[0.03] px-4 text-start transition-colors hover:bg-white/[0.06]"
              >
                <FolderUp className="h-4 w-4 shrink-0 text-sl-dim" aria-hidden="true" />
                <span className="font-mono text-xs font-bold text-sl-dim">..</span>
                <span className="ms-auto text-[10px] text-sl-dim">المجلد الأعلى</span>
              </button>
            ) : null}

            {entries.map((e) =>
              e.type === "dir" ? (
                <button
                  key={e.path}
                  type="button"
                  onClick={() => setCwd(e.path)}
                  aria-label={`فتح مجلد ${e.name}`}
                  className="flex h-11 w-full items-center gap-2.5 border-b border-sl-line/60 px-4 text-start transition-colors last:border-0 hover:bg-white/[0.05]"
                >
                  {entryIcon(e)}
                  <span dir="ltr" className="truncate font-mono text-xs font-bold text-sl-ink">{e.name}</span>
                  <span className="ms-auto shrink-0 text-[10px] text-sl-dim">مجلد</span>
                </button>
              ) : (
                <div
                  key={e.path}
                  title="عرض محتوى الملف متاح على الإنتاج من المندوب"
                  className="flex h-11 items-center gap-2.5 border-b border-sl-line/60 px-4 last:border-0"
                >
                  {entryIcon(e)}
                  <span dir="ltr" className="truncate font-mono text-xs font-semibold text-sl-ink">{e.name}</span>
                  <span dir="ltr" className="ms-auto shrink-0 text-[10px] tabular-nums text-sl-dim">{fmtBytes(e.size)}</span>
                </div>
              )
            )}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <HardDriveDownload className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        التصفح من <span dir="ltr" className="font-mono text-sl-ink">GET /gh/contents?path=…</span> على خدمة
        الفوترة (مندوب) — بيفتح المستودع الخاص بنفس جلسة الأدمن (بدون تسريب أي توكن للكلاينت) وبيرجّع
        فهرس GitHub الحي: المجلدات بتتفتح بنقرة والملفات بيظهر حجمها، ورصيد نداءات GitHub API بيظهر
        فوق. زرار «مزامنة» معطّل بصدق — مفيش مسار مزامنة حقيقي للمستودع على السيرفر، ولو المندوب مش
        متاح هنا بتشوف حالة «غير متصل» بدون أي شجرة وهمية.
      </p>
    </PageFrame>
  );
}
