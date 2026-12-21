// Artifacts — there is NO gateway REST endpoint for an artifacts gallery
// (API-MAP §4 gap). Artifacts are aggregated from session events via WS
// `session.events.since` + tool events. This module is the aggregation
// surface only; it never claims a native list endpoint exists.

import type { GatewayClient } from "./gateway";

export interface AggregatedArtifact {
  sessionId: string;
  kind: "image" | "file" | "link" | "unknown";
  name?: string;
  url?: string;
  seq?: number;
}

export function createArtifactsApi(gateway: GatewayClient) {
  return {
    /**
     * Aggregate artifact-ish events for one session since a sequence point.
     * AGGREGATION, not a native list: the gateway offers no artifacts list.
     */
    async eventsForSession(sessionId: string, lastSequence: number): Promise<unknown> {
      return gateway.request("session.events.since", {
        session_id: sessionId,
        last_sequence: lastSequence,
      });
    },

    /**
     * Best-effort extraction of artifact frames from a `session.events.since`
     * payload. Returns [] when the payload carries none — never invents one.
     */
    extractArtifacts(sessionId: string, payload: unknown): AggregatedArtifact[] {
      if (!payload || typeof payload !== "object") return [];
      const events = (payload as { events?: unknown }).events;
      if (!Array.isArray(events)) return [];
      const out: AggregatedArtifact[] = [];
      for (const event of events) {
        if (!event || typeof event !== "object") continue;
        const record = event as Record<string, unknown>;
        const kind = typeof record.kind === "string" ? record.kind : "";
        if (kind !== "artifact" && kind !== "file" && kind !== "image" && kind !== "link") continue;
        out.push({
          sessionId,
          kind:
            kind === "image"
              ? "image"
              : kind === "file"
                ? "file"
                : kind === "link"
                  ? "link"
                  : "unknown",
          name: typeof record.name === "string" ? record.name : undefined,
          url: typeof record.url === "string" ? record.url : undefined,
          seq: typeof record.seq === "number" ? record.seq : undefined,
        });
      }
      return out;
    },
  };
}

export type ArtifactsApi = ReturnType<typeof createArtifactsApi>;
