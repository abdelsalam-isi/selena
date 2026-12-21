/**
 * Usage page (Track 3 — platform-finish program, 2026-11-06).
 *
 * The equivalent of the Selena "الحساب والاستهلاك" page the owner saw
 * (plan, consumption, token count), rebuilt as a real page in the new
 * Webapp. One call — `GET /api/account/usage-overview` — returns the
 * signed-in user's own data only: plan + daily token budget + bank,
 * today's consumption, the last 7 days, Selena backend status, video
 * engine status, and Selena replies. Nothing on this page is demo or
 * invented: a value the backend could not read live arrives as null and
 * is shown as "غير متاح حالياً", never as a made-up number. No technical
 * details on the surface: no error codes, no route or file names, no
 * internal identifiers.
 *
 * Data sources (verified by reading the live code and stores):
 * - plan: Selena's stored plan row, else free — the plan the daily
 *   budget gate actually enforces (see selena_usage_overview.py).
 * - daily budget: free 300,000 / pro 3,000,000 / max 9,000,000 /
 *   ultra 27,000,000 budget-tokens per Cairo day; bank cap 3x daily.
 * - used / bank: Selena CreditUsage (plan:dailyBudget) + Setting
 *   plan.bank.<uid> — the same counters Selena's own gate uses.
 * - replies: the user's own assistant messages (owned via their chat
 *   sessions); failed attempts: billing attempts that did not complete.
 * - backend status: live gateway /health; video status: live
 *   video-forge /health, probed server-side.
 */
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { PageLoader } from '@webapp/components/page-loader'
import { Button } from '@webapp/components/ui/button'
import { getUsageOverview } from '@webapp/hermes'
import { useI18n } from '@webapp/i18n'

import { Panel, PanelEmpty, PanelHeader } from '../overlays/panel'
import { dayBarHeight, formatCompactTokens, formatTokens, UNAVAILABLE_AR, valueOrUnavailable } from './format'

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="shrink-0 rounded-lg border border-border/40 px-3 py-2.5">
      <h3 className="mb-2 text-xs font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Row({ hint, label, value }: { hint?: string; label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-border/40 py-1.5 text-xs first:border-t-0 first:pt-0 last:pb-0">
      <span className="text-muted-foreground/80">{label}</span>
      <span className="shrink-0 font-semibold tabular-nums text-foreground/90" title={hint}>
        {value}
      </span>
    </div>
  )
}

function Bar({ pct }: { pct: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-white/5">
      <div className="h-full rounded-full bg-violet-400/70" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  )
}

interface UsageViewProps {
  onClose: () => void
}

export function UsageView({ onClose }: UsageViewProps) {
  const { t } = useI18n()

  const usageQuery = useQuery({
    queryFn: () => getUsageOverview(),
    queryKey: ['usage-overview']
  })

  const data = usageQuery.data
  const maxDayUsed = Math.max(0, ...(data?.days ?? []).map(day => day.used ?? 0))
  const daysUnavailable = (data?.days ?? []).length > 0 && (data?.days ?? []).every(day => day.used === null)
  const signInRequired =
    usageQuery.isError && usageQuery.error instanceof Error && /^\s*401\b/.test(usageQuery.error.message)

  return (
    <Panel closeLabel="إغلاق الاستهلاك" onClose={onClose}>
      <PanelHeader
        actions={
          <Button disabled={usageQuery.isFetching} onClick={() => void usageQuery.refetch()} size="sm" variant="outline">
            تحديث
          </Button>
        }
        subtitle="باقتك واستهلاكك وردود سيلينا — أرقامك أنت فقط"
        title="الاستهلاك"
      />

      {usageQuery.isPending ? (
        <PageLoader label="جارٍ تحميل الاستهلاك…" />
      ) : usageQuery.isError || !data ? (
        <PanelEmpty
          action={
            <Button disabled={usageQuery.isFetching} onClick={() => void usageQuery.refetch()} size="sm">
              {t.common.retry}
            </Button>
          }
          description={signInRequired ? 'سجّل الدخول أولاً لعرض استهلاكك.' : 'تعذّر تحميل بيانات الاستهلاك — جرّب التحديث.'}
          icon="warning"
          title="تعذّر تحميل الاستهلاك"
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto" dir="rtl">
          <div className="flex flex-col gap-3 pb-2 text-right">
            <Section title="باقتك">
              <Row label="الباقة الحالية" value={data.plan.label_ar} />
              <Row label="الميزانية اليومية" value={`${formatTokens(data.plan.daily_budget)} توكن`} />
              <Row label="سقف البنك" value={`${formatTokens(data.plan.bank_cap)} توكن`} />
              <Row label="تتجدد الميزانية" value="كل يوم 00:00 بتوقيت القاهرة" />
            </Section>

            <Section title="استهلاكك اليوم">
              <Row label="استهلكت اليوم" value={`${valueOrUnavailable(data.today.used)} توكن`} />
              <div className="pb-1.5 pt-1">
                <Bar pct={typeof data.today.used === 'number' ? (data.today.used / Math.max(1, data.plan.daily_budget)) * 100 : 0} />
              </div>
              <Row label="المتبقي من اليوم" value={`${valueOrUnavailable(data.today.remaining)} توكن`} />
              <Row label="المستهلك من البنك اليوم" value={`${valueOrUnavailable(data.today.bank_used)} توكن`} />
              <Row label="المتبقي في البنك" value={`${valueOrUnavailable(data.today.bank_remaining)} توكن`} />
              <Row label="المجموع المتبقي (اليوم + البنك)" value={`${valueOrUnavailable(data.today.total_remaining)} توكن`} />
            </Section>

            <Section title="استهلاكك في آخر 7 أيام">
              {daysUnavailable ? (
                <p className="py-1 text-xs text-muted-foreground/80">{UNAVAILABLE_AR}</p>
              ) : (
                <>
                  <div className="flex h-28 items-end gap-1.5" dir="rtl">
                    {data.days.map(day => (
                      <div
                        className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                        key={day.day}
                        title={`${day.weekday_ar} ${day.day}: ${valueOrUnavailable(day.used)} توكن · ${valueOrUnavailable(day.replies)} رد · ${valueOrUnavailable(day.failed)} محاولة لم تكتمل`}
                      >
                        <span className="text-[10px] font-bold tabular-nums text-muted-foreground/80">
                          {day.used === null ? '—' : formatCompactTokens(day.used)}
                        </span>
                        <div
                          className="w-full max-w-9 rounded-t-md bg-violet-400/40"
                          style={{ height: `${dayBarHeight(day.used, maxDayUsed)}%` }}
                        />
                        <span className="truncate text-[10px] font-semibold text-muted-foreground/80">{day.weekday_ar}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-5 text-muted-foreground/80">
                    الأعمدة توكنات الميزانية المستهلكة كل يوم — العمود الأطول يعني استهلاكًا أكبر.
                  </p>
                </>
              )}
            </Section>

            <Section title="حالة سيلينا">
              <Row
                label="الواجهة الخلفية"
                value={data.gateway.ok ? `تعمل${data.gateway.version ? ` · الإصدار ${data.gateway.version}` : ''}` : UNAVAILABLE_AR}
              />
              <Row label="محرك الفيديو" value={data.video.ok ? 'يعمل' : UNAVAILABLE_AR} />
            </Section>

            <Section title="ردود سيلينا">
              <Row label="ردود اليوم" value={valueOrUnavailable(data.replies.today)} />
              <Row label="محاولات لم تكتمل اليوم" value={valueOrUnavailable(data.replies.failed_today)} />
              <Row label="كل الردود" value={valueOrUnavailable(data.replies.total)} />
            </Section>

            <p className="text-[11px] leading-5 text-muted-foreground/80">
              غير المستهلَك من ميزانيتك اليومية يُرحَّل تلقائيًا إلى بنكك حتى {formatTokens(data.plan.bank_cap)} توكن،
              وتقدر تستخدمه في أي يوم تاني.
            </p>
          </div>
        </div>
      )}
    </Panel>
  )
}
