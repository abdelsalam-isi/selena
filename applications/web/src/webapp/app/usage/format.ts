/**
 * Pure formatting helpers for the Usage page (#/usage). Numbers are shown
 * with western digits grouped by thousands — the same convention as the
 * Selena consumption page — and a missing value is never rendered as a
 * number: callers show "غير متاح حالياً" instead.
 */

export const UNAVAILABLE_AR = 'غير متاح حالياً'

/** Exact token count with thousands separators, e.g. 300,000. */
export function formatTokens(n: number): string {
  return Math.floor(n).toLocaleString('en-US')
}

/** Compact token count for chart labels, e.g. 300K / 1.5M (Selena's fmtTokens). */
export function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1)}M`
  }

  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`
  }

  return String(Math.floor(n))
}

/** A value for display: the formatted number, or the unavailable wording. */
export function valueOrUnavailable(value: number | null | undefined, format: (n: number) => string = formatTokens): string {
  return typeof value === 'number' && Number.isFinite(value) ? format(value) : UNAVAILABLE_AR
}

/** Bar height for a day column, 6–100% of the tallest day. */
export function dayBarHeight(used: number | null, maxUsed: number): number {
  if (typeof used !== 'number' || maxUsed <= 0) {
    return 6
  }

  return Math.max(6, Math.round((used / maxUsed) * 100))
}
