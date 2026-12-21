// ═══════════════════════════════════════════════════════════════════
// صفحة المستخدمين (الأدمن 👥) — إدارة كل مستخدمي المنصة: جدول قابل
// للبحث (الاسم/البريد/الباقة) + شارات الباقات + حالة النشاط + آخر ظهور.
// الداتا من dashboard GET /api/admin/users عبر platform.call.
// V36-6a: الخريطة ضد الشكل الحقيقي (selena_platform.py admin_users):
// {users:[{id,username,email,display_name,role,status,plan,created_at
// (يونكس ثوانٍ),last_login,last_activity(unix sec),sessions,messages,...}],
//  totals:{users,active,paid,...}, total_users, state_db}.
// created_at اتضاف لسلسلة «الانضمام» و last_activity/last_login لسلسلة
// «آخر نشاط» (كانوا بيرجعوا "—" دايمًا) · «نشطين النهارده» بقى مقارنة
// تاريخ تقويمي حقيقية (نفس اليوم) بدل ٢٤ ساعة متدحرجة.
// V36: مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Search, Users as UsersIcon } from "lucide-react";
import { usePlatformData, PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع + تطبيع داتا الإنتاج ─────────────────────────────────
interface AdminUser {
  id: string;
  name: string;
  email: string;
  plan: string;
  status: string;
  joined: string;
  lastActive: string;
  lastActiveMs: number | null;
}
type Raw = Record<string, unknown>;
type UsersRaw = AdminUser[] | Raw;

function asList(payload: unknown): Raw[] {
  if (Array.isArray(payload)) return payload as Raw[];
  if (payload && typeof payload === "object") {
    const obj = payload as Raw;
    for (const k of ["users", "items", "list", "results", "data"]) {
      if (Array.isArray(obj[k])) return obj[k] as Raw[];
    }
    if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) return asList(obj.data);
  }
  return [];
}
function str(v: unknown, fb = "—"): string {
  if (typeof v === "string" && v.trim()) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return fb;
}

/** يونكس (ثوانٍ أو ميلي حسب الحجم) أو تاريخ ISO → Date */
function toDate(v: unknown): Date | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    const ms = v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
    if (ms == null) return null;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === "string" && v.trim()) {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t);
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return toDate(n);
  }
  return null;
}
const isoOf = (d: Date | null): string => (d ? d.toISOString() : "—");

function normUser(u: Raw): AdminUser {
  // created_at من جدول users (يونكس ثوانٍ INTEGER)
  const joinedDate = toDate(u.created_at ?? u.createdAt ?? u.created ?? u.registered_at);
  // last_activity من تجميع الجلسات (يونكس ثوانٍ) — fallback: last_login
  const activeDate =
    toDate(u.last_activity ?? u.lastActivity ?? u.last_active) ??
    toDate(u.last_login ?? u.lastLogin ?? u.lastSeen ?? u.updatedAt);
  return {
    id: str(u.id ?? u.userId ?? u._id ?? u.email, ""),
    name: str(u.display_name ?? u.username ?? u.name ?? u.fullName, "مستخدم"),
    email: str(u.email ?? u.mail, "—"),
    plan: str(u.plan ?? u.tier ?? u.planId ?? u.planKey, "free"),
    status: str(u.status ?? u.state ?? u.accountStatus, "active"),
    joined: isoOf(joinedDate),
    lastActive: isoOf(activeDate),
    lastActiveMs: activeDate ? activeDate.getTime() : null,
  };
}
function fmtDateAr(v: string): string {
  const t = Date.parse(v);
  if (Number.isNaN(t)) return v === "—" ? "—" : v;
  return new Date(t).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
}
/** نشط النهاردة — مقارنة تاريخ تقويمي حقيقية (نفس اليوم) */
function activeToday(lastActiveMs: number | null): boolean {
  if (lastActiveMs == null) return false;
  const d = new Date(lastActiveMs);
  const n = new Date();
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  );
}
function isFreePlan(plan: string): boolean {
  return plan.toLowerCase().includes("free") || plan.includes("مجاني");
}

// ─── شارة الباقة (ألوان المنصة — بدون أزرق) ───────────────────────
const PLAN_META: { match: string[]; ar: string; cls: string }[] = [
  { match: ["boss", "بوس"], ar: "بوس", cls: "bg-rose-400/15 text-rose-300" },
  { match: ["ultra", "ألترا", "الترا"], ar: "ألترا", cls: "bg-amber-400/15 text-amber-300" },
  { match: ["pro", "برو"], ar: "برو", cls: "bg-violet-400/15 text-violet-300" },
  { match: ["plus", "بلس"], ar: "بلس", cls: "bg-emerald-400/15 text-emerald-300" },
  { match: ["team", "فريق"], ar: "فريق", cls: "bg-emerald-400/15 text-emerald-300" },
  { match: ["free", "مجاني", "مجانية"], ar: "مجانية", cls: "bg-white/10 text-sl-dim" },
];
function PlanBadge({ plan }: { plan: string }) {
  const p = plan.toLowerCase();
  const meta = PLAN_META.find((m) => m.match.some((k) => p.includes(k) || plan.includes(k))) ?? { ar: plan, cls: "bg-white/10 text-sl-dim" };
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", meta.cls)}>{meta.ar}</span>;
}

// ─── شارة حالة المستخدم ───────────────────────────────────────────
function UserStatus({ status }: { status: string }) {
  const s = status.toLowerCase();
  const susp = ["suspend", "ban", "block", "locked", "موقوف", "محظور"].some((k) => s.includes(k) || status.includes(k));
  const idle = ["inactive", "idle", "dormant", "خامل", "disabled"].some((k) => s.includes(k) || status.includes(k));
  if (susp) return <span className="rounded-full bg-red-400/15 px-2.5 py-0.5 text-[11px] font-bold text-red-300">موقوف</span>;
  if (idle) return <span className="rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">خامل</span>;
  return <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">نشط</span>;
}

export default function UsersPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<UsersRaw>(
    "dashboard",
    "/api/admin/users",
    "GET"
  );
  const [search, setSearch] = useState("");

  // تحصين ضد شكل الباك-إند: بنشيل العناصر الفاضية/البدائية قبل التطبيع
  const users = useMemo(
    () => asList(data).filter((u) => Boolean(u) && typeof u === "object").map(normUser),
    [data]
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      [u.name, u.email, u.plan, u.status].some((f) => f.toLowerCase().includes(q))
    );
  }, [users, search]);

  const total = users.length;
  const active = users.filter((u) => activeToday(u.lastActiveMs)).length;
  const paying = users.filter((u) => !isFreePlan(u.plan)).length;

  return (
    <PageFrame
      title="المستخدمين"
      icon="👥"
      subtitle="إدارة كل مستخدمي المنصة — الباقات، الحالة، وآخر نشاط"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب المستخدمين من الداشبورد: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="إجمالي المستخدمين" value={total} hint="على المنصة" />
        <StatCard label="نشطين النهارده" value={active} tone={active > 0 ? "good" : "default"} hint="آخر نشاط اليوم" />
        <StatCard label="الدافعين" value={paying} hint="باقة مدفوعة" />
      </div>

      {/* البحث */}
      <div className="relative mt-4">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto h-4 w-4 text-sl-dim" aria-hidden="true" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو البريد أو الباقة…"
          aria-label="البحث في المستخدمين"
          className="h-11 bg-sl-surface ps-10 text-sm"
        />
      </div>

      {/* الجدول */}
      <SectionCard
        title={`كل المستخدمين (${filtered.length})`}
        actions={
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
            <UsersIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {search.trim() ? "مفلتر بالبحث" : "الكل"}
          </span>
        }
      >
        {loading ? (
          <PageSkeleton rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState text={users.length === 0 && !error ? "مفيش مستخدمين راجعين من الباك-إند — جرّب التحديث." : "مفيش مستخدمين يطابقوا بحثك — جرّب كلمة تانية أو مسّح البحث."} icon="🔍" />
        ) : (
          <>
            {/* موبايل: كروت */}
            <div className="flex flex-col gap-2 sm:hidden">
              {filtered.map((u) => (
                <div key={u.id || u.email} className="rounded-xl border border-sl-line bg-sl-surface2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-extrabold text-sl-ink">
                        {u.name.trim().charAt(0) || "؟"}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-sl-ink">{u.name}</p>
                        <p dir="ltr" className="truncate text-[11px] text-sl-dim">{u.email}</p>
                      </div>
                    </div>
                    <PlanBadge plan={u.plan} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-sl-line/60 pt-2 text-[11px] text-sl-dim">
                    <UserStatus status={u.status} />
                    <span>انضم {fmtDateAr(u.joined)}</span>
                    <span>آخر ظهور {fmtDateAr(u.lastActive)}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* ديسكتوب: جدول */}
            <div className="hidden overflow-x-auto rounded-xl border border-sl-line sm:block">
              <table className="w-full min-w-[680px] text-sm" aria-label="جدول المستخدمين">
                <thead>
                  <tr className="border-b border-sl-line bg-sl-surface2 text-xs text-sl-dim">
                    <th scope="col" className="px-4 py-3 text-start font-bold">المستخدم</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الباقة</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الحالة</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الانضمام</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">آخر نشاط</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => (
                    <tr key={u.id || u.email} className="border-b border-sl-line/60 last:border-0 transition-colors hover:bg-white/[0.03]">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-extrabold text-sl-ink">
                            {u.name.trim().charAt(0) || "؟"}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-bold text-sl-ink">{u.name}</p>
                            <p dir="ltr" className="truncate text-[11px] text-sl-dim">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3"><PlanBadge plan={u.plan} /></td>
                      <td className="px-4 py-3"><UserStatus status={u.status} /></td>
                      <td className="px-4 py-3 text-xs text-sl-dim">{fmtDateAr(u.joined)}</td>
                      <td className="px-4 py-3 text-xs text-sl-dim">{fmtDateAr(u.lastActive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">إزاي تستخدمها؟</strong> ابحث بالاسم أو البريد بتاع أي مستخدم، شوف باقته وحسابه في
        نظرة واحدة — «نشطين النهارده» بيقارن آخر نشاط بالتاريخ التقويمي لنفس اليوم (من حقل last_activity الحقيقي)،
        و«الدافعين» بيمشي على الباقات المدفوعة (بلس/برو/ألترا/بوس). الداتا مباشرة من endpoint الأدمن بتاع الداشبورد.
      </p>
    </PageFrame>
  );
}
