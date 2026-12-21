import { hermesApi, STARTUP_REQUEST_TIMEOUT_MS } from './client'

/** One day of the caller's own usage (Cairo day, oldest first in `days`). */
export interface UsageDayEntry {
  day: string
  failed: number | null
  replies: number | null
  used: number | null
  weekday_ar: string
}

export interface UsageOverviewResponse {
  bank: { balance: number | null; cap: number | null }
  days: UsageDayEntry[]
  gateway: { ok: boolean; version: string | null }
  generated_at: number
  plan: { bank_cap: number; daily_budget: number; id: string; label_ar: string }
  replies: { failed_today: number | null; today: number | null; total: number | null }
  today: {
    bank_remaining: number | null
    bank_used: number | null
    remaining: number | null
    total_remaining: number | null
    used: number | null
  }
  video: { jobs: number | null; ok: boolean; version: string | null }
}

/**
 * The caller's own usage overview: plan, daily budget, bank, last 7 days,
 * replies, backend status and video-engine status — one call to the
 * dashboard's `GET /api/account/usage-overview`, which resolves the caller
 * from the verified session and reads only their own rows. A null number
 * means that value could not be read live; the page shows it as unavailable,
 * never a made-up number. Heavy read (7-day scan + two loopback health
 * probes), so it gets the same 60 s budget as the usage analytics.
 */
export function getUsageOverview(): Promise<UsageOverviewResponse> {
  return hermesApi<UsageOverviewResponse>({
    path: '/api/account/usage-overview',
    timeoutMs: STARTUP_REQUEST_TIMEOUT_MS
  })
}
