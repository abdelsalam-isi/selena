import { useStore } from '@nanostores/react'

import { ModelVisibilityDialog } from '@webapp/components/model-visibility-dialog'
import type { HermesGateway } from '@webapp/hermes'
import { $modelVisibilityOpen, setModelVisibilityOpen } from '@webapp/store/model-visibility'
import { $activeSessionId, $gatewayState } from '@webapp/store/session'

interface ModelVisibilityOverlayProps {
  gateway?: HermesGateway
  onOpenProviders: () => void
  ownerConnectionId?: string
  profile: string
}

export function ModelVisibilityOverlay({
  gateway,
  onOpenProviders,
  ownerConnectionId,
  profile
}: ModelVisibilityOverlayProps) {
  const activeSessionId = useStore($activeSessionId)
  const gatewayOpen = useStore($gatewayState) === 'open'
  const open = useStore($modelVisibilityOpen)

  if (!gatewayOpen) {
    return null
  }

  return (
    <ModelVisibilityDialog
      gw={gateway}
      onOpenChange={setModelVisibilityOpen}
      onOpenProviders={onOpenProviders}
      open={open}
      ownerConnectionId={ownerConnectionId}
      profile={profile}
      sessionId={activeSessionId}
    />
  )
}
