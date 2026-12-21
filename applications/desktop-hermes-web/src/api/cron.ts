// Scheduled jobs (Cron) — REST `/api/jobs*` (via the BFF proxy) and WS
// `cron.*` (via GatewayClient). See docs/API-MAP.md §1/§2.
// Signature status: REST routes VERIFIED from the route table; WS `cron.*`
// method names VERIFIED but their params are NOT proven (delegated to
// gateway/session_cron.py `rpc()`), so WS calls pass params through opaquely
// and are marked UNVERIFIED. Prefer the REST surface.

import { bffFetch } from "./http";
import type { GatewayClient } from "./gateway";
import type { CronJob } from "./types";

export function createCronApi(gateway: GatewayClient) {
  return {
    /** REST: list jobs. */
    list(): Promise<CronJob[]> {
      return bffFetch<CronJob[]>("/bff/gateway/api/jobs");
    },
    /** REST: create a job. Body shape UNVERIFIED (handler not read). */
    create(body: Record<string, unknown>): Promise<CronJob> {
      return bffFetch<CronJob>("/bff/gateway/api/jobs", { method: "POST", body });
    },
    /** REST: get / update / delete one job. */
    get(jobId: string): Promise<CronJob> {
      return bffFetch<CronJob>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}`);
    },
    update(jobId: string, body: Record<string, unknown>): Promise<CronJob> {
      return bffFetch<CronJob>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}`, {
        method: "PATCH",
        body,
      });
    },
    remove(jobId: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      });
    },
    pause(jobId: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}/pause`, {
        method: "POST",
        body: {},
      });
    },
    resume(jobId: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}/resume`, {
        method: "POST",
        body: {},
      });
    },
    runNow(jobId: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/gateway/api/jobs/${encodeURIComponent(jobId)}/run`, {
        method: "POST",
        body: {},
      });
    },

    /** WS: cron.submit — UNVERIFIED signature, params passed through. */
    submitWs(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("cron.submit", params);
    },
    /** WS: cron.status — UNVERIFIED signature, params passed through. */
    statusWs(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("cron.status", params);
    },
    /** WS: cron.cancel — UNVERIFIED signature, params passed through. */
    cancelWs(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("cron.cancel", params);
    },
    /** WS: cron.recover — UNVERIFIED signature, params passed through. */
    recoverWs(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("cron.recover", params);
    },
  };
}

export type CronApi = ReturnType<typeof createCronApi>;
