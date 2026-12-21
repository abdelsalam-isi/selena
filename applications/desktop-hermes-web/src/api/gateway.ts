// Gateway client — the ONLY module that may talk to the backend (PLAN.md §3).
// Browser -> BFF WebSocket relay -> Hermes gateway `/api/ws` (JSON-RPC).
// The browser NEVER holds the gateway key and NEVER dials the gateway: it
// mints a one-use BFF ticket (bound to its account + profile), opens the BFF
// socket with it, and the BFF mints the gateway ticket server-side and relays
// frames. See docs/API-MAP.md §0/§5 and server/gatewayProxy.ts.
//
// Signature verification status (gateway code v0.22.7, read 2026-11-05):
//   VERIFIED  — name + exact param set read from the handler code.
//   PARTIAL   — name verified; some params/returns read, the rest not.
//   UNVERIFIED — name only (from the handlers dict); params not proven.
// Never build a user-facing promise on an UNVERIFIED signature.

import { bffFetch } from "./http";
import type { GatewayEventFrame } from "./types";

export type GatewayConnection = "unconnected" | "connecting" | "connected" | "error";

export type SignatureStatus = "verified" | "partial" | "unverified";

/** Method -> signature verification status, from the gateway code read. */
export const METHOD_SIGNATURES: Readonly<Record<string, SignatureStatus>> = {
  // Sessions / prompts — param sets read from gateway/session_controls.py.
  "session.create": "partial",
  "session.list": "verified",
  "session.info": "verified",
  "session.resume": "partial",
  "session.detach": "unverified",
  "session.mutate": "unverified",
  "session.interrupt": "verified",
  "session.events.since": "verified",
  "prompt.submit": "verified",
  "prompt.receipt": "verified",
  "prompt.cancel": "verified",
  "prompt.resolve_unknown": "verified",
  "approval.respond": "verified",
  "clarify.respond": "verified",
  // Bots — names verified; roster/reply param fields partially read.
  "bot_relay.deliver": "unverified",
  "bot_relay.settle": "unverified",
  "bot_relay.roster.sync": "partial",
  "bot_relay.outbox.drain": "unverified",
  "bot_relay.reply": "partial",
  "a2a.forward": "unverified",
  // Cron — delegated to gateway/session_cron.py `rpc()`; params not proven.
  "cron.submit": "unverified",
  "cron.status": "unverified",
  "cron.cancel": "unverified",
  "cron.recover": "unverified",
  // Subagents / workers — names verified only.
  "worker.register": "unverified",
  "worker.adopt": "unverified",
  "worker.persist": "unverified",
  "subagent.list": "unverified",
  "subagent.steer": "unverified",
  "subagent.interrupt": "unverified",
  "subagent.tail": "unverified",
  // Setup / discovery / commands — names verified only.
  "setup.status": "unverified",
  "setup.runtime_check": "unverified",
  "runtime.describe": "partial",
  "commands.catalog": "unverified",
  "complete.slash": "unverified",
  "slash.exec": "verified",
  "command.dispatch": "verified",
  "command.observe": "unverified",
  "config.get": "partial",
  "model.options": "unverified",
  "shell.exec": "verified",
  "session.export": "unverified",
  "session.save": "unverified",
  "session.history": "unverified",
  "session.context_breakdown": "unverified",
  "rollback.list": "unverified",
  "rollback.diff": "unverified",
  "rollback.restore": "unverified",
  "rollback.session_diff": "unverified",
  "reload.env": "unverified",
  "reload.mcp": "unverified",
  "skills.reload": "unverified",
  "delegation.pause": "unverified",
  pause_delegation: "unverified",
  "prompt.background": "unverified",
  "prompt.btw": "unverified",
  "preview.restart": "unverified",
  "image.attach_bytes": "unverified",
  complete_path: "unverified",
  "llm.oneshot": "unverified",
  "process.list": "unverified",
  "process.kill": "unverified",
  "process.stop": "unverified",
  "tools.show": "unverified",
  "file.attach": "unverified",
  "approval.pending": "unverified",
  "approval.received": "unverified",
  "plugins.list": "unverified",
  "kanban.run": "unverified",
  "session.steer": "unverified",
  "session.redirect": "unverified",
  ping: "verified",
};

export interface GatewayClientConfig {
  /** BFF base URL (same origin in production). Never a gateway key. */
  bffBaseUrl: string;
}

export interface GatewayStatus {
  connection: GatewayConnection;
  profileId: string | null;
  version: string | null;
}

export class GatewayError extends Error {
  readonly code?: number | string;

  constructor(message: string, code?: number | string) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type EventHandler = (frame: GatewayEventFrame) => void;
type StatusHandler = (status: GatewayConnection) => void;

const REQUEST_TIMEOUT_MS = 30_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const MAX_RECONNECT_ATTEMPTS = 5;

/**
 * One JSON-RPC client over the BFF relay socket. One instance per profile:
 * the socket is bound to exactly one profile for its whole lifetime, so a
 * profile switch always disconnects and reconnects (never reuses a socket).
 */
export class GatewayClient {
  readonly config: GatewayClientConfig;
  private socket: WebSocket | null = null;
  private status: GatewayConnection = "unconnected";
  private profileId: string | null = null;
  private version: string | null = null;
  private pending = new Map<string, PendingRequest>();
  private eventHandlers = new Map<string, Set<EventHandler>>();
  private statusHandlers = new Set<StatusHandler>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;

  constructor(config: GatewayClientConfig) {
    this.config = config;
  }

  getStatus(): GatewayStatus {
    return { connection: this.status, profileId: this.profileId, version: this.version };
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  /** Subscribe to a server-pushed event method (frames without an `id`). */
  onEvent(method: string, handler: EventHandler): () => void {
    let set = this.eventHandlers.get(method);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(method, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  }

  private setStatus(next: GatewayConnection): void {
    if (this.status === next) return;
    this.status = next;
    for (const handler of this.statusHandlers) handler(next);
  }

  /** Connect (or reconnect) the relay socket for one profile. */
  async connect(profileId: string): Promise<void> {
    this.disconnect();
    this.closedByUser = false;
    this.profileId = profileId;
    this.reconnectAttempts = 0;
    await this.dial();
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Socket already closed; nothing to do.
      }
      this.socket = null;
    }
    this.rejectAllPending(new GatewayError("Disconnected"));
    this.setStatus("unconnected");
  }

  /** JSON-RPC request. Rejects on gateway error, timeout, or disconnect. */
  request<T>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new GatewayError("Not connected to the gateway"));
    }
    const id = crypto.randomUUID();
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} });
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new GatewayError(`Request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value: unknown) => resolve(value as T),
        reject,
        timer,
      });
      this.socket?.send(payload);
    });
  }

  /** Fire-and-forget JSON-RPC notification (no `id`, no reply expected). */
  notify(method: string, params?: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ jsonrpc: "2.0", method, params: params ?? {} }));
  }

  private async dial(): Promise<void> {
    const profileId = this.profileId;
    if (!profileId) {
      this.setStatus("error");
      return;
    }
    this.setStatus("connecting");
    let ticket: string;
    try {
      const minted = await bffFetch<{ ticket: string; ttlSeconds: number }>("/bff/ws-ticket", {
        method: "POST",
        body: { profileId },
      });
      ticket = minted.ticket;
    } catch (error) {
      this.setStatus("error");
      this.scheduleReconnect(error instanceof Error ? error : new Error("Ticket mint failed"));
      return;
    }
    const wsBase = this.config.bffBaseUrl.replace(/^http/, "ws");
    const url = `${wsBase}/bff/ws?ticket=${encodeURIComponent(ticket)}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setStatus("error");
      this.scheduleReconnect(new Error("WebSocket open failed"));
      return;
    }
    this.socket = socket;
    socket.addEventListener("open", () => {
      this.reconnectAttempts = 0;
      this.setStatus("connected");
      void this.request<{ version?: string }>("runtime.describe")
        .then((info) => {
          this.version = info.version ?? null;
        })
        .catch(() => {
          // Version is informational only; a failed describe must not drop the socket.
        });
    });
    socket.addEventListener("message", (event) => {
      this.handleMessage(event.data);
    });
    socket.addEventListener("error", () => {
      this.setStatus("error");
    });
    socket.addEventListener("close", () => {
      if (this.socket === socket) this.socket = null;
      this.rejectAllPending(new GatewayError("Connection closed"));
      if (this.closedByUser) {
        this.setStatus("unconnected");
        return;
      }
      this.setStatus("error");
      this.scheduleReconnect(new Error("Connection closed"));
    });
  }

  private scheduleReconnect(cause: Error): void {
    if (this.closedByUser || this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.setStatus("error");
      return;
    }
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      void this.dial().catch(() => {
        this.scheduleReconnect(cause);
      });
    }, delay);
  }

  private rejectAllPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== "string") return;
    let frame: unknown;
    try {
      frame = JSON.parse(data) as unknown;
    } catch {
      return;
    }
    if (!frame || typeof frame !== "object") return;
    const record = frame as Record<string, unknown>;
    if (typeof record.id === "string" && this.pending.has(record.id)) {
      const pending = this.pending.get(record.id);
      if (!pending) return;
      this.pending.delete(record.id);
      clearTimeout(pending.timer);
      if (record.error && typeof record.error === "object") {
        const err = record.error as { code?: number; message?: string };
        pending.reject(new GatewayError(err.message ?? "Gateway error", err.code));
      } else {
        pending.resolve(record.result);
      }
      return;
    }
    // Server-pushed event (no `id`): distribute to subscribers by method.
    if (typeof record.method === "string") {
      const handlers = this.eventHandlers.get(record.method);
      if (handlers) {
        const eventFrame = record as unknown as GatewayEventFrame;
        for (const handler of handlers) handler(eventFrame);
      }
    }
  }
}

/** Create a client bound to the BFF on the same origin. */
export function createGatewayClient(config: GatewayClientConfig): GatewayClient {
  return new GatewayClient(config);
}

export type GatewayClientInstance = GatewayClient;
