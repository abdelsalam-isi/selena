// ═══════════════════════════════════════════════════════════════════
// صفحة «الحساب» 🔒 — ملف حساب المستخدم: الاسم، الباقة، الرصيد،
// تاريخ الانضمام، والهوية.
// V36-2c: المصدر الأساسي بقى حسابك الحقيقي المحلي
// GET /selena/api/auth/me (جلسة سيلينا نفسها — شغال في المعاينة
// والإنتاج). على الإنتاج بيتحسّن ببيانات هيرمس الإضافية
// (dashboard /api/auth/me) لو البوابة متاحة — ومفيش أي بيانات وهمية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, CalendarDays, Gem, LogIn, MapPin, ShieldCheck } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PageLinkBtn,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأشكال ──────────────────────────────────────────────────────
interface AccountUser {
  name?: string;
  username?: string;
  email?: string;
  role?: string;
  plan?: string;
  planLabelAr?: string;
  credits?: number;
  joinedAt?: string;
  joinedSinceAr?: string;
  lastLoginAr?: string;
  providerAr?: string;
  countryAr?: string;
  localeAr?: string;
}
interface AccountPayload {
  user?: AccountUser;
  perksAr?: string[];
}

// ═════ الصفحة ═════
// V36-2c — الحساب من الجلسة المحلية الحقيقية (+ إثراء هيرمس على الإنتاج)
interface LocalMe {
  authenticated: boolean;
  userId: string;
  displayName?: string;
  role?: string;
  plan?: string;
  paying?: boolean;
  credits?: number;
}

// V2-BUILD — شريط إحصاءاتك من insights.get الحقيقي (RPC محلي، نطاق
// المالك فقط): محادثات/رسائل/مكتبة/مهام — بلا أرقام وهمية، والفشل يظهر
// كحالة غير متاحة بدل أصفار مضللة.
function InsightsStrip() {
  const [ins, setIns] = useState<Record<string, unknown> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { selenaApi } = await import("@/lib/selena/client");
        const out = (await selenaApi.rpc("insights.get", {})) as Record<string, unknown>;
        if (alive) setIns(out);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, []);
  if (failed) return null;
  if (!ins) {
    return (
      <SectionCard title="📈 إحصاءات استخدامك">
        <p className="text-xs text-sl-dim">بيتحمّل من قاعدة بياناتك…</p>
      </SectionCard>
    );
  }
  const num = (k: string) => {
    const v = ins[k];
    return typeof v === "number" ? v.toLocaleString("ar-EG") : "—";
  };
  return (
    <SectionCard title="📈 إحصاءات استخدامك" desc="أرقام حقيقية من حسابك فقط (insights.get) — مش إجمالي المنصة.">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="محادثاتك" value={num("conversations")} />
        <StatCard label="رسائلك" value={num("messages")} />
        <StatCard label="رسائل آخر ٢٤ ساعة" value={num("messagesLast24h")} />
        <StatCard label="عناصر المكتبة" value={num("library")} />
      </div>
    </SectionCard>
  );
}

export default function AccountPage() {
  const [data, setData] = useState<AccountPayload | null>(null);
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
        // ١) الجلسة المحلية الحقيقية — المصدر الأساسي في المعاينة والإنتاج
        const res = await fetch("/selena/api/auth/me", { cache: "no-store" });
        const me = (await res.json().catch(() => null)) as LocalMe | null;
        if (!alive) return;
        if (!res.ok || !me?.authenticated) {
          throw new Error("سجّل الدخول الأول — مفيش جلسة نشطة");
        }
        let payload: AccountPayload = {
          user: {
            name: me.displayName ?? me.userId,
            role: me.role,
            plan: me.plan,
            credits: typeof me.credits === "number" ? me.credits : undefined,
            providerAr: "جلسة سيلينا",
          },
        };
        // ٢) إثراء الإنتاج: بيانات هيرمس الإضافية (تاريخ الانضمام…)
        // لو البوابة متاحة — ولو مش متاحة بنكمل بالبيانات المحلية الحقيقية
        try {
          const { selenaApi } = await import("@/lib/selena/client");
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/auth/me",
            method: "GET",
          })) as { ok?: boolean; data?: { user?: AccountUser } };
          const dashUser = dash?.data?.user;
          if (dashUser) {
            payload = {
              user: {
                ...payload.user,
                ...dashUser,
                // المحلي أساس للحساسية (الاسم/الرصيد من الجلسة نفسها)
                name: payload.user?.name || dashUser.name,
                credits: payload.user?.credits ?? dashUser.credits,
              },
              perksAr: Array.isArray((dash as { perksAr?: string[] }).perksAr)
                ? (dash as { perksAr?: string[] }).perksAr
                : undefined,
            };
          }
        } catch {
          // البوابة مش متاحة (معاينة) — البيانات المحلية الحقيقية كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الحساب");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const u = data?.user;
  const perks = Array.isArray(data?.perksAr) ? (data?.perksAr ?? []) : [];
  const name = u?.name?.trim() || "غير متاح";
  const planLabel =
    u?.planLabelAr ??
    (u?.plan === "pro" ? "برو ⭐" : u?.plan === "ultra" ? "ألترا 💎" : u?.plan === "plus" ? "بلس" : u?.plan ? u.plan : "المجانية");
  const credits = typeof u?.credits === "number" ? u.credits : null;
  const paying = u?.plan === "pro" || u?.plan === "ultra";
  const initial = name.trim().charAt(0) || "؟";
  const joinedAt = u?.joinedAt ?? "غير متاح";

  return (
    <PageFrame
      title="الحساب"
      icon="🔒"
      subtitle="ملفك الشخصي على سيلينا — هويتك، باقتك، ورصيدك"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !data || !data.user ? (
        <EmptyState text="مفيش بيانات حساب راجعة دلوقتي — جرّب التحديث." icon="🔒" />
      ) : (
        <>
          {/* بطاقة الملف الشخصي */}
          <div className="rounded-2xl border border-sl-line bg-sl-surface p-5">
            <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-start">
              <div
                className="sl-grad-bg flex h-20 w-20 shrink-0 items-center justify-center rounded-full text-3xl font-extrabold text-white shadow-[0_0_28px_var(--sl-glow)]"
                aria-hidden="true"
              >
                {initial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <h2 className="truncate text-xl font-extrabold text-sl-ink">{name}</h2>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                      paying ? "sl-grad-bg text-white" : "bg-white/10 text-sl-dim"
                    )}
                  >
                    {paying ? <Gem className="h-3 w-3" aria-hidden="true" /> : null}
                    {planLabel}
                  </span>
                </div>
                {u?.username ? (
                  <p dir="ltr" className="mt-0.5 font-mono text-xs text-sl-dim">
                    @{u.username}
                  </p>
                ) : null}
                <p className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-sl-dim sm:justify-start">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    {u?.countryAr ?? "غير محدد"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="h-3 w-3" aria-hidden="true" />
                    عضو من {joinedAt}
                    {u?.joinedSinceAr ? ` (${u.joinedSinceAr})` : ""}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <LogIn className="h-3 w-3" aria-hidden="true" />
                    آخر دخول: {u?.lastLoginAr ?? "غير متاح"}
                  </span>
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
                  <PageLinkBtn pageId="subscriptions" label="ترقية الباقة" />
                  <PageLinkBtn pageId="topup" label="شحن الرصيد" />
                  <PageLinkBtn pageId="credits" label="الاستهلاك" />
                </div>
              </div>
            </div>
          </div>

          {/* إحصائيات */}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="الرصيد الحالي" value={credits != null ? credits.toFixed(1) : "غير متاح"} hint="كريدت" tone={credits == null ? "default" : credits > 10 ? "good" : credits > 0 ? "warn" : "bad"} />
            <StatCard label="الباقة" value={planLabel} tone={paying ? "good" : "default"} />
            <StatCard label="عضو منذ" value={joinedAt} hint={u?.joinedSinceAr ?? ""} />
            <StatCard label="الدور" value={u?.role === "admin" || u?.role === "superadmin" ? "أدمن" : "مستخدم"} />
          </div>

          <InsightsStrip />

          {/* بيانات الحساب */}
          <SectionCard title="بيانات الحساب — هويتك على المنصة">
            <div>
              <DataRow label="الاسم الكامل" value={name} />
              {u?.username ? <DataRow label="اسم المستخدم" value={<span dir="ltr" className="font-mono text-xs">@{u.username}</span>} /> : null}
              {u?.email ? <DataRow label="البريد الإلكتروني" value={<span dir="ltr" className="font-mono text-xs">{u.email}</span>} /> : null}
              <DataRow label="مزوّد الدخول" value={u?.providerAr ?? "غير متاح"} />
              <DataRow label="الدور" value={u?.role === "admin" || u?.role === "superadmin" ? "أدمن — صلاحيات كاملة" : "مستخدم"} />
              <DataRow label="الباقة الحالية" value={planLabel} />
              <DataRow label="تاريخ الانضمام" value={joinedAt} />
              <DataRow label="آخر تسجيل دخول" value={u?.lastLoginAr ?? "غير متاح"} />
              <DataRow label="البلد" value={u?.countryAr ?? "غير متاح"} />
              <DataRow label="اللغة والواجهة" value={u?.localeAr ?? "العربية (RTL)"} />
            </div>
          </SectionCard>

          {/* صلاحيات الباقة */}
          <SectionCard title={`صلاحيات باقتك (${planLabel})`}>
            {perks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-sl-line p-3 text-center text-xs text-sl-dim">
                مفيش صلاحيات معروضة لباقتك دلوقتي.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {perks.map((p, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
                    <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                    <span className="text-xs font-semibold leading-6 text-sl-ink">{p}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {/* أمان */}
          <p className="mt-4 flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span>
              <strong className="text-sl-ink">خصوصيتك أولًا.</strong> بيانات حسابك وجلستك محفوظة على سيرفرات المنصة
              نفسها — تسجيل الخروج من أي جهاز بيقفل الجلسة فورًا، ومفيش أي طرف تالت بيوصلك بياناتك. راجع صفحة
              «الخصوصية» للتفاصيل الكاملة.
            </span>
          </p>
        </>
      )}
    </PageFrame>
  );
}
