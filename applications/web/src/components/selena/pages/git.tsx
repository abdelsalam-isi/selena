// ═══════════════════════════════════════════════════════════════════
// صفحة Git والمراجعة (🌿) — شجرة المشاريع لكل البروفايلات من dashboard
// GET /api/profiles/projects/tree.
// V36-6b: الشكل الحقيقي (profiles.py:600-634 + project_tree.py:332-347):
//   {projects:[{id,label,path,isAuto,isNoProject,sessionCount,lastActive,
//    totalTokens,totalCostUsd,repos:[{id,label,path,sessionCount,
//    groups:[{id,label,path,isMain,isKanban,sessions:[]}]}],
//    previewSessions:[{id,title,preview,started_at,last_active,
//    message_count,model,git_branch,…}]}], errors:[…]}
// — label→اسم المشروع، lastActive (epoch ثواني)→آخر نشاط، repos→مسارات
// الجلسات (مستودع + عدد جلساته + فروعه من groups)، sessionCount→إجمالي
// الجلسات، previewSessions→آخر الجلسات الحقيقية.
// الكوميتات: مفيش مصدر ليها في المسار ده أصلًا → القسم اتشال بصدق
// واتستبدل بآخر الجلسات (previewSessions) الحقيقية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import { GitBranch, FolderTree, MessagesSquare, Cpu, TriangleAlert } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  PreviewNote,
  EmptyState,
  PageSkeleton,
  ErrorBanner,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأنواع (الشكل الحقيقي) ─────────────────────────────────────
interface TreeGroup {
  id?: string;
  label?: string;
  path?: string | null;
  isMain?: boolean;
  isKanban?: boolean;
  sessions?: unknown[];
}
interface TreeRepo {
  id?: string;
  label?: string;
  path?: string | null;
  sessionCount?: number;
  groups?: TreeGroup[];
}
interface PreviewSession {
  id?: string;
  title?: string | null;
  preview?: string | null;
  started_at?: number | null;
  last_active?: number | null;
  message_count?: number | null;
  model?: string | null;
  git_branch?: string | null;
  is_active?: boolean;
}
interface TreeProject {
  id?: string;
  label?: string;
  path?: string | null;
  isAuto?: boolean;
  isNoProject?: boolean;
  sessionCount?: number;
  lastActive?: number | null;
  totalTokens?: number | null;
  totalCostUsd?: number | null;
  repos?: TreeRepo[];
  previewSessions?: PreviewSession[];
}
interface GitTreePayload {
  projects?: TreeProject[];
  errors?: { profile?: string; error?: string }[];
}

// ─── أدوات مساعدة ─────────────────────────────────────────────────
function relTimeEpoch(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "—";
  const t = sec * 1000;
  const diffSec = Math.round((t - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

// ─── مسار جلسات مستودع واحد (شيب المستودع + بار + عدد الجلسات) ───
function RepoLane({ repo, maxSessions }: { repo: TreeRepo; maxSessions: number }) {
  const sessions = Number.isFinite(repo.sessionCount) ? (repo.sessionCount as number) : 0;
  const pct = maxSessions > 0 ? Math.max(6, Math.round((sessions / maxSessions) * 100)) : 0;
  const branches = (repo.groups ?? []).filter((g) => Boolean(g) && typeof g === "object");
  return (
    <div className="rounded-xl border border-sl-line/60 bg-sl-surface2 p-2.5">
      <div className="flex items-center gap-2">
        <span dir="ltr" className="flex min-w-0 shrink-0 items-center gap-1 rounded-full border border-sl-line bg-white/5 px-2 py-0.5 font-mono text-[10px] font-bold text-sl-dim">
          <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="max-w-[180px] truncate">{repo.label || repo.id || "repo"}</span>
        </span>
        <div
          className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10"
          role="img"
          aria-label={`${sessions} جلسة على المستودع ${repo.label ?? ""}`}
        >
          <div className="h-full rounded-full sl-grad-bg" style={{ width: `${pct}%` }} />
        </div>
        <span className="shrink-0 text-end text-[11px] font-bold tabular-nums text-sl-dim">
          {sessions.toLocaleString("ar-EG")} جلسة
        </span>
      </div>
      {branches.length ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {branches.map((b, i) => (
            <span
              key={`${b.id ?? b.label}-${i}`}
              dir="ltr"
              className={cn(
                "max-w-[160px] truncate rounded-full px-1.5 py-0.5 font-mono text-[9px] font-bold",
                b.isMain ? "bg-emerald-400/10 text-emerald-300" : "bg-white/5 text-sl-dim"
              )}
              title={b.isMain ? "الفرع الرئيسي" : undefined}
            >
              {b.label ?? b.id}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function GitPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<GitTreePayload>(
    "dashboard",
    "/api/profiles/projects/tree",
    "GET",
  );

  // ── تحصين ضد شكل الباك-إند: المشاريع/المستودعات/الجلسات لازم
  // مصفوفات كائنات — أي شكل تاني بيتطبّع بأمان.
  const projects = useMemo(() => {
    if (!Array.isArray(data?.projects)) return [] as TreeProject[];
    return (data.projects as unknown[]).filter((p): p is TreeProject => Boolean(p) && typeof p === "object");
  }, [data]);

  const readErrors = useMemo(
    () => (Array.isArray(data?.errors) ? data.errors : []).filter((e) => Boolean(e) && typeof e === "object"),
    [data]
  );

  const stats = useMemo(() => {
    const repos = projects.reduce((a, p) => a + (Array.isArray(p.repos) ? p.repos.length : 0), 0);
    const sessions = projects.reduce((a, p) => a + (Number.isFinite(p.sessionCount) ? (p.sessionCount as number) : 0), 0);
    const newest = projects
      .map((p) => p.lastActive ?? 0)
      .filter((t) => Number.isFinite(t) && (t as number) > 0)
      .sort((a, b) => (b as number) - (a as number))[0];
    return { repos, sessions, newest };
  }, [projects]);

  return (
    <PageFrame
      title="Git والمراجعة"
      icon="🌿"
      subtitle="شجرة مشاريع المنصة — المستودعات والفروع والجلسات المرتبطة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error && !data ? (
        <ErrorBanner error={error} onRetry={refresh} />
      ) : loading && !data ? (
        <PageSkeleton rows={6} />
      ) : projects.length === 0 ? (
        <EmptyState text="مفيش مشاريع في شجرة البروفايلات — افتح مشروع من جلسة شغالة وه يظهر هنا." icon="🌿" />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="المشاريع" value={projects.length} hint="في شجرة كل البروفايلات" />
            <StatCard label="المستودعات" value={stats.repos} />
            <StatCard label="الجلسات المرتبطة" value={stats.sessions.toLocaleString("ar-EG")} hint="sessionCount" />
            <StatCard label="آخر نشاط" value={relTimeEpoch(stats.newest)} hint="على كل المشاريع" />
          </div>

          {/* أخطاء قراءة البروفايلات (errors الحقيقية من الرد) */}
          {readErrors.length ? (
            <p className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3 text-[11px] leading-5 text-amber-200">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {readErrors.length} بروفايل فشلت قراءة شجرته
              {readErrors[0]?.profile ? (
                <span dir="ltr" className="font-mono">({readErrors[0].profile}…)</span>
              ) : null}
              — الباقي معروض زي ما رجع.
            </p>
          ) : null}

          {/* كروت المشاريع */}
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {projects.map((p, i) => {
              const repos = (Array.isArray(p.repos) ? p.repos : []).filter((r) => Boolean(r) && typeof r === "object");
              const maxSessions = Math.max(1, ...repos.map((r) => (Number.isFinite(r.sessionCount) ? (r.sessionCount as number) : 0)));
              const previews = (Array.isArray(p.previewSessions) ? p.previewSessions : []).filter(
                (s): s is PreviewSession => Boolean(s) && typeof s === "object"
              );
              const sessions = Number.isFinite(p.sessionCount) ? (p.sessionCount as number) : 0;
              return (
                <section
                  key={`${p.id ?? "p"}-${i}`}
                  aria-label={`مشروع ${p.label ?? ""}`}
                  className="rounded-2xl border border-sl-line bg-sl-surface p-4"
                >
                  {/* رأس المشروع */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sl-line bg-sl-surface2">
                        <FolderTree className="h-5 w-5 text-violet-300" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-extrabold text-sl-ink" dir="auto">{p.label || p.id || "مشروع"}</h2>
                        {p.path ? (
                          <p className="truncate font-mono text-[10px] text-sl-dim" dir="ltr">{p.path}</p>
                        ) : (
                          <p className="text-[10px] text-sl-dim">بدون مجلد مشروع</p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">
                        {sessions.toLocaleString("ar-EG")} جلسة
                      </span>
                      <span className="text-[10px] font-semibold text-sl-dim">
                        آخر نشاط {relTimeEpoch(p.lastActive)}
                      </span>
                    </div>
                  </div>

                  {/* شارات التصنيف الحقيقية */}
                  {(p.isNoProject || p.isAuto) ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {p.isNoProject ? (
                        <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold text-sl-dim">الرئيسية (بدون مشروع)</span>
                      ) : null}
                      {p.isAuto ? (
                        <span className="rounded-full bg-violet-400/10 px-2 py-0.5 text-[10px] font-bold text-violet-300">مشروع تلقائي</span>
                      ) : null}
                    </div>
                  ) : null}

                  {/* مسارات الجلسات: مستودعات + فروع + عدد الجلسات */}
                  <div className="mt-3 space-y-2">
                    <p className="text-[11px] font-extrabold text-sl-dim">
                      مسارات الجلسات <span className="font-normal">(المستودع ← الفروع ← الجلسات)</span>
                    </p>
                    {repos.length ? (
                      repos.map((r, j) => <RepoLane key={`${r.id ?? "r"}-${j}`} repo={r} maxSessions={maxSessions} />)
                    ) : (
                      <p className="text-[11px] text-sl-dim">مفيش مستودعات مرصودة للمشروع ده.</p>
                    )}
                  </div>

                  {/* آخر الجلسات (previewSessions — البديل الصادق للكوميتات) */}
                  <div className="mt-3">
                    <p className="mb-1 flex items-center gap-1.5 text-[11px] font-extrabold text-sl-dim">
                      <MessagesSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      آخر الجلسات
                    </p>
                    {previews.length ? (
                      <div dir="ltr" className="slim-scroll overflow-x-auto rounded-xl bg-black/40 p-2.5" role="list" aria-label={`جلسات ${p.label ?? ""}`}>
                        {previews.map((s, j) => (
                          <div
                            key={`${s.id ?? "s"}-${j}`}
                            role="listitem"
                            className="flex items-baseline gap-2 border-b border-sl-line/40 py-1.5 text-[11px] leading-5 last:border-0"
                          >
                            <span className="shrink-0 font-mono font-bold text-violet-300">{(s.git_branch ?? "—").split("/").pop()}</span>
                            <span className="min-w-0 flex-1 truncate text-sl-ink" title={s.title ?? undefined} dir="auto">
                              {s.title ?? s.id ?? "جلسة"}
                            </span>
                            {s.model ? (
                              <span className="hidden shrink-0 font-mono text-sl-dim sm:inline">
                                <Cpu className="mr-1 inline h-3 w-3" aria-hidden="true" />
                                {s.model}
                              </span>
                            ) : null}
                            <span className="shrink-0 tabular-nums text-sl-dim">{s.message_count ?? 0} msg</span>
                            <span className="shrink-0 text-sl-dim/80" dir="rtl">{relTimeEpoch(s.last_active)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="rounded-xl bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-sl-dim" dir="ltr">no sessions yet</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">المراجعة في سيلينا:</strong> الشجرة دي من هرمس مباشرة
            (<span dir="ltr" className="font-mono">GET /api/profiles/projects/tree</span>) — كل مشروع
            بمستودعاته وفروعه المرصودة وعدد جلساته، وآخر الجلسات اللي اشتغلت فيه. مفيش كوميتات في
            المسار ده أصلًا — عرضها هنا كان هيكون تلفيق.
          </p>
        </>
      )}
    </PageFrame>
  );
}
