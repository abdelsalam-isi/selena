/**
 * Main-session Screen install card — installs the TigerVNC + Xfce packages on
 * the gateway host from inside the Webapp. Adapted from the Bot Screen's
 * `plugins/hermes-bots/screen-install.tsx`: same `display.install` call and
 * `display.install.log` / `display.install.done` events, but over the main
 * session's ambient socket (no bot route, no socket retention — the chat's
 * own socket stays open) and filtered to this session's `profile_key`.
 *
 * `display.install` starts the distro package command on the host; sudo, when
 * needed, arrives as the same masked password card the terminal tool uses
 * (the `display.install.sudo` server request), so the password never touches
 * this pane. The host already has these packages (installed for the Bot
 * Screen), so this card is the not-yet-installed fallback, not the live path.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@webapp/components/ui/button'
import { Codicon } from '@webapp/components/ui/codicon'
import { GlyphSpinner } from '@webapp/components/ui/glyph-spinner'
import { onGatewayEvent } from '@webapp/contrib/events'
import type { GatewayEvent } from '@hermes/shared'

import {
  isEventForMainScreen,
  type DisplayStatus,
  type MainDisplayRequester
} from './main-screen-connection'
import { MAIN_SCREEN_STRINGS } from './main-screen-strings'

const LOG_KEEP = 200

interface MainScreenInstallCardProps {
  request: MainDisplayRequester
  status: DisplayStatus
  onInstalled: (status: DisplayStatus) => void
}

export function MainScreenInstallCard({ onInstalled, request, status }: MainScreenInstallCardProps) {
  const t = MAIN_SCREEN_STRINGS
  const [phase, setPhase] = useState<'idle' | 'running' | 'failed'>('idle')
  const [log, setLog] = useState<string[]>([])
  const [error, setError] = useState<null | string>(null)
  const logEnd = useRef<HTMLDivElement>(null)

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' })
  }, [log])

  useEffect(() => {
    const offLog = onGatewayEvent('display.install.log', (event: GatewayEvent) => {
      const payload = event.payload as { line?: string } | undefined

      if (isEventForMainScreen(event, status.profile_key) && typeof payload?.line === 'string') {
        const line = payload.line
        setLog(prev => (prev.length >= LOG_KEEP ? [...prev.slice(1), line] : [...prev, line]))
      }
    })

    const offDone = onGatewayEvent('display.install.done', (event: GatewayEvent) => {
      const payload = event.payload as { code?: number; status?: DisplayStatus } | undefined

      if (!payload || !isEventForMainScreen(event, status.profile_key)) {
        return
      }

      if (payload.code === 0 && payload.status?.installed) {
        setPhase('idle')
        onInstalled(payload.status)
      } else {
        setPhase('failed')
        setError(payload.code === -1 ? t.installCancelled : t.installFailed)
      }
    })

    return () => {
      offLog()
      offDone()
    }
  }, [onInstalled, status.profile_key, t.installCancelled, t.installFailed])

  const install = useCallback(async () => {
    setPhase('running')
    setLog([])
    setError(null)

    try {
      await request('display.install')
    } catch (err) {
      setPhase('failed')
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [request])

  return (
    <div className="grid min-h-48 place-items-center p-6 text-center">
      <div className="flex w-full max-w-lg flex-col gap-2">
        <div className="text-sm font-medium">{t.notInstalledTitle}</div>
        <div className="text-xs text-muted-foreground">{t.notInstalledBody}</div>
        {status.install_command ? (
          <code className="select-text break-all rounded bg-muted px-2 py-1 text-left text-xs">
            {status.install_command}
          </code>
        ) : (
          <div className="text-xs text-muted-foreground">{t.noPackageManager}</div>
        )}
        {status.install_command ? (
          <Button disabled={phase === 'running'} onClick={() => void install()} size="sm">
            {phase === 'running' ? <GlyphSpinner /> : <Codicon name="cloud-download" />}
            {phase === 'running' ? t.installing : t.install}
          </Button>
        ) : null}
        {log.length > 0 ? (
          <pre className="max-h-48 overflow-auto rounded bg-black/80 p-2 text-left font-mono text-[0.65rem] leading-tight text-white/85">
            {log.join('\n')}
            <div ref={logEnd} />
          </pre>
        ) : null}
        {error ? <div className="text-xs text-red-500">{error}</div> : null}
        <div className="text-xs text-muted-foreground">{t.installHint}</div>
      </div>
    </div>
  )
}
