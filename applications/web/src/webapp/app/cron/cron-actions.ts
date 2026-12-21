import { type CronJob, getApiRequestConnection, getCronJobs, triggerCronJob } from '@webapp/hermes'
import {
  beginCronJobsAction,
  beginCronJobsRequest,
  commitCronJobsRequest,
  type CronJobsRequest,
  isCronJobsRequestCurrent,
  isCronJobsScopeCurrent
} from '@webapp/store/cron'

export interface CronTriggerRefreshResult {
  jobs: CronJob[] | null
  refreshError: unknown | null
  stale: boolean
}

export interface CronMutationRefreshResult<T> extends CronTriggerRefreshResult {
  value: T | null
}

export function cronRequestScope(profile: string): string {
  return `${getApiRequestConnection() ?? ''}\u0000${profile}`
}

async function refreshForGeneration(profile: string, request: CronJobsRequest): Promise<CronTriggerRefreshResult> {
  try {
    const jobs = await getCronJobs(profile)

    if (!commitCronJobsRequest(request, jobs)) {
      return { jobs: null, refreshError: null, stale: true }
    }

    return { jobs, refreshError: null, stale: false }
  } catch (refreshError) {
    // A superseded request still failed: keep its error. The fence exists
    // to keep a stale SNAPSHOT out of the shared atom (commitCronJobsRequest
    // above) — it must not erase the failure itself. Every caller that has
    // to ignore stale outcomes gates on `stale` first (all mutate handlers
    // do; mutateAndRefreshCronJobs re-nulls the error on its stale branch),
    // while the list refresh surfaces the error so a mount refresh fenced
    // by the run-stop hook's cron.changed refresh can still report it and
    // clear the first-load spinner instead of hanging on it silently.
    return { jobs: null, refreshError, stale: !isCronJobsRequestCurrent(request) }
  }
}

export function refreshCronJobs(profile: string): Promise<CronTriggerRefreshResult> {
  return refreshForGeneration(profile, beginCronJobsRequest(cronRequestScope(profile)))
}

export async function mutateAndRefreshCronJobs<T>(
  profile: string,
  mutate: () => Promise<T>
): Promise<CronMutationRefreshResult<T>> {
  const scopeToken = beginCronJobsAction(cronRequestScope(profile))
  let value: T

  try {
    value = await mutate()
  } catch (mutationError) {
    if (!isCronJobsScopeCurrent(scopeToken)) {
      return { jobs: null, refreshError: null, stale: true, value: null }
    }

    throw mutationError
  }

  if (!isCronJobsScopeCurrent(scopeToken)) {
    return { jobs: null, refreshError: null, stale: true, value: null }
  }

  const refreshed = await refreshCronJobs(profile)

  if (!isCronJobsScopeCurrent(scopeToken)) {
    return { jobs: null, refreshError: null, stale: true, value: null }
  }

  // A newer request in the same scope may supersede this refresh after the
  // mutation itself has already succeeded. Preserve the mutation result so
  // callers can settle dialogs/toasts without publishing the older snapshot.
  if (refreshed.stale) {
    return { jobs: null, refreshError: null, stale: false, value }
  }

  return { ...refreshed, value }
}

/**
 * Trigger a job synchronously, then replace the local view from the backend.
 * A completed one-shot may have been deleted, so the trigger response alone is
 * not an authoritative list update. Refresh failure is reported separately:
 * the trigger already succeeded and must not be shown as failed.
 */
export async function triggerAndRefreshCronJobs(
  jobId: string,
  profile: 'all' | string
): Promise<CronTriggerRefreshResult> {
  const { value: _value, ...result } = await mutateAndRefreshCronJobs(profile, () => triggerCronJob(jobId))

  return result
}
