// ═══════════════════════════════════════════════════════════════════
// نظرة عامة — لوحة قيادة الأدمن (📈). V36-2c: المصدر الأساسي بقى
// الداتابيز المحلية الحقيقية (GET /selena/api/admin/stats — جلسات/
// رسائل/مهام/طلبات دفع + نشاط ٧ أيام) وعلى الإنتاج بيتفضل رد هيرمس
// الأغنى لو البوابة متاحة (GET dashboard /api/admin/analytics?days=7).
// الخريطة ضد الشكل الحقيقي (selena_admin.py admin_analytics):
// {users:{total,new_7d,new_today,active,...}, conversations:{total,
// messages_total}, daily:[{day,messages,active_users}], engagement:{dau,
// wau,mau}, recent_users:[{id,username,email,display_name,role,status,
// created_at(يونكس ثوانٍ),...}], period_days, ...}.
// كروت المؤشرات: users.total + new_7d · conversations.total ·
// conversations.messages_total · مستخدمون نشطون آخر ٢٤ ساعة (engagement.dau
// أو آخر يوم من daily[].active_users). كروت الإيرادات/النمو اتشالت —
// مفيش مصدر ليها في رد هرمس. مفيش DEMO محلي ولا fallback رقمي — الفشل
// = حالة خطأ/فراغ صادقة، والرقم الناقص يظهر «غير متاح».
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  StatusBadge,
  PageSkeleton,
  ErrorBanner,
  EmptyState,
  PageLinkBtn,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { cn } from "@/lib/utils";

// ─── الأنواع (الشكل الحقيقي snake_case) ───────────────────────────
interface OverviewDay {
  day: string;
  weekday: string;
  messages: number;
  activeUsers: number;
}
interface RecentUser {
  name: string;
  email: string;
  role: string;
  at: string | null;
  atMs: number | null;
}
interface OverviewPayload {
  users: number | null;
  newUsers: number | null;
  newToday: number | null;
  conversations: number | null;
  messages: number | null;
  activeToday: number | null;
  days: OverviewDay[];
  signups: RecentUser[];
}

// ─── أدوات تنسيق عربية ───────────────────────────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
const arNumOr = (n: number | null | undefined): string => (n != null ? arNum(n) : "غير متاح");
const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });

function arAgo(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return "الآن";
  if (min < 60) return rtf.format(-min, "minute");
  const hr = Math.round(min / 60);
  if (hr < 24) return rtf.format(-hr, "hour");
  return rtf.format(-Math.round(hr / 24), "day");
}

const weekdayAr = (day: string): string => {
  // day من SQL date(...) → YYYY-MM-DD
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("ar-EG", { weekday: "long" });
};

// ─── طبقة تطبيع دفاعية ───────────────────────────────────────────
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function pickNum(objs: (Obj | null | undefined)[], keys: string[]): number | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const n = num(o[k]);
      if (n !== null) return n;
    }
  }
  return null;
}
function pickStr(objs: (Obj | null | undefined)[], keys: string[]): string | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim() !== "") return v;
    }
  }
  return null;
}
function pickArr(objs: (Obj | null | undefined)[], keys: string[]): Obj[] {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (Array.isArray(v)) {
        return v.filter((x) => x !== null && typeof x === "object") as Obj[];
      }
    }
  }
  return [];
}

/** يونكس (ثوانٍ أو ميلي حسب الحجم) → ms */
function unixMs(v: unknown): number | null {
  const n = num(v);
  if (n == null || n <= 0) return null;
  const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : null;
  return ms;
}

const ROLE_BADGE: Record<string, string> = {
  superadmin: "سوبر أدمن",
  admin: "أدمن",
  user: "مستخدم",
};

function normalizeOverview(raw: unknown): OverviewPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Obj;
  const users = asObj(o.users);
  const conversations = asObj(o.conversations);
  const engagement = asObj(o.engagement);

  // ── daily: {day, messages, active_users}
  const daysRaw = pickArr([o], ["daily", "days"]);
  const days: OverviewDay[] = daysRaw.slice(0, 14).map((d, i) => {
    const day = pickStr([d], ["day", "date"]) ?? "";
    return {
      day: day || `يوم ${arNum(i + 1)}`,
      weekday: weekdayAr(day) || day,
      messages: pickNum([d], ["messages"]) ?? 0,
      activeUsers: pickNum([d], ["active_users"]) ?? 0,
    };
  });

  // ── recent_users: {username, display_name, email, role, created_at (يونكس ثوانٍ)}
  const signRaw = pickArr([o], ["recent_users", "recentUsers", "signups"]);
  const signups: RecentUser[] = signRaw.slice(0, 8).map((sg) => {
    const name =
      pickStr([sg], ["display_name", "username", "name", "email"]) ?? "مستخدم جديد";
    const atMs = unixMs(sg.created_at ?? sg.created ?? sg.joined_at);
    return {
      name,
      email: pickStr([sg], ["email"]) ?? "",
      role: pickStr([sg], ["role"]) ?? "user",
      at: atMs != null
        ? new Date(atMs).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" })
        : null,
      atMs,
    };
  });

  // ── نشطون آخر ٢٤ ساعة: engagement.dau (محسوب سيرفر-سايد) أو آخر يوم من daily
  const lastDayActive = days.length > 0 ? days[days.length - 1].activeUsers : null;
  const activeToday = pickNum([engagement], ["dau"]) ?? (lastDayActive || null);

  return {
    users: pickNum([users], ["total", "totalUsers"]),
    newUsers: pickNum([users], ["new_7d", "newUsers"]),
    newToday: pickNum([users], ["new_today"]),
    conversations: pickNum([conversations], ["total", "totalSessions"]),
    messages: pickNum([conversations], ["messages_total", "totalMessages"]),
    activeToday,
    days,
    signups,
  };
}

// ─── الصفحة ───────────────────────────────────────────────────────
type Metric = "messages" | "activeUsers";

export default function OverviewPage() {
  // V36-2c — الإحصائيات المحلية الحقيقية أولًا + إثراء هيرمس على الإنتاج
  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/admin/stats", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!alive) return;
        if (!res.ok || !j) {
          const msg =
            (j as { error?: { message?: string } } | null)?.error?.message ??
            "تعذر تحميل الإحصائيات المحلية";
          throw new Error(msg);
        }
        let payload: unknown = j;
        // على الإنتاج: رد هيرمس الأغنى لو البوابة متاحة
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/admin/analytics?days=7",
            method: "GET",
          })) as { ok?: boolean; data?: unknown };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...(payload as object), ...(dash.data as object) };
          }
        } catch {
          // بوابة مش متاحة (معاينة) — الإحصائيات المحلية كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الإحصائيات");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const [metric, setMetric] = useState<Metric>("messages");
  const view = useMemo(() => normalizeOverview(data), [data]);

  const days = view?.days ?? [];
  const max = useMemo(
    () => Math.max(1, ...days.map((d) => (metric === "messages" ? d.messages : d.activeUsers))),
    [days, metric]
  );
  const sum = useMemo(
    () => days.reduce((a, d) => a + (metric === "messages" ? d.messages : d.activeUsers), 0),
    [days, metric]
  );
  const peak = useMemo(() => {
    let best: OverviewDay | null = null;
    for (const d of days) {
      if (!best || (metric === "messages" ? d.messages : d.activeUsers) > (metric === "messages" ? best.messages : best.activeUsers)) {
        best = d;
      }
    }
    return best;
  }, [days, metric]);

  return (
    <PageFrame
      title="نظرة عامة"
      icon="📈"
      subtitle="نبض المنصة — المستخدمون والمحادثات والرسائل والنشاط اليومي"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !view ? (
        <EmptyState text="بيانات النظرة العامة غير متاحة دلوقتي — جرّب التحديث." icon="📈" />
      ) : (
        <>
          {/* مؤشرات المنصة — الحقول الحقيقية الخمسة */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="المستخدمين"
              value={arNumOr(view.users)}
              hint={
                view.newUsers != null
                  ? `${arNum(view.newUsers)} مسجّل جديد آخر ٧ أيام${view.newToday != null ? ` (${arNum(view.newToday)} النهاردة)` : ""}`
                  : undefined
              }
            />
            <StatCard label="المحادثات" value={arNumOr(view.conversations)} hint="إجمالي الجلسات على المنصة" />
            <StatCard label="الرسائل" value={arNumOr(view.messages)} hint="إجمالي تاريخي" />
            <StatCard label="نشطون آخر ٢٤ ساعة" value={arNumOr(view.activeToday)} tone={view.activeToday != null && view.activeToday > 0 ? "good" : "default"} hint="مستخدمون بعتوا رسائل" />
          </div>

          {/* نشاط آخر ٧ أيام — أعمدة CSS (رسائل / مستخدمون نشطون) */}
          <SectionCard
            title="نشاط آخر ٧ أيام"
            actions={
              <div
                role="group"
                aria-label="مقياس النشاط"
                className="flex rounded-full border border-sl-line bg-sl-bg p-1"
              >
                {(["messages", "activeUsers"] as Metric[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMetric(m)}
                    aria-pressed={metric === m}
                    className={cn(
                      "h-10 rounded-full px-4 text-xs font-bold transition-colors",
                      metric === m ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                    )}
                  >
                    {m === "messages" ? "الرسائل" : "المستخدمين النشطين"}
                  </button>
                ))}
              </div>
            }
          >
            {days.length === 0 ? (
              <EmptyState text="مفيش بيانات نشاط يومي تُعرض حاليًا." icon="📅" />
            ) : (
              <>
                <div
                  className="flex items-end gap-1.5 sm:gap-3"
                  role="img"
                  aria-label={`نشاط ${metric === "messages" ? "الرسائل" : "المستخدمين النشطين"} على مدار آخر ${arNum(days.length)} أيام`}
                >
                  {days.map((d, i) => {
                    const v = metric === "messages" ? d.messages : d.activeUsers;
                    const h = Math.max(6, Math.round((v / max) * 100));
                    return (
                      <div
                        key={d.day || i}
                        className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
                        title={`${d.day}: ${arNum(v)} ${metric === "messages" ? "رسالة" : "مستخدم نشط"}`}
                      >
                        <span className="text-[10px] font-bold text-sl-dim tabular-nums">{arNum(v)}</span>
                        <div className="flex h-28 w-full items-end sm:h-32">
                          <div
                            className={cn(
                              "w-full rounded-t-lg",
                              metric === "messages" ? "sl-grad-bg opacity-90" : "bg-violet-400/60"
                            )}
                            style={{ height: `${h}%` }}
                          />
                        </div>
                        <span className="w-full truncate text-center text-[10px] font-semibold text-sl-dim">
                          {d.weekday}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sl-line/60 pt-3 text-[11px] text-sl-dim">
                  <span>
                    الإجمالي: <strong className="text-sl-ink tabular-nums">{arNum(sum)}</strong>{" "}
                    {metric === "messages" ? "رسالة" : "مستخدم-نشط/يوم"}
                  </span>
                  {peak ? (
                    <span>
                      أعلى يوم: <strong className="text-sl-ink">{peak.weekday}</strong> (
                      <span className="tabular-nums">{arNum(metric === "messages" ? peak.messages : peak.activeUsers)}</span>)
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </SectionCard>

          {/* أحدث المسجّلين — من recent_users الحقيقي */}
          <SectionCard
            title="أحدث المسجّلين"
            actions={
              <span className="text-[11px] font-semibold text-sl-dim">
                آخر {arNum(view.signups.length)} تسجيلات
              </span>
            }
          >
            {view.signups.length === 0 ? (
              <EmptyState text="مفيش تسجيلات جديدة تُعرض حاليًا." icon="👋" />
            ) : (
              <ul className="flex flex-col divide-y divide-sl-line/60">
                {view.signups.map((s, i) => (
                  <li key={`${s.email}-${i}`} className="flex items-center gap-3 py-2.5">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full sl-grad-bg text-sm font-extrabold text-white"
                    >
                      {s.name.trim().charAt(0) || "؟"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-bold text-sl-ink">{s.name}</p>
                        <StatusBadge status={ROLE_BADGE[s.role] ?? s.role} />
                      </div>
                      {s.email ? (
                        <p dir="ltr" className="truncate text-right text-[10px] text-sl-dim">
                          {s.email}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[11px] text-sl-dim" title={s.at ?? undefined}>
                      {s.atMs != null ? arAgo(s.atMs) : (s.at ?? "—")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {/* تنقّل سريع */}
          <div className="mt-4 flex flex-wrap gap-2">
            <PageLinkBtn pageId="analytics" label="التحليلات التفصيلية" />
            <PageLinkBtn pageId="allchats" label="كل الشاتات" />
            <PageLinkBtn pageId="sessions" label="مراقب الجلسات" />
          </div>

          <p dir="ltr" className="mt-4 text-center font-mono text-[10px] text-sl-dim/70">
            GET dashboard /api/admin/analytics?days=7
          </p>
        </>
      )}
    </PageFrame>
  );
}
