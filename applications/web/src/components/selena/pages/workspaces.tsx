// ═══════════════════════════════════════════════════════════════════
// مساحات العمل (🗂️) — كل الداتا حقيقية من هيرمس GET /api/chat/workspaces
// (مشاريع + مجلدات + مستودعات). مفيش أي بيانات وهمية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";

interface Workspace {
  id?: string;
  slug?: string;
  name?: string;
  primary_path?: string | null;
  archived?: boolean;
  folders?: { path?: string; label?: string | null; is_primary?: boolean }[];
}
interface Payload {
  projects?: Workspace[];
  repos?: { name?: string; path?: string }[];
}

export function WorkspacesPage() {
  const { data, loading, error, refresh } = usePlatformData<Payload>("dashboard", "/api/chat/workspaces");
  const projects = useMemo(() => data?.projects ?? [], [data]);
  const repos = useMemo(() => data?.repos ?? [], [data]);

  return (
    <PageFrame
      icon="🗂️"
      title="مساحات العمل"
      subtitle="المشاريع والمجلدات والمستودعات المرتبطة بالمحادثة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}
      {loading && !data ? <PageSkeleton rows={5} /> : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard label="المشاريع" value={String(projects.length)} tone="default" />
            <StatCard label="المستودعات" value={String(repos.length)} tone="default" />
            <StatCard label="النشطة" value={String(projects.filter((p) => !p.archived).length)} tone="good" />
          </div>

          <SectionCard title="المشاريع" desc="من هيرمس">
            {projects.length === 0 ? (
              <EmptyState text="مفيش مساحات عمل لسه." icon="🗂️" />
            ) : (
              projects.map((p, i) => (
                <div key={String(p.id ?? i)} className="border-b border-sl-line/60 py-3 last:border-0">
                  <DataRow label={<span className="font-bold">{p.name ?? p.slug ?? `مشروع ${i + 1}`}</span>} value={p.archived ? "مؤرشف" : "نشط"} />
                  {p.primary_path ? (
                    <p dir="ltr" className="mt-1 truncate rounded-lg bg-black/30 px-2 py-1 font-mono text-[10px] text-sl-dim">{p.primary_path}</p>
                  ) : null}
                  {(p.folders ?? []).length > 0 ? (
                    <p className="mt-1 text-[11px] text-sl-dim">{p.folders!.length} مجلد مرتبط</p>
                  ) : null}
                </div>
              ))
            )}
          </SectionCard>

          {repos.length > 0 ? (
            <SectionCard title="المستودعات" desc="Git repos">
              {repos.map((r, i) => (
                <DataRow key={String(r.path ?? i)} label={<span dir="ltr">{r.name ?? r.path}</span>} value={<span dir="ltr" className="font-mono text-[10px] text-sl-dim">{r.path ?? ""}</span>} />
              ))}
            </SectionCard>
          ) : null}
        </>
      ) : null}
    </PageFrame>
  );
}

export default WorkspacesPage;
