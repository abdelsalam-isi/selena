/**
 * Model Leaderboard page (role 5 — Webapp Room, 2026-11-06).
 *
 * `#/leaderboard` used to parse as a chat session id ("leaderboard") and
 * resume a phantom session — white page, spinner, nothing ever loads. There
 * was no leaderboard anywhere in the Desktop/Webapp code, but the data
 * already exists: `GET /api/analytics/usage` returns `by_model` — per-model
 * sessions, tokens, estimated cost and API calls, ranked by total tokens
 * (verified live 2026-11-06: 75 model rows for 30 days). This page ranks
 * that real data; it invents no numbers. Day-range presets match the
 * endpoint's `days` parameter (7 / 30 / 90).
 */
import { compactNumber } from '@hermes/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { PageLoader } from '@webapp/components/page-loader'
import { Button } from '@webapp/components/ui/button'
import { getUsageAnalytics } from '@webapp/hermes'
import { useI18n } from '@webapp/i18n'
import type { AnalyticsModelEntry } from '@webapp/types/hermes'

import { Panel, PanelEmpty, PanelHeader } from '../overlays/panel'

type LeaderboardDays = 7 | 30 | 90

const DAY_OPTIONS: LeaderboardDays[] = [7, 30, 90]

function formatUsd(cost: number): string {
  if (!cost) {
    return '$0.00'
  }

  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`
}

interface LeaderboardViewProps {
  onClose: () => void
}

export function LeaderboardView({ onClose }: LeaderboardViewProps) {
  const { t } = useI18n()
  const [days, setDays] = useState<LeaderboardDays>(30)

  const leaderboardQuery = useQuery({
    queryFn: () => getUsageAnalytics(days),
    queryKey: ['leaderboard', days],
    // A denied read (403 for a normal user) never succeeds on retry: the
    // default 3 retries only stretch the spinner for ~10 s before the
    // friendly error state can render. Fail fast on the first refusal.
    retry: false
  })

  const rows = leaderboardQuery.data?.by_model ?? []

  return (
    <Panel closeLabel="Close leaderboard" onClose={onClose}>
      <PanelHeader
        actions={
          <div className="flex items-center gap-1">
            {DAY_OPTIONS.map(option => (
              <Button
                key={option}
                onClick={() => setDays(option)}
                size="sm"
                variant={days === option ? 'default' : 'outline'}
              >
                {`${option}d`}
              </Button>
            ))}
          </div>
        }
        subtitle={`Ranked by total tokens · last ${days} days`}
        title="Model Leaderboard"
      />

      {leaderboardQuery.isPending ? (
        <PageLoader label="Loading leaderboard…" />
      ) : leaderboardQuery.isError ? (
        <PanelEmpty
          action={
            <Button disabled={leaderboardQuery.isFetching} onClick={() => void leaderboardQuery.refetch()} size="sm">
              {t.common.retry}
            </Button>
          }
          description="The usage data could not be loaded."
          icon="warning"
          title="Could not load the leaderboard"
        />
      ) : rows.length === 0 ? (
        <PanelEmpty
          description={`No model usage was recorded in the last ${days} days.`}
          icon="trophy"
          title="No usage yet"
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-muted-foreground/80">
                <th className="w-8 py-1 pr-2 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">Model</th>
                <th className="py-1 pr-2 text-right font-medium">Sessions</th>
                <th className="py-1 pr-2 text-right font-medium">Tokens</th>
                <th className="py-1 pr-2 text-right font-medium">Est. cost</th>
                <th className="py-1 text-right font-medium">API calls</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry: AnalyticsModelEntry, index: number) => (
                <tr className="border-t border-border/40 text-foreground/90" key={entry.model}>
                  <td className="py-1.5 pr-2 text-muted-foreground/80">{index + 1}</td>
                  <td className="max-w-0 truncate py-1.5 pr-2 font-medium" title={entry.model}>
                    {entry.model}
                  </td>
                  <td className="py-1.5 pr-2 text-right">{compactNumber(entry.sessions)}</td>
                  <td className="py-1.5 pr-2 text-right">
                    {compactNumber((entry.input_tokens || 0) + (entry.output_tokens || 0))}
                  </td>
                  <td className="py-1.5 pr-2 text-right">{formatUsd(entry.estimated_cost)}</td>
                  <td className="py-1.5 text-right">{compactNumber(entry.api_calls)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
