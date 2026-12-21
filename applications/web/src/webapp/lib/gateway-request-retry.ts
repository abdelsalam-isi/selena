/**
 * Room10 chat-turns (2026-11-05): bounded retry for idempotent gateway
 * control-plane READS (session.control.read, groups.list).
 *
 * The gateway answers these in ~ms when healthy, but a stalled holder of
 * the process-wide _SKILLS_PROFILE_LOCK (or a 96 s scoped-prompt rebuild
 * starving the event loop) can push one read past the client's 30 s
 * default, which the UI then reports as a dead banner ("Session controls
 * unavailable") and an empty history — even though the rows sit intact in
 * state.db. Reads are idempotent, so retrying them is safe; mutations must
 * never use this helper.
 *
 * One attempt gets 60 s (STARTUP_REQUEST_TIMEOUT_MS precedent); at most 3
 * attempts with 1 s / 2 s backoff. Only gateway-timeout rejections retry —
 * any other error fails at once, and after exhaustion the original error
 * is thrown unchanged so the caller's honest failure UX still applies.
 */
export const CONTROL_READ_TIMEOUT_MS = 60_000
export const CONTROL_READ_ATTEMPTS = 3

const CONTROL_READ_BACKOFF_MS = [1000, 2000]

export function isGatewayTimeoutError(error: unknown): error is Error {
  if (error instanceof Error) {
    return (
      /^request timed out after \d+s: /.test(error.message) ||
      error.message === 'Hermes gateway request timed out'
    )
  }

  return false
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function withControlReadRetry<T>(
  fn: () => Promise<T>,
  options: { attempts?: number; shouldStop?: () => boolean } = {}
): Promise<T> {
  const attempts = options.attempts ?? CONTROL_READ_ATTEMPTS
  let lastError: unknown

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.shouldStop?.()) {
      // Superseded by a newer read: stop retrying and say so explicitly.
      // Callers treat this as "not mine any more", never as a failure.
      throw new Error('Control read superseded')
    }

    try {
      return await fn()
    } catch (error) {
      lastError = error

      if (!isGatewayTimeoutError(error) || attempt === attempts - 1) {
        throw error
      }

      await sleep(CONTROL_READ_BACKOFF_MS[attempt] ?? 2000)
    }
  }

  throw lastError
}
