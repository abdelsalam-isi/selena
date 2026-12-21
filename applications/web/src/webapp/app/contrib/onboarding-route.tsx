/**
 * `#/onboarding` route (role 5 — Webapp Room, 2026-11-06).
 *
 * `#/onboarding` used to parse as a chat session id ("onboarding") and
 * resume a phantom session — white page, spinner, nothing ever loads.
 * Onboarding is not a page: it is a chat flow (the first-run intro +
 * onboarding chat), started by Settings → "Run onboarding again". This
 * route runs exactly that same start on mount — `startOnboarding` with
 * `rerun: true` through the shell's `$onboardingChatOpener`, the same call
 * `OnboardingSettings` makes — and then gets out of the way: on success the
 * onboarding chat itself is on screen (the opener navigates to it), so
 * nothing here navigates. Only a failed start shows an error, with a way
 * back to chat.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { useGatewayRequest } from '@webapp/app/gateway/hooks/use-gateway-request'
import { firstRunIntro } from '@webapp/components/onboarding/first-run/kickoff'
import { PageLoader } from '@webapp/components/page-loader'
import { Button } from '@webapp/components/ui/button'
import { useI18n } from '@webapp/i18n'
import { $onboardingChatOpener, startOnboarding } from '@webapp/store/onboarding-run'

import { Panel, PanelEmpty } from '../overlays/panel'
import { NEW_CHAT_ROUTE } from '../routes'

export function OnboardingRoute() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { requestGateway } = useGatewayRequest()
  const [failed, setFailed] = useState(false)
  const startedRef = useRef(false)

  // eslint-disable-next-line no-restricted-syntax -- mount-once guard, not an atom mirror: no reactive value is read into this ref
  useEffect(() => {
    if (startedRef.current) {
      return
    }

    startedRef.current = true

    const open = $onboardingChatOpener.get()

    if (open === null) {
      setFailed(true)

      return
    }

    void startOnboarding(requestGateway, open, { intro: firstRunIntro(), rerun: true })
      .then(started => {
        if (!started) {
          setFailed(true)
        }
      })
      .catch(() => setFailed(true))
    // Runs once on mount: the onboarding start, not a subscription.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (failed) {
    return (
      <Panel closeLabel={t.common.close} onClose={() => navigate(NEW_CHAT_ROUTE)}>
        <PanelEmpty
          action={
            <Button onClick={() => navigate(NEW_CHAT_ROUTE)} size="sm">
              {t.common.back}
            </Button>
          }
          description={t.firstRun.rerun.failed}
          icon="warning"
          title="Onboarding could not start"
        />
      </Panel>
    )
  }

  return <PageLoader label="Starting onboarding…" />
}
