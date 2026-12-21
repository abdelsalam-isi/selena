import { useEffect, useState } from 'react'

import { ActionStatus } from '@webapp/components/ui/action-status'
import { Button } from '@webapp/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@webapp/components/ui/dialog'
import { Field, FieldHint } from '@webapp/components/ui/field'
import { SanitizedInput } from '@webapp/components/ui/sanitized-input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@webapp/components/ui/select'
import { Textarea } from '@webapp/components/ui/textarea'
import { createProfile, getProfiles, updateProfileSoul } from '@webapp/hermes'
import { useI18n } from '@webapp/i18n'
import { dropBrowserProfilePrefs } from '@webapp/lib/browser-profile-prefs'
import { AlertTriangle } from '@webapp/lib/icons'
import { slug } from '@webapp/lib/sanitize'
import type { ProfileInfo } from '@webapp/types/hermes'

const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/

export function isValidProfileName(name: string): boolean {
  return PROFILE_NAME_RE.test(name.trim())
}

// Self-contained create flow (name + clone toggle + optional SOUL.md). Owns the
// createProfile/updateProfileSoul calls so every caller just refreshes/selects
// via onCreated. SOUL left blank keeps the cloned/blank persona untouched.
export function CreateProfileDialog({
  onClose,
  onCreated,
  open,
  profiles = []
}: {
  onClose: () => void
  onCreated?: (name: string) => Promise<void> | void
  open: boolean
  profiles?: ProfileInfo[]
}) {
  const { t } = useI18n()
  const p = t.profiles
  const [name, setName] = useState('')
  const [cloneFrom, setCloneFrom] = useState<null | string>('default')
  const [soul, setSoul] = useState('')
  const [status, setStatus] = useState<'done' | 'idle' | 'saving'>('idle')
  const [error, setError] = useState<null | string>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    setName('')
    setCloneFrom('default')
    setSoul('')
    setError(null)
    setStatus('idle')
  }, [open])

  const trimmed = name.trim()
  const invalid = trimmed !== '' && !isValidProfileName(trimmed)
  const busy = status === 'saving' || status === 'done'

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()

    if (!trimmed || invalid) {
      setError(invalid ? p.invalidName(p.nameHint) : p.nameRequired)

      return
    }

    setStatus('saving')
    setError(null)

    let result: Awaited<ReturnType<typeof createProfile>>
    try {
      result = await createProfile({ name: trimmed, clone_from: cloneFrom, ...(soul.trim() ? { soul } : {}) })
    } catch (err) {
      setStatus('idle')
      const message = err instanceof Error ? err.message : ''
      // A name that already exists is the one failure the user can act on:
      // name it plainly, never the raw `400: {"detail": ...}` body.
      if (/already exists/i.test(message)) {
        setError(p.alreadyExists(trimmed))
        return
      }
      // The clone may have finished server-side after the client gave up
      // (slow clone vs the request deadline): re-read the list, and if the
      // profile is there now, treat the create as the success it was.
      try {
        const listed = await getProfiles()
        if (listed.profiles.some(profile => profile.name === trimmed)) {
          dropBrowserProfilePrefs(trimmed)
          await onCreated?.(trimmed)
          setStatus('done')
          window.setTimeout(onClose, 800)
          return
        }
      } catch {
        // The re-read itself failed: fall through to the generic error.
      }
      setError(p.failedCreate)
      return
    }
    // A create never lands on a live profile's name, so a folder or startup profile stored under
    // it was left by a profile deleted before delete dropped them.
    dropBrowserProfilePrefs(trimmed)

    // Older remote backends do not accept an initial persona in the create request.
    if (soul.trim() && !result.soul_set) {
      try {
        await updateProfileSoul(trimmed, soul, trimmed)
      } catch {
        // The profile itself exists; a failed persona write must not read
        // as a failed create, and the typed SOUL stays in the form to copy.
        setStatus('idle')
        setError(p.failedSaveSoul)
        return
      }
    }

    await onCreated?.(trimmed)
    setStatus('done')
    window.setTimeout(onClose, 800)
  }

  return (
    <Dialog onOpenChange={value => !value && !busy && onClose()} open={open}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{p.newProfile}</DialogTitle>
          <DialogDescription>{p.createDesc}</DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={handleSubmit}>
          <Field htmlFor="new-profile-name" label={p.nameLabel}>
            <SanitizedInput
              aria-invalid={invalid}
              autoFocus
              id="new-profile-name"
              onValueChange={setName}
              placeholder="my-profile"
              sanitize={slug}
              value={name}
            />
            <FieldHint error={invalid}>{p.nameHint}</FieldHint>
          </Field>

          <Field htmlFor="new-profile-clone-from" label={p.cloneFrom}>
            <Select
              onValueChange={value => setCloneFrom(value === '__none__' ? null : value)}
              value={cloneFrom ?? '__none__'}
            >
              <SelectTrigger className="h-9 rounded-md" id="new-profile-clone-from">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{p.cloneFromNone}</SelectItem>
                {profiles.map(profile => (
                  <SelectItem key={profile.name} value={profile.name}>
                    {profile.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldHint>{p.cloneFromDesc}</FieldHint>
          </Field>

          <Field htmlFor="new-profile-soul" label="SOUL.md" optional optionalLabel={p.soulOptional}>
            <Textarea
              className="min-h-28 font-mono text-xs leading-5"
              id="new-profile-soul"
              onChange={event => setSoul(event.target.value)}
              placeholder={p.soulPlaceholder(cloneFrom ? p.soulPlaceholderCloned : p.soulPlaceholderEmpty)}
              value={soul}
            />
          </Field>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter>
            <Button disabled={busy} onClick={onClose} type="button" variant="ghost">
              {t.common.cancel}
            </Button>
            <Button disabled={busy || !trimmed || invalid} type="submit">
              <ActionStatus busy={p.creating} done={p.created} idle={p.createAction} state={status} />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
