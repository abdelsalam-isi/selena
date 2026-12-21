// ═══════════════════════════════════════════════════════════════════
// الموديلات المحلية (💻) — كل الداتا حقيقية من هيرمس:
//   GET /api/local-models/status   · GET /api/local-models/hardware
// مفيش أي أرقام وهمية: لو مفيش موديلات → حالة فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData, StatusBadge,
} from "./page-kit";

interface Status {
  enabled?: boolean;
  runtime_installed?: boolean;
  server_running?: boolean;
  runtime_backend?: string | null;
  active_model_id?: string | null;
  models?: { id?: string; name?: string; size_gb?: number; downloaded?: boolean }[];
  models_dir?: string;
}
interface Hardware {
  uma?: boolean;
  ram_total_bytes?: number;
  ram_available_bytes?: number;
  vram_total_bytes?: number;
  vram_label?: string;
  gpu_name?: string | null;
}

const gb = (b?: number) => (typeof b === "number" ? `${(b / 1e9).toFixed(1)} GB` : "—");

export function LocalModelsPage() {
  const status = usePlatformData<Status>("dashboard", "/api/local-models/status");
  const hw = usePlatformData<Hardware>("dashboard", "/api/local-models/hardware");

  const models = useMemo(() => status.data?.models ?? [], [status.data]);
  const loading = status.loading || hw.loading;

  return (
    <PageFrame
      icon="💻"
      title="الموديلات المحلية"
      subtitle="تشغيل موديلات على جهاز السيرفر — مباشرة من هيرمس"
      actions={<RefreshBtn onClick={() => { status.refresh(); hw.refresh(); }} loading={loading} />}
    >
      {status.error ? <ErrorBanner error={status.error} onRetry={status.refresh} /> : null}
      {loading && !status.data ? <PageSkeleton rows={5} /> : null}

      {status.data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="الحالة" value={status.data.enabled ? "مفعّل" : "مقفول"} tone={status.data.enabled ? "good" : "warn"} />
            <StatCard label="الرانتايم" value={status.data.runtime_installed ? (status.data.runtime_backend ?? "مثبّت") : "مش مثبّت"} tone={status.data.runtime_installed ? "good" : "warn"} />
            <StatCard label="السيرفر" value={status.data.server_running ? "شغال" : "واقف"} tone={status.data.server_running ? "good" : "default"} />
            <StatCard label="الموديلات" value={String(models.length)} tone="default" />
          </div>

          <SectionCard title="العُتاد" desc="قدرات الجهاز الحقيقية">
            <DataRow label="الكرت/المعالج" value={hw.data?.gpu_name ?? (hw.data?.uma ? "ذاكرة موحّدة (UMA)" : "—")} />
            <DataRow label="الرام الكلي" value={gb(hw.data?.ram_total_bytes)} />
            <DataRow label="الرام المتاح" value={gb(hw.data?.ram_available_bytes)} />
            <DataRow label="فيديو RAM" value={hw.data?.vram_label ?? gb(hw.data?.vram_total_bytes)} />
          </SectionCard>

          <SectionCard title="الموديلات المتاحة" desc="من كتالوج هيرمس المحلي">
            {models.length === 0 ? (
              <EmptyState text="مفيش موديلات محلية متاحة دلوقتي — الرانتايم ممكن يكون مش مثبّت." icon="💻" />
            ) : (
              models.map((m, i) => (
                <DataRow
                  key={String(m.id ?? i)}
                  label={<span dir="ltr">{m.name ?? m.id ?? `موديل ${i + 1}`}</span>}
                  value={<span className="flex items-center gap-2"><StatusBadge status={m.downloaded ? "done" : "pending"} />{typeof m.size_gb === "number" ? `${m.size_gb} GB` : "—"}</span>}
                />
              ))
            )}
          </SectionCard>

          {status.data.models_dir ? (
            <p dir="ltr" className="rounded-lg bg-black/30 px-3 py-2 font-mono text-[10px] text-sl-dim">{status.data.models_dir}</p>
          ) : null}
        </>
      ) : null}
    </PageFrame>
  );
}

export default LocalModelsPage;
