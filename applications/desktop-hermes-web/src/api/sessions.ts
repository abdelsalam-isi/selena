// Sessions + chat — REST `/api/sessions*` (via the BFF proxy) and WS
// `session.*` / `prompt.*` (via GatewayClient). See docs/API-MAP.md §1/§2.
// Signature status: session.list / session.info / prompt.* VERIFIED from
// gateway/session_controls.py; session.create PARTIAL (CREATE_FIELDS not
// enumerated); REST response shapes UNVERIFIED.

import { bffFetch, bffStream } from "./http";
import type { GatewayClient } from "./gateway";
import type { RestSession, SessionListEntry } from "./types";

/** One streamed text chunk from `POST /api/sessions/{id}/chat/stream` (SSE). */
export interface StreamChunk {
  text: string;
  done: boolean;
}

/**
 * REST SSE streaming: POST /api/sessions/{id}/chat/stream.
 * Response shape UNVERIFIED — accepts `data:` JSON with delta/content/text
 * or choices[0].delta.content, plus plain-text lines. Throws ApiError on a
 * non-2xx response; callers fall back to WS `prompt.submit` (VERIFIED).
 */
export async function streamChat(
  sessionId: string,
  text: string,
  onChunk: (chunk: StreamChunk) => void,
  options?: { model?: string; signal?: AbortSignal },
): Promise<void> {
  const response = await bffStream(
    `/bff/gateway/api/sessions/${encodeURIComponent(sessionId)}/chat/stream`,
    {
      method: "POST",
      signal: options?.signal,
      body: { text, ...(options?.model ? { model: options.model } : {}) },
    },
  );
  if (!response.ok || !response.body) {
    throw new Error(`Chat stream failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const emitText = (value: string): void => {
    if (value) onChunk({ text: value, done: false });
  };
  const parseData = (raw: string): void => {
    const line = raw.trim();
    if (!line || line === "[DONE]") return;
    try {
      const data = JSON.parse(line) as Record<string, unknown>;
      const direct =
        typeof data.delta === "string"
          ? data.delta
          : typeof data.text === "string"
            ? data.text
            : typeof data.content === "string"
              ? data.content
              : "";
      if (direct) {
        emitText(direct);
        return;
      }
      const choices = data.choices as { delta?: { content?: string } }[] | undefined;
      const choiceText = choices?.[0]?.delta?.content;
      if (choiceText) emitText(choiceText);
    } catch {
      emitText(line);
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith("data:")) parseData(trimmed.slice(5));
      else if (trimmed) parseData(trimmed);
    }
  }
  if (buffer.trim().startsWith("data:")) parseData(buffer.trim().slice(5));
  onChunk({ text: "", done: true });
}

export interface CreateSessionOptions {
  title?: string;
  hidden?: boolean;
  requestId?: string;
}

export interface SubmitOptions {
  /** Required by the gateway: a client-chosen id for the submission. */
  submissionId: string;
  text?: string;
  queued?: boolean;
  attachments?: unknown[];
  modelOverride?: string;
}

export interface SessionReceipt {
  admission_id?: string;
  status?: string;
  execution_generation?: number;
  result?: unknown;
  usage?: Record<string, unknown>;
  [key: string]: unknown;
}

export function createSessionsApi(gateway: GatewayClient) {
  const rest = (path: string) => bffFetch<RestSession | RestSession[]>(`/bff/gateway${path}`);
  return {
    /** REST: list sessions (proxied, profile-scoped by the BFF). */
    listRest(): Promise<RestSession[]> {
      return bffFetch<RestSession[]>("/bff/gateway/api/sessions");
    },

    /** WS: live session list. Params VERIFIED: limit 1..200, title, include_hidden, scope. */
    async listWs(options?: {
      limit?: number;
      title?: string;
      includeHidden?: boolean;
      scope?: "live" | "stored";
    }): Promise<SessionListEntry[]> {
      const result = await gateway.request<{ sessions: SessionListEntry[] }>("session.list", {
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
        ...(options?.title !== undefined ? { title: options.title } : {}),
        ...(options?.includeHidden !== undefined ? { include_hidden: options.includeHidden } : {}),
        ...(options?.scope !== undefined ? { scope: options.scope } : {}),
      });
      return result.sessions ?? [];
    },

    /** REST: create a session. */
    createRest(options?: CreateSessionOptions): Promise<RestSession> {
      return bffFetch<RestSession>("/bff/gateway/api/sessions", {
        method: "POST",
        body: { ...(options?.title ? { title: options.title } : {}) },
      });
    },

    /** WS: create a session. PARTIAL signature (title/hidden/request_id verified). */
    createWs(options?: CreateSessionOptions): Promise<unknown> {
      return gateway.request("session.create", {
        ...(options?.title ? { title: options.title } : {}),
        ...(options?.hidden !== undefined ? { hidden: options.hidden } : {}),
        ...(options?.requestId ? { request_id: options.requestId } : {}),
      });
    },

    /** WS: session info. Params VERIFIED: exactly {session_id}. */
    info(sessionId: string): Promise<unknown> {
      return gateway.request("session.info", { session_id: sessionId });
    },

    /** REST: stream a turn (SSE). Falls back to WS prompt.submit on error. */
    streamChat(
      sessionId: string,
      text: string,
      onChunk: (chunk: StreamChunk) => void,
      options?: { model?: string; signal?: AbortSignal },
    ): Promise<void> {
      return streamChat(sessionId, text, onChunk, options);
    },

    /** WS: attach to a session (required before prompt.submit). PARTIAL. */
    resume(sessionId: string): Promise<unknown> {
      return gateway.request("session.resume", { session_id: sessionId });
    },

    /** WS: submit a prompt. Params VERIFIED (submission_id/input_id required). */
    submit(sessionId: string, options: SubmitOptions): Promise<SessionReceipt> {
      return gateway.request<SessionReceipt>("prompt.submit", {
        session_id: sessionId,
        submission_id: options.submissionId,
        ...(options.text !== undefined ? { text: options.text } : {}),
        ...(options.queued !== undefined ? { queued: options.queued } : {}),
        ...(options.attachments !== undefined ? { attachments: options.attachments } : {}),
        ...(options.modelOverride !== undefined ? { model_override: options.modelOverride } : {}),
      });
    },

    /** WS: receipt for an admission. Params VERIFIED. */
    receipt(
      sessionId: string,
      admissionId: string,
      includeResult = false,
    ): Promise<SessionReceipt> {
      return gateway.request<SessionReceipt>("prompt.receipt", {
        session_id: sessionId,
        admission_id: admissionId,
        ...(includeResult ? { include_result: true } : {}),
      });
    },

    /** WS: cancel a queued/started prompt. Params VERIFIED. */
    cancel(sessionId: string, admissionId: string): Promise<SessionReceipt> {
      return gateway.request<SessionReceipt>("prompt.cancel", {
        session_id: sessionId,
        admission_id: admissionId,
      });
    },

    /** WS: interrupt a running turn. Params VERIFIED. */
    interrupt(sessionId: string, executionGeneration?: number): Promise<unknown> {
      return gateway.request("session.interrupt", {
        session_id: sessionId,
        ...(executionGeneration !== undefined ? { execution_generation: executionGeneration } : {}),
      });
    },

    /** WS: events since a sequence point (for artifacts/memory aggregation). VERIFIED. */
    eventsSince(sessionId: string, lastSequence: number, replayEpoch?: string): Promise<unknown> {
      return gateway.request("session.events.since", {
        session_id: sessionId,
        last_sequence: lastSequence,
        ...(replayEpoch !== undefined ? { replay_epoch: replayEpoch } : {}),
      });
    },

    /** WS: resolve an unknown run. Params VERIFIED: exactly the three fields. */
    resolveUnknown(
      sessionId: string,
      admissionId: string,
      executionGeneration: number,
    ): Promise<unknown> {
      return gateway.request("prompt.resolve_unknown", {
        session_id: sessionId,
        admission_id: admissionId,
        execution_generation: executionGeneration,
      });
    },

    /** WS: answer an approval card. Params VERIFIED: exactly the four fields. */
    respondApproval(
      sessionId: string,
      executionGeneration: number,
      promptId: string,
      choice: string,
    ): Promise<unknown> {
      return gateway.request("approval.respond", {
        session_id: sessionId,
        execution_generation: executionGeneration,
        prompt_id: promptId,
        choice,
      });
    },

    /** WS: answer a clarification card. Params VERIFIED: exactly the four fields. */
    respondClarify(
      sessionId: string,
      executionGeneration: number,
      promptId: string,
      answer: string,
    ): Promise<unknown> {
      return gateway.request("clarify.respond", {
        session_id: sessionId,
        execution_generation: executionGeneration,
        prompt_id: promptId,
        answer,
      });
    },

    /** REST: session details / patch / delete / messages (proxied). */
    getRest(sessionId: string): Promise<RestSession> {
      return rest(`/api/sessions/${encodeURIComponent(sessionId)}`) as Promise<RestSession>;
    },
    patchRest(
      sessionId: string,
      patch: { title?: string; hidden?: boolean; archived?: boolean; pinned?: boolean },
    ): Promise<RestSession> {
      return bffFetch<RestSession>(`/bff/gateway/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        body: patch,
      });
    },
    deleteRest(sessionId: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/gateway/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      });
    },
    messagesRest(sessionId: string): Promise<unknown> {
      return bffFetch<unknown>(
        `/bff/gateway/api/sessions/${encodeURIComponent(sessionId)}/messages`,
      );
    },
  };
}

export type SessionsApi = ReturnType<typeof createSessionsApi>;
