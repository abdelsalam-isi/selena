import { Button } from '@webapp/components/ui/button'
import { Codicon } from '@webapp/components/ui/codicon'
import { Tip, TipKeybindLabel } from '@webapp/components/ui/tooltip'
import { useI18n } from '@webapp/i18n'
import { triggerHaptic } from '@webapp/lib/haptics'
import { iconSize, Loader2, Square } from '@webapp/lib/icons'
import { cn } from '@webapp/lib/utils'
import { recordAction } from '@webapp/store/desktop-metrics'

import { GHOST_ICON_BTN, keepEditorFocus, PRIMARY_ICON_BTN } from './control-classes'
import type { VoiceStatus } from './types'

/**
 * ONE dynamic primary button for the composer (WhatsApp-style merge of the
 * mic and the send button), in the same bottom-right slot the send button
 * has always occupied — same place, same gold circle, only the size is
 * smaller (40px via --composer-control-primary-size).
 *
 * - Empty composer, idle: a MIC — tap to dictate (speech becomes draft text).
 * - Typed text / attachments: SEND — the usual submit button.
 * - While dictating (recording / transcribing): the slot becomes a small
 *   cluster — DELETE | STOP | SEND. DELETE (trash, far left of the cluster
 *   behind a divider, hover-tinted red) discards the take without inserting
 *   anything; STOP ends the take and keeps the transcript as a draft; SEND
 *   ends the take and sends the transcript once it has landed. Delete never
 *   sits next to Send.
 *
 * The busy mid-turn states are unchanged: an empty composer mid-turn still
 * shows the gold Stop square, and a payload mid-turn still shows Send with
 * the effective busy action. A live voice conversation replaces the whole
 * controls row (ConversationPill) as before — this button never renders then.
 */
export function MergedMicSendButton({
  busy,
  canSubmit,
  disabled,
  hasComposerPayload,
  sendLabel,
  voiceEnabled,
  voiceStatus,
  onDeleteRecording,
  onDictate,
  onSendRecording
}: {
  busy: boolean
  canSubmit: boolean
  disabled: boolean
  hasComposerPayload: boolean
  /** Tooltip / aria-label for the Send state (the effective busy action when mid-turn). */
  sendLabel: string
  /** Dictation is only offered when the voice engine is enabled. */
  voiceEnabled: boolean
  voiceStatus: VoiceStatus
  /** Discard the in-flight take: stop the mic, drop the audio + partial, insert nothing. */
  onDeleteRecording: () => void
  /** Toggle dictation on / off. */
  onDictate: () => void
  /** Stop the take, wait for the transcript to land in the draft, then submit it. */
  onSendRecording: () => void
}) {
  const { t } = useI18n()
  const c = t.composer

  const recording = voiceStatus === 'recording'
  const transcribing = voiceStatus === 'transcribing'

  if (recording || transcribing) {
    return (
      <div
        aria-label={c.voiceDictation}
        className="flex shrink-0 items-center gap-(--composer-control-gap)"
        role="group"
      >
        {/* Delete sits apart: first in the cluster, behind a divider, and the
            only control tinted red on hover — it can never be hit instead of
            Send by mistake. */}
        <Tip label={c.deleteRecording} placement="control">
          <Button
            aria-label={c.deleteRecording}
            className={cn(GHOST_ICON_BTN, 'hover:bg-destructive/10 hover:text-destructive')}
            disabled={disabled}
            onClick={() => {
              triggerHaptic('close')
              recordAction('composer.dictation.delete', 'click')
              onDeleteRecording()
            }}
            onMouseDown={keepEditorFocus}
            size="icon"
            type="button"
            variant="ghost"
          >
            <Codicon name="trash" size="0.875rem" />
          </Button>
        </Tip>
        <span aria-hidden="true" className="h-6 w-px shrink-0 bg-border" />
        {transcribing ? (
          <Button
            aria-label={c.transcribingDictation}
            className={GHOST_ICON_BTN}
            disabled
            size="icon"
            type="button"
            variant="ghost"
          >
            <Loader2 className={cn('animate-spin', iconSize.sm)} />
          </Button>
        ) : (
          <Tip label={c.stopDictation} placement="control">
            <Button
              aria-label={c.stopDictation}
              className={GHOST_ICON_BTN}
              disabled={disabled}
              onClick={() => {
                triggerHaptic('close')
                onDictate()
              }}
              onMouseDown={keepEditorFocus}
              size="icon"
              type="button"
              variant="ghost"
            >
              <Square className={cn('fill-current', iconSize.xs)} />
            </Button>
          </Tip>
        )}
        <Tip label={<TipKeybindLabel actionId="composer.send" text={c.send} />} placement="control">
          <Button
            aria-label={c.send}
            className={PRIMARY_ICON_BTN}
            disabled={disabled}
            onClick={() => {
              triggerHaptic('submit')
              recordAction('composer.send', 'click')
              onSendRecording()
            }}
            onMouseDown={keepEditorFocus}
            type="button"
          >
            <Codicon name="arrow-up" size="0.875rem" />
          </Button>
        </Tip>
      </div>
    )
  }

  // Stop only when the composer is empty and a turn is running.
  const showStop = busy && !hasComposerPayload

  if (showStop) {
    return (
      <Tip label={<TipKeybindLabel actionId="composer.send" text={c.stop} />} placement="control">
        <Button
          aria-label={c.stop}
          className={PRIMARY_ICON_BTN}
          disabled={disabled || !canSubmit}
          onClick={() => recordAction('composer.cancel', 'click')}
          onMouseDown={keepEditorFocus}
          type="submit"
        >
          <span className="block size-2.5 rounded-[0.1875rem] bg-current" />
        </Button>
      </Tip>
    )
  }

  if (!hasComposerPayload) {
    return (
      <Tip label={c.voiceDictation} placement="control">
        <Button
          aria-label={c.voiceDictation}
          className={PRIMARY_ICON_BTN}
          disabled={disabled || !voiceEnabled}
          onClick={() => {
            triggerHaptic('open')
            recordAction('composer.voice', 'click')
            onDictate()
          }}
          onMouseDown={keepEditorFocus}
          size="icon"
          type="button"
        >
          <Codicon name="mic" size="0.875rem" />
        </Button>
      </Tip>
    )
  }

  // showStop is false here (it early-returned above), so this is the plain
  // Send — typed text, or a payload mid-turn with its busy-action label.
  return (
    <Tip label={<TipKeybindLabel actionId="composer.send" text={sendLabel} />} placement="control">
      <Button
        aria-label={sendLabel}
        className={PRIMARY_ICON_BTN}
        disabled={disabled || !canSubmit}
        onClick={() => recordAction('composer.send', 'click')}
        onMouseDown={keepEditorFocus}
        type="submit"
      >
        <Codicon name="arrow-up" size="0.875rem" />
      </Button>
    </Tip>
  )
}
