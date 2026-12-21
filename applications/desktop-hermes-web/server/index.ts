// BFF entrypoint — thin layer only (PLAN.md §11): auth + profile store +
// restricted gateway proxy + ticket minting + allowed settings writes.
// NO agent logic, NO model execution, NO gateway key in any browser response.
// Listens on loopback only (127.0.0.1). Run with `npm run bff:dev` (tsx).

import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { WebSocketServer } from "ws";

import {
  authenticate,
  clearSessionCookie,
  hashPassword,
  isValidEmail,
  isValidPassword,
  newSessionToken,
  setSessionCookie,
  verifyPassword,
  SESSION_TTL_MS,
} from "./auth.ts";
import type { BffConfig } from "./config.ts";
import { loadConfig } from "./config.ts";
import {
  consumeBffTicket,
  gatewayStatus,
  mintBffTicket,
  proxyRest,
  relayWsSocket,
} from "./gatewayProxy.ts";
import { ProfilesStore } from "./profilesStore.ts";
import type { ProfileRow } from "./profilesStore.ts";
import { applySettingViaSlash, isAllowedSettingCommand } from "./settingsWriter.ts";

const MAX_JSON_BODY = 1_000_000;
const HERMES_PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_PROFILE_COLOR = "#DDB33F";

// Simple per-IP rate limit for the auth routes (brute-force friction).
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function authRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 30;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_JSON_BODY) return null;
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function publicProfile(row: ProfileRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    hermesProfile: row.hermes_profile,
    soulMd: row.soul_md,
    createdAt: row.created_at,
  };
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? "unknown";
}

export function createBffServer(config: BffConfig, store: ProfilesStore): Server {
  const wss = new WebSocketServer({ noServer: true });

  const server = createHttpServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (error) {
      console.error("BFF request failed", error instanceof Error ? error.name : "unknown");
      if (!res.headersSent) sendError(res, 500, "internal", "Something went wrong");
    }
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    const method = req.method ?? "GET";

    // Public: liveness.
    if (path === "/bff/health" && method === "GET") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    // Public: gateway reachability (no auth, no secrets).
    if (path === "/bff/gateway-status" && method === "GET") {
      const status = await gatewayStatus(config);
      sendJson(res, 200, status);
      return;
    }

    // Auth routes.
    if (path === "/bff/auth/register" && method === "POST") {
      if (authRateLimited(clientIp(req))) {
        sendError(res, 429, "rate_limited", "Too many attempts, try again later");
        return;
      }
      const body = await readJsonBody(req);
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body?.password === "string" ? body.password : "";
      if (!isValidEmail(email) || !isValidPassword(password)) {
        sendError(
          res,
          400,
          "invalid_input",
          "A valid email and a password of at least 8 characters are required",
        );
        return;
      }
      if (store.findAccountByEmail(email)) {
        store.audit(null, "auth.register", null, false, "email already registered");
        sendError(res, 409, "email_taken", "This email is already registered");
        return;
      }
      const account = store.createAccount(email, await hashPassword(password));
      const token = newSessionToken();
      store.createSession(account.id, token, SESSION_TTL_MS);
      setSessionCookie(res, token);
      store.audit(account.id, "auth.register", null, true);
      sendJson(res, 201, { account: { email: account.email } });
      return;
    }

    if (path === "/bff/auth/login" && method === "POST") {
      if (authRateLimited(clientIp(req))) {
        sendError(res, 429, "rate_limited", "Too many attempts, try again later");
        return;
      }
      const body = await readJsonBody(req);
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body?.password === "string" ? body.password : "";
      const account = store.findAccountByEmail(email);
      const valid = account ? await verifyPassword(password, account.password_hash) : false;
      if (!account || !valid) {
        store.audit(account?.id ?? null, "auth.login", null, false, "invalid credentials");
        sendError(res, 401, "invalid_credentials", "Email or password is wrong");
        return;
      }
      const token = newSessionToken();
      store.createSession(account.id, token, SESSION_TTL_MS);
      setSessionCookie(res, token);
      store.audit(account.id, "auth.login", null, true);
      sendJson(res, 200, { account: { email: account.email } });
      return;
    }

    if (path === "/bff/auth/logout" && method === "POST") {
      const token = currentToken(req);
      if (token) store.deleteSession(token);
      clearSessionCookie(res);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (path === "/bff/auth/me" && method === "GET") {
      const account = authenticate(store, req);
      sendJson(res, 200, { account: account ? { email: account.email } : null });
      return;
    }

    // Everything below requires a session.
    const account = authenticate(store, req);
    if (!account) {
      sendError(res, 401, "unauthorized", "Sign in first");
      return;
    }

    // Profiles.
    if (path === "/bff/profiles" && method === "GET") {
      sendJson(res, 200, store.listProfiles(account.id).map(publicProfile));
      return;
    }

    if (path === "/bff/profiles" && method === "POST") {
      const body = await readJsonBody(req);
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const color = typeof body?.color === "string" ? body.color : DEFAULT_PROFILE_COLOR;
      const hermesProfile = typeof body?.hermesProfile === "string" ? body.hermesProfile : "";
      const soulMd = typeof body?.soulMd === "string" ? body.soulMd : null;
      if (
        !name ||
        name.length > 100 ||
        !COLOR_RE.test(color) ||
        !HERMES_PROFILE_RE.test(hermesProfile)
      ) {
        sendError(
          res,
          400,
          "invalid_input",
          "Name, color and a valid Hermes profile name are required",
        );
        return;
      }
      if (store.findProfileByHermes(account.id, hermesProfile)) {
        sendError(res, 409, "profile_taken", "This Hermes profile name is already used");
        return;
      }
      const profile = store.createProfile(account.id, { name, color, hermesProfile, soulMd });
      store.audit(account.id, "profile.create", profile.id, true);
      sendJson(res, 201, publicProfile(profile));
      return;
    }

    const profileMatch = /^\/bff\/profiles\/([^/]+)$/.exec(path);
    if (profileMatch) {
      const profileId = decodeURIComponent(profileMatch[1]);
      if (method === "PATCH") {
        const body = await readJsonBody(req);
        const patch: Partial<Pick<ProfileRow, "name" | "color" | "soul_md">> = {};
        if (typeof body?.name === "string") {
          if (!body.name.trim() || body.name.length > 100) {
            sendError(res, 400, "invalid_input", "Invalid profile name");
            return;
          }
          patch.name = body.name.trim();
        }
        if (typeof body?.color === "string") {
          if (!COLOR_RE.test(body.color)) {
            sendError(res, 400, "invalid_input", "Invalid profile color");
            return;
          }
          patch.color = body.color;
        }
        if (body?.soulMd !== undefined) {
          patch.soul_md = typeof body.soulMd === "string" ? body.soulMd : null;
        }
        const updated = store.updateProfile(account.id, profileId, patch);
        if (!updated) {
          store.audit(account.id, "profile.update", profileId, false, "not owned");
          sendError(res, 403, "forbidden", "This profile is not yours");
          return;
        }
        sendJson(res, 200, publicProfile(updated));
        return;
      }
      if (method === "DELETE") {
        const deleted = store.deleteProfile(account.id, profileId);
        if (!deleted) {
          store.audit(account.id, "profile.delete", profileId, false, "not owned");
          sendError(res, 403, "forbidden", "This profile is not yours");
          return;
        }
        store.audit(account.id, "profile.delete", profileId, true);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // One-use BFF ticket for the browser WS leg (bound to account + profile).
    if (path === "/bff/ws-ticket" && method === "POST") {
      const body = await readJsonBody(req);
      const profileId = typeof body?.profileId === "string" ? body.profileId : "";
      const profile = profileId ? store.findProfile(account.id, profileId) : null;
      if (!profile) {
        store.audit(account.id, "ws-ticket.forbidden", profileId || null, false, "not owned");
        sendError(res, 403, "forbidden", "This profile is not yours");
        return;
      }
      sendJson(res, 200, mintBffTicket(account.id, profile));
      return;
    }

    // Allowed settings writes via `/` commands.
    if (path === "/bff/settings" && method === "POST") {
      const body = await readJsonBody(req);
      const profileId = typeof body?.profileId === "string" ? body.profileId : "";
      const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
      const command = typeof body?.command === "string" ? body.command : "";
      const arg = typeof body?.arg === "string" ? body.arg : "";
      const profile = profileId ? store.findProfile(account.id, profileId) : null;
      if (!profile || !sessionId) {
        sendError(res, 403, "forbidden", "A profile scope and a session are required");
        return;
      }
      if (!isAllowedSettingCommand(command)) {
        sendError(res, 403, "forbidden", "This setting cannot be changed from the web UI");
        return;
      }
      const result = await applySettingViaSlash(config, profile, sessionId, command, arg);
      if (!result.ok) {
        sendError(res, 502, "gateway_error", "The gateway did not apply the setting");
        return;
      }
      sendJson(res, 200, { ok: true, result: result.result ?? null });
      return;
    }

    // Restricted gateway REST proxy.
    if (path.startsWith("/bff/gateway/")) {
      const gatewayPath = path.slice("/bff/gateway".length);
      await proxyRest(config, store, account, req, res, gatewayPath, url.search);
      return;
    }

    sendError(res, 404, "not_found", "Unknown route");
  }

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/bff/ws") {
      socket.destroy();
      return;
    }
    const ticket = url.searchParams.get("ticket") ?? "";
    const entry = consumeBffTicket(ticket);
    if (!entry) {
      socket.destroy();
      return;
    }
    const account = store.findAccountById(entry.accountId);
    const profile = account ? store.findProfile(account.id, entry.profileId) : null;
    if (!account || !profile) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (browserWs) => {
      void relayWsSocket(config, browserWs, entry);
    });
  });

  return server;
}

function currentToken(req: IncomingMessage): string | null {
  const cookie = req.headers.cookie;
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "bff_session") return decodeURIComponent(rest.join("="));
  }
  return null;
}

function main(): void {
  const config = loadConfig();
  const store = new ProfilesStore(config.dbPath);
  const server = createBffServer(config, store);
  server.listen(config.port, "127.0.0.1", () => {
    console.error(`BFF listening on 127.0.0.1:${config.port} (gateway ${config.gatewayUrl})`);
  });
}

const isMain =
  process.argv[1]?.endsWith("server/index.ts") || process.argv[1]?.endsWith("server/index.js");
if (isMain) main();
