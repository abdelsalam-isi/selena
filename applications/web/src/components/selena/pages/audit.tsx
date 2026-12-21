// ═══════════════════════════════════════════════════════════════════
// صفحة التدقيق والأمان (🧾) — GET /api/admin/audit
// V36-6a: الخريطة ضد الشكل الحقيقي (abdelsalam.py as_admin_audit_get):
// {items:[{id, ts, admin, action, target, detail}], count}.
// AdminAudit مالوش أي حقل نتيجة/حالة — فشارات «ناجح/مرفوض» ونسبة القبول
// كانوا تلفيق واتشالوا. ts يونكس (ميلي من int(time.time()*1000) — مع
// تحويل متسامح للثواني) → تاريخ/وقت عربي منسّق بدل أرقام الإيبوك الخام.
// الإحصائيات الحقيقية: إجمالي الأحداث + أحداث النهاردة + أدمن نشطين
// النهاردة + عدد الأهداف المختلفة (من target الحقيقي) — والصفوف بتعرض
// admin/action/target/detail.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  PageFrame,
  PageSkeleton,
  PreviewNote,
  RefreshBtn,
  SectionCard,
  StatCard,
  usePlatformData,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع (الشكل الحقيقي) ──────────────────────────────────────
interface AuditEvent {
  id: string;
  admin: string;
  action: string;
  target: string;
  detail: string;
  tsMs: number | null;
}
interface AuditPayload {
  items?: unknown[];
  count?: number;
  events?: unknown[]; // تسامح مع أشكال أقدم
}

// ─── أدوات مساعدة ─────────────────────────────────────────────────
/** ts من AdminAudit — ميلي يونكس (int(time.time()*1000)) مع تحويل متسامح للثواني */
function tsToMs(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : null;
  return ms;
}

function isToday(ms: number | null): boolean {
  if (ms == null) return false;
  const d = new Date(ms);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

const TIME_FMT = new Intl.DateTimeFormat("ar-EG", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function fmtTime(ms: number | null): string {
  return ms == null ? "غير متاح" : TIME_FMT.format(new Date(ms));
}

/** توحيد شكل الداتا الراجعة من الباك-إند */
function normalizeAudit(raw: unknown): AuditEvent[] {
  if (!raw) return [];
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else {
    const o = raw as Record<string, unknown>;
    for (const key of ["items", "events", "list", "data", "results", "logs"]) {
      if (Array.isArray(o[key])) {
        arr = o[key] as unknown[];
        break;
      }
    }
  }
  return arr
    .map((item, i) => {
      const e = (item ?? {}) as Record<string, unknown>;
      return {
        id: String(e.id ?? e._id ?? `a-${i + 1}`),
        admin: String(e.admin ?? e.user ?? e.username ?? e.actor ?? e.email ?? "-").trim() || "-",
        action: String(e.action ?? e.actionType ?? e.event ?? "").trim(),
        target: String(e.target ?? "").trim(),
        detail: String(e.detail ?? e.details ?? "").trim(),
        tsMs: tsToMs(e.ts ?? e.timestamp ?? e.time ?? e.created_at ?? e.at),
      };
    })
    .filter((e) => e.action !== "" || e.target !== "" || e.admin !== "-")
    .sort((a, b) => (b.tsMs ?? 0) - (a.tsMs ?? 0));
}

const ACTION_AR: Record<string, string> = {
  credits_grant: "شحن كريدتس",
  login: "تسجيل دخول",
  logout: "تسجيل خروج",
};

function actionLabel(action: string): string {
  if (ACTION_AR[action]) return ACTION_AR[action];
  return action || "إجراء غير معروف";
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function AuditSecurityPage() {
  const [q, setQ] = useState("");

  const { data, loading, error, preview, refresh } = usePlatformData<AuditPayload>(
    "dashboard",
    "/api/admin/audit",
    "GET"
  );

  const events = useMemo(() => normalizeAudit(data), [data]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return events;
    return events.filter((e) =>
      [e.admin, e.action, e.target, e.detail].some((f) => f.toLowerCase().includes(needle))
    );
  }, [events, q]);

  // إحصائيات حقيقية — من ts المحوّل + admin/target الفعليين
  const stats = useMemo(() => {
    const totalCount = typeof data?.count === "number" && data.count > 0 ? data.count : events.length;
    const today = events.filter((e) => isToday(e.tsMs));
    const adminsToday = new Set(today.map((e) => e.admin).filter((a) => a !== "-"));
    const distinctTargets = new Set(events.map((e) => e.target).filter(Boolean));
    return { total: totalCount, today: today.length, adminsToday: adminsToday.size, distinctTargets: distinctTargets.size };
  }, [events, data]);

  return (
    <PageFrame
      title="التدقيق والأمان"
      icon="🧾"
      subtitle="سجل تغييرات الأدمن — الموديلات والتخصيصات والإعدادات والإجراءات الحساسة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب سجل التدقيق من الداشبورد: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات — كلها محسوبة من الحقول الحقيقية */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إجمالي الأحداث" value={stats.total} hint="آخر الأحداث المرجعة" />
            <StatCard label="أحداث النهاردة" value={stats.today} tone={stats.today > 0 ? "warn" : "default"} />
            <StatCard label="أدمن نشطون النهاردة" value={stats.adminsToday} tone="good" />
            <StatCard label="أهداف مختلفة" value={stats.distinctTargets} hint="مستخدمون/موارد مس عليها إجراءات" />
          </div>

          {/* سجل الأحداث */}
          <SectionCard
            title="سجل الأحداث"
            actions={
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
                {filtered.length} / {events.length}
              </span>
            }
          >
            {/* فلترة: بحث */}
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
                  aria-hidden="true"
                />
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="دوّر بالأدمن أو الإجراء أو الهدف…"
                  aria-label="البحث في سجل التدقيق"
                  className="h-11 rounded-2xl border-sl-line bg-sl-surface2 pe-10 text-sm text-sl-ink placeholder:text-sl-dim"
                />
              </div>
            </div>

            {/* القايمة */}
            {filtered.length === 0 ? (
              <EmptyState
                text={
                  events.length === 0
                    ? "السجل فاضي — مفيش أحداث تدقيق رجعت من الباك-إند. جرّب التحديث."
                    : "مفيش حدث مطابق للبحث الحالي"
                }
                icon="🧾"
              />
            ) : (
              <ol aria-label="قايمة أحداث التدقيق" className="m-0 list-none p-0">
                {filtered.map((e) => (
                  <li
                    key={e.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-sl-line/60 py-3 last:border-0"
                  >
                    {/* أفاتار الأدمن */}
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-extrabold text-sl-ink"
                    >
                      {e.admin.trim().charAt(0) || "؟"}
                    </span>

                    {/* الأدمن + الإجراء + الهدف/التفاصيل */}
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-sm font-extrabold text-sl-ink" title={e.admin}>
                        {e.admin}
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-sl-dim">
                        {actionLabel(e.action)}
                        {actionLabel(e.action) !== e.action ? (
                          <span dir="ltr" className="ms-1.5 font-mono text-[10px] text-sl-dim/70">
                            {e.action}
                          </span>
                        ) : null}
                      </p>
                      {e.target ? (
                        <p className="mt-0.5 truncate text-[11px] leading-5 text-sl-dim">
                          <span className="font-bold">الهدف:</span>{" "}
                          <span dir="auto" className="font-mono">{e.target}</span>
                        </p>
                      ) : null}
                      {e.detail ? (
                        <p className="mt-0.5 line-clamp-2 break-words text-[11px] leading-5 text-sl-dim">
                          <span className="font-bold">تفاصيل:</span> <span dir="auto">{e.detail}</span>
                        </p>
                      ) : null}
                    </div>

                    {/* الوقت المنسّق */}
                    <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                      <time
                        dateTime={e.tsMs != null ? new Date(e.tsMs).toISOString() : undefined}
                        className={cn("text-[10px] text-sl-dim", e.tsMs == null && "font-bold")}
                      >
                        {fmtTime(e.tsMs)}
                      </time>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">عن سجل التدقيق:</strong> كل تغيير حساس بيقوم بيه أدمن — تعديل
            الموديلات، التخصيصات، الإعدادات، وشحن الكريدتس — بيتسجّل هنا بالأدمن والإجراء والهدف والتفاصيل
            والوقت. الباك-إند مبيعبيش نتيجة نجاح/رفض لكل حدث، فالسجل هنا وصف خالص للتغييرات — للمراقبة
            والتتبع.
          </p>

          <p className="mt-3 flex items-center justify-center gap-1.5 text-[10px] text-sl-dim/70">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            GET dashboard /api/admin/audit
          </p>
        </>
      )}
    </PageFrame>
  );
}
