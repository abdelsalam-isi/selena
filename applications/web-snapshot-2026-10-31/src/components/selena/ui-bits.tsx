// ═══════════════════════════════════════════════════════════════════
// عناصر مشتركة — الشعار المتدرج، شرائح الحالة، الحالات الفاضية،
// الوقت النسبي بالمصري
// ═══════════════════════════════════════════════════════════════════
"use client";

import type { ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskState } from "@/lib/selena/client";

// ─── gradient logo mark («S») ─────────────────────────────────────
export function GradientLogo({
  size = 40,
  className,
  glow = false,
}: {
  size?: number;
  className?: string;
  glow?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "sl-grad-bg inline-flex items-center justify-center rounded-2xl font-extrabold text-white select-none",
        glow && "shadow-[0_0_34px_var(--sl-glow)]",
        className
      )}
      style={{ width: size, height: size, fontSize: size * 0.52 }}
    >
      S
    </span>
  );
}

// ─── relative time (Egyptian Arabic) ──────────────────────────────
export function timeAgoAr(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Math.max(0, Date.now() - then);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "الآن";
  if (min < 60) return `منذ ${arNum(min)} دقيقة`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `منذ ${arNum(hours)} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "امبارح";
  if (days < 7) return `منذ ${arNum(days)} أيام`;
  if (days < 30) return `منذ ${arNum(Math.floor(days / 7))} أسابيع`;
  const months = Math.floor(days / 30);
  if (months < 12) return `منذ ${arNum(months)} شهور`;
  return `منذ ${arNum(Math.floor(months / 12))} سنة`;
}

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
export function arNum(n: number | string): string {
  return String(n).replace(/\d/g, (d) => AR_DIGITS[Number(d)]);
}

// ─── task status chips (spec §5) ──────────────────────────────────
export const TASK_STATUS: Record<TaskState, { labelAr: string; icon: string; cls: string }> = {
  queued: { labelAr: "في الطابور", icon: "⏳", cls: "bg-amber-400/10 text-amber-300 border-amber-400/25" },
  planning: { labelAr: "جاري التخطيط", icon: "🧭", cls: "bg-violet-400/10 text-violet-300 border-violet-400/25" },
  executing: { labelAr: "جاري التنفيذ", icon: "⚙️", cls: "bg-cyan-400/10 text-cyan-300 border-cyan-400/25" },
  merging: { labelAr: "دمج النتائج", icon: "🧩", cls: "bg-violet-400/10 text-violet-300 border-violet-400/25" },
  verifying: { labelAr: "جاري التحقق", icon: "🔍", cls: "bg-teal-400/10 text-teal-300 border-teal-400/25" },
  done: { labelAr: "مكتملة", icon: "✅", cls: "bg-emerald-400/10 text-emerald-300 border-emerald-400/25" },
  failed: { labelAr: "فشلت", icon: "❌", cls: "bg-red-400/10 text-red-300 border-red-400/25" },
  cancelled: { labelAr: "ملغاة", icon: "🚫", cls: "bg-slate-400/10 text-slate-300 border-slate-400/25" },
  credit: { labelAr: "متوقفة-الرصيد", icon: "💳", cls: "bg-amber-400/10 text-amber-300 border-amber-400/25" },
};

export function TaskStatusChip({ status, className }: { status: TaskState; className?: string }) {
  const s = TASK_STATUS[status] ?? TASK_STATUS.executing;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
        s.cls,
        className
      )}
    >
      <span aria-hidden="true">{s.icon}</span>
      {s.labelAr}
    </span>
  );
}

export function isTaskRunning(status: TaskState): boolean {
  return ["queued", "planning", "executing", "merging", "verifying"].includes(status);
}

// ─── empty state ──────────────────────────────────────────────────
export function EmptyState({
  icon: Icon,
  title,
  subtitle,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 px-6 py-14 text-center", className)}>
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-sl-line bg-sl-surface text-sl-dim">
        <Icon className="h-7 w-7" aria-hidden="true" />
      </span>
      <p className="text-base font-bold text-sl-ink">{title}</p>
      {subtitle ? <p className="max-w-sm text-sm leading-7 text-sl-dim">{subtitle}</p> : null}
      {action}
    </div>
  );
}

// ─── section label ────────────────────────────────────────────────
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("px-2 pb-1 pt-4 text-xs font-bold tracking-wide text-sl-dim", className)}>
      {children}
    </p>
  );
}

// ─── spinner ──────────────────────────────────────────────────────
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin", className)} aria-hidden="true" />;
}

// ─── file size ────────────────────────────────────────────────────
export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${arNum(bytes)} بايت`;
  if (bytes < 1024 * 1024) return `${arNum((bytes / 1024).toFixed(1))} ك.ب`;
  return `${arNum((bytes / 1024 / 1024).toFixed(1))} م.ب`;
}
