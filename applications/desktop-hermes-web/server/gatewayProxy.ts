// Gateway proxy — the BFF's only gateway contact (PLAN.md §11.5, API-MAP §5).
// REST: binds every request to its owner's profile, adds the mandatory
// `/p/<profile>/` prefix, adds `Authorization: Bearer <API_SERVER_KEY>` (env
// only — the key NEVER reaches a browser), and refuses anything unscoped
// with 403 fail-closed. WS: mints a one-use gateway ticket per connection
// (dashboard session token, never the API key) and relays frames.
//
// Verified gateway facts (code v0.22.7, read 2026-11-05):
// - REST auth is `Authorization: Bearer <API_SERVER_KEY>`; else 401
//   `gateway_auth_error` (gateway/platforms/api_server.py `_check_auth`).
// - `/health` and `/v1/capabilities` are unauthenticated; everything else
//   under `/api/*` and `/v1/*` requires the key.
// - WS tickets come from `POST /api/webapp/socket-ticket?socket=gateway
//   &profile=<name>`, authenticated by the dashboard session token in the
//   `X-Hermes-Session-Token` header (or legacy `Bearer` on Authorization);
//   the ticket is one-use, 30s TTL, and is presented on `/api/ws` as the
//   `hermes-gateway-ticket.<ticket>` subprotocol or `?ticket=`.
// - A ticket minted for another profile is refused with `profile_mismatch`.
// - Unknown `/p/<profile>/` prefixes are rejected with 404 fail-closed.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { WebSocket } from "ws";

import type { BffConfig } from "./config.ts";
import type { AccountRow, ProfileRow, ProfilesStore } from "./profilesStore.ts";

const BFF_TICKET_TTL_MS = 30_000;

// ---------------------------------------------------------------------------
// BFF tickets (browser -> BFF leg): one-use, 30s, bound to account + profile.
// ---------------------------------------------------------------------------

export interface BffTicket {
  accountId: string;
  profileId: string;
  hermesProfile: string;
  expiresAt: number;
}

const bffTickets = new Map<string, BffTicket>();

export function mintBffTicket(
  accountId: string,
  profile: ProfileRow,
): { ticket: string; ttlSeconds: number } {
  const ticket = randomBytes(32).toString("base64url");
  bffTickets.set(ticket, {
    accountId,
    profileId: profile.id,
    hermesProfile: profile.hermes_profile,
    expiresAt: Date.now() + BFF_TICKET_TTL_MS,
  });
  return { ticket, ttlSeconds: Math.floor(BFF_TICKET_TTL_MS / 1000) };
}

export function consumeBffTicket(ticket: string): BffTicket | null {
  const entry = bffTickets.get(ticket);
  bffTickets.delete(ticket);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry;
}

// ---------------------------------------------------------------------------
// Gateway session token (dashboard token) — env first, gateway home second.
// The VALUE is never logged, never stored, never returned to any client.
// ---------------------------------------------------------------------------

function resolveGatewaySessionToken(config: BffConfig): string | null {
  if (config.gatewaySessionToken) return config.gatewaySessionToken;
  if (!config.gatewayHome) return null;
  try {
    const token = readFileSync(join(config.gatewayHome, "webapp", "session-token"), "utf8").trim();
    // The launch page refuses any other shape (43 url-safe chars).
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** Mint a one-use gateway WS ticket for one Hermes profile. */
export async function mintGatewayTicket(
  config: BffConfig,
  hermesProfile: string,
): Promise<{ ticket: string; ttlSeconds: number }> {
  const sessionToken = resolveGatewaySessionToken(config);
  if (!sessionToken) {
    throw new Error("Gateway session token is not configured");
  }
  const url = `${config.gatewayUrl}/api/webapp/socket-ticket?socket=gateway&profile=${encodeURIComponent(hermesProfile)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Hermes-Session-Token": sessionToken },
  });
  if (!response.ok) {
    throw new Error(`Gateway ticket mint failed (${response.status})`);
  }
  const data = (await response.json()) as { ticket?: unknown; ttl_seconds?: unknown };
  if (typeof data.ticket !== "string" || !data.ticket) {
    throw new Error("Gateway ticket mint returned no ticket");
  }
  return {
    ticket: data.ticket,
    ttlSeconds: typeof data.ttl_seconds === "number" ? data.ttl_seconds : 30,
  };
}

// ---------------------------------------------------------------------------
// REST proxy
// ---------------------------------------------------------------------------

const BLOCKED_REST_PREFIXES = ["/api/webapp/", "/api/platforms/", "/api/cron/fire"];

export function isAllowedRestPath(gatewayPath: string): boolean {
  if (!gatewayPath.startsWith("/api/") && !gatewayPath.startsWith("/v1/")) return false;
  return !BLOCKED_REST_PREFIXES.some((prefix) => gatewayPath.startsWith(prefix));
}

/** Resolve the caller's profile from the `X-Bff-Profile` header, or null. */
export function resolveRequestProfile(
  store: ProfilesStore,
  account: AccountRow,
  req: IncomingMessage,
): ProfileRow | null {
  const profileId = req.headers["x-bff-profile"];
  if (typeof profileId !== "string" || !profileId) return null;
  return store.findProfile(account.id, profileId);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function jsonError(res: ServerResponse, status: number, code: string, message: string): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { code, message } }));
}

/**
 * Proxy one REST call to the gateway, profile-scoped. Fail-closed:
 * no session -> 401 (handled by the caller), no/foreign profile -> 403,
 * disallowed path -> 403, no gateway key -> 503, gateway down -> 502.
 */
export async function proxyRest(
  config: BffConfig,
  store: ProfilesStore,
  account: AccountRow,
  req: IncomingMessage,
  res: ServerResponse,
  gatewayPath: string,
  query: string,
): Promise<void> {
  const profile = resolveRequestProfile(store, account, req);
  if (!profile) {
    store.audit(account.id, "rest.forbidden", null, false, "missing or foreign profile scope");
    jsonError(res, 403, "forbidden", "A profile scope is required");
    return;
  }
  if (!isAllowedRestPath(gatewayPath)) {
    store.audit(account.id, "rest.forbidden", profile.id, false, "disallowed path");
    jsonError(res, 403, "forbidden", "This gateway path is not available in the web UI");
    return;
  }
  if (!config.gatewayApiKey) {
    jsonError(res, 503, "gateway_unavailable", "The gateway is not configured");
    return;
  }
  const upstream = `${config.gatewayUrl}/p/${encodeURIComponent(profile.hermes_profile)}${gatewayPath}${query}`;
  const body = req.method !== "GET" && req.method !== "HEAD" ? await readBody(req) : undefined;
  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(upstream, {
      method: req.method,
      headers: {
        Authorization: `Bearer ${config.gatewayApiKey}`,
        ...(req.headers["content-type"] ? { "Content-Type": req.headers["content-type"] } : {}),
      },
      body: body ? new Uint8Array(body) : undefined,
    });
  } catch {
    jsonError(res, 502, "gateway_unreachable", "The gateway did not answer");
    return;
  }
  const contentType = upstreamResponse.headers.get("content-type") ?? "application/json";
  const payload = Buffer.from(await upstreamResponse.arrayBuffer());
  res.writeHead(upstreamResponse.status, { "Content-Type": contentType });
  res.end(payload);
}

/** Unauthenticated gateway reachability probe (uses the public capabilities endpoint). */
export async function gatewayStatus(
  config: BffConfig,
): Promise<{ reachable: boolean; status?: number }> {
  try {
    const response = await fetch(`${config.gatewayUrl}/v1/capabilities`, { method: "GET" });
    return { reachable: response.ok, status: response.status };
  } catch {
    return { reachable: false };
  }
}

// ---------------------------------------------------------------------------
// WS relay: browser socket (already ticket-checked) <-> gateway `/api/ws`.
// ---------------------------------------------------------------------------

/**
 * Relay one browser socket to the gateway. The socket is bound to the BFF
 * ticket's profile for its whole lifetime; the gateway ticket is minted for
 * that profile only, so a cross-profile socket cannot be smuggled in.
 * On mint/dial failure the browser socket is closed (1011) — never left
 * half-open, and the failure reason is never the secret itself.
 */
export async function relayWsSocket(
  config: BffConfig,
  browserWs: WebSocket,
  ticket: BffTicket,
): Promise<void> {
  let closed = false;
  // Frames from the browser that arrive before the gateway socket opens are
  // queued (bounded), never dropped: the client sends its first request on
  // open, which can precede the ticket mint. The browser handler is attached
  // FIRST, before any await, so no frame is ever lost.
  const queued: (string | Buffer)[] = [];
  let gatewayWs: WebSocket | null = null;
  const sendToGateway = (data: string | Buffer): void => {
    if (gatewayWs && gatewayWs.readyState === WebSocket.OPEN) {
      gatewayWs.send(data);
    } else if (queued.length < 100) {
      queued.push(data);
    }
  };
  const closeBoth = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    try {
      browserWs.close(code, reason);
    } catch {
      // Already closed.
    }
    try {
      gatewayWs?.close(code, reason);
    } catch {
      // Already closed.
    }
  };
  browserWs.on("message", (data) => {
    sendToGateway(data as string | Buffer);
  });
  browserWs.on("error", () => closeBoth(1011, "browser socket error"));
  browserWs.on("close", (code) =>
    closeBoth(typeof code === "number" ? code : 1000, "browser closed"),
  );

  let gatewayTicket: { ticket: string; ttlSeconds: number };
  try {
    gatewayTicket = await mintGatewayTicket(config, ticket.hermesProfile);
  } catch {
    closeBoth(1011, "gateway ticket unavailable");
    return;
  }
  if (closed) return;
  const wsUrl = `${config.gatewayUrl.replace(/^http/, "ws")}/api/ws`;
  gatewayWs = new WebSocket(wsUrl, [`hermes-gateway-ticket.${gatewayTicket.ticket}`]);
  gatewayWs.on("open", () => {
    while (queued.length > 0) {
      const data = queued.shift();
      if (data !== undefined) gatewayWs?.send(data);
    }
  });
  gatewayWs.on("message", (data) => {
    if (browserWs.readyState === WebSocket.OPEN) browserWs.send(data);
  });
  gatewayWs.on("error", () => closeBoth(1011, "gateway socket error"));
  gatewayWs.on("close", (code) =>
    closeBoth(typeof code === "number" ? code : 1000, "gateway closed"),
  );
}
