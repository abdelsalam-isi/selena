// Isolation proof (PLAN.md §11.6) — two test profiles "a" and "b".
// Runs against the real BFF code with a STUB upstream gateway (no live
// gateway needed): the stub enforces the gateway key, answers profile-scoped
// REST, mints socket tickets, and serves a fake `/api/ws`.
// Live-gateway smoke lives in tests/api-smoke.test.ts (skipped while the
// test gateway is down — see that file).

import { createServer as createHttpServer } from "node:http";
import type { AddressInfo, Server } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBffServer } from "../server/index.ts";
import { ProfilesStore } from "../server/profilesStore.ts";
import { consumeBffTicket, mintBffTicket } from "../server/gatewayProxy.ts";
import {
  isOwnProfile,
  IsolationError,
  requireOwnScope,
  requireScope,
} from "../src/profiles/IsolationGuard.ts";
import { scopedRestPath } from "../src/profiles/ProfileScope.ts";
import type { BffConfig } from "../server/config.ts";

const TEST_KEY = "test-gateway-key";
const TEST_SESSION_TOKEN = "test-session-token";

interface StubState {
  server: Server;
  port: number;
  ticketProfiles: string[];
  wsSubprotocols: string[];
}

/** Minimal stub gateway: key-checked REST + ticket mint + fake /api/ws. */
function startStubGateway(): Promise<StubState> {
  const state: StubState = {
    server: null as unknown as Server,
    port: 0,
    ticketProfiles: [],
    wsSubprotocols: [],
  };
  const wss = new WebSocketServer({ noServer: true });
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/webapp/socket-ticket" && req.method === "POST") {
      if (req.headers["x-hermes-session-token"] !== TEST_SESSION_TOKEN) {
        send(401, { error: "Unauthorized" });
        return;
      }
      const profile = url.searchParams.get("profile") ?? "";
      state.ticketProfiles.push(profile);
      send(200, { ticket: `stub-gateway-ticket-${profile}`, ttl_seconds: 30 });
      return;
    }
    if (url.pathname === "/v1/capabilities") {
      send(200, { object: "stub.capabilities", admin_config_rw: false });
      return;
    }
    const sessionMatch = /^\/p\/([^/]+)\/api\/sessions$/.exec(url.pathname);
    if (sessionMatch && req.method === "GET") {
      if (req.headers.authorization !== `Bearer ${TEST_KEY}`) {
        send(401, {
          error: {
            message: "Invalid gateway API key (API_SERVER_KEY)",
            type: "gateway_auth_error",
          },
        });
        return;
      }
      send(200, [{ id: "s1", profile: sessionMatch[1], title: "Stub session" }]);
      return;
    }
    send(404, { error: "not found" });
  });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/api/ws") {
      socket.destroy();
      return;
    }
    const protocols = (req.headers["sec-websocket-protocol"] ?? "").split(",").map((p) => p.trim());
    const ticketProtocol = protocols.find((p) => p.startsWith("hermes-gateway-ticket."));
    if (!ticketProtocol) {
      socket.destroy();
      return;
    }
    state.wsSubprotocols.push(ticketProtocol);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("message", (data) => {
        let frame: { id?: unknown; method?: string };
        try {
          frame = JSON.parse(data.toString()) as { id?: unknown; method?: string };
        } catch {
          return;
        }
        if (frame.method === "session.list") {
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.id,
              result: { sessions: [{ session_id: "stub-1", title: "Stub" }] },
            }),
          );
        } else {
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.id,
              error: { code: -32601, message: "Method not found" },
            }),
          );
        }
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      state.server = server;
      state.port = (server.address() as AddressInfo).port;
      resolve(state);
    });
  });
}

let stub: StubState;
let bff: Server;
let bffPort: number;
let store: ProfilesStore;

let cookieA = "";
let cookieB = "";
let profileAId = "";
let profileBId = "";

async function bffFetch(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const response = await fetch(`http://127.0.0.1:${bffPort}${path}`, init);
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = null;
  }
  return { status: response.status, body, headers: response.headers };
}

async function register(email: string): Promise<string> {
  const { status, body, headers } = await bffFetch("/bff/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "REDACTED_EXAMPLE" }),
  });
  expect(status).toBe(201);
  expect(body).toBeTruthy();
  const cookie = headers.get("set-cookie") ?? "";
  expect(cookie).toContain("bff_session=");
  expect(cookie).toContain("HttpOnly");
  return cookie.split(";")[0];
}

async function createProfile(cookie: string, name: string, hermesProfile: string): Promise<string> {
  const { status, body } = await bffFetch("/bff/profiles", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name, color: "#DDB33F", hermesProfile, soulMd: null }),
  });
  expect(status).toBe(201);
  return (body as { id: string }).id;
}

beforeAll(async () => {
  stub = await startStubGateway();
  const config: BffConfig = {
    gatewayUrl: `http://127.0.0.1:${stub.port}`,
    gatewayApiKey: TEST_KEY,
    gatewaySessionToken: TEST_SESSION_TOKEN,
    gatewayHome: "",
    port: 0,
    dbPath: ":memory:",
  };
  store = new ProfilesStore(":memory:");
  bff = createBffServer(config, store);
  await new Promise<void>((resolve) => {
    bff.listen(0, "127.0.0.1", () => {
      bffPort = (bff.address() as AddressInfo).port;
      resolve();
    });
  });
  cookieA = await register("user@example.com");
  cookieB = await register("user@example.com");
  profileAId = await createProfile(cookieA, "Profile A", "profile-a");
  profileBId = await createProfile(cookieB, "Profile B", "profile-b");
}, 20_000);

afterAll(() => {
  bff.close();
  stub.server.close();
  store.close();
});

describe("isolation: profile A vs profile B (PLAN.md §11.6)", () => {
  it("A lists sessions and sees only A's data", async () => {
    const { status, body } = await bffFetch("/bff/gateway/api/sessions", {
      headers: { Cookie: cookieA, "X-Bff-Profile": profileAId },
    });
    expect(status).toBe(200);
    const sessions = body as { profile: string }[];
    expect(sessions).toHaveLength(1);
    expect(sessions[0].profile).toBe("profile-a");
  });

  it("A requesting B's profile scope gets 403 (not 404, not 200)", async () => {
    const { status } = await bffFetch("/bff/gateway/api/sessions", {
      headers: { Cookie: cookieA, "X-Bff-Profile": profileBId },
    });
    expect(status).toBe(403);
  });

  it("a request without any profile scope gets 403", async () => {
    const { status } = await bffFetch("/bff/gateway/api/sessions", {
      headers: { Cookie: cookieA },
    });
    expect(status).toBe(403);
  });

  it("an unauthenticated request gets 401", async () => {
    const { status } = await bffFetch("/bff/gateway/api/sessions", {
      headers: { "X-Bff-Profile": profileAId },
    });
    expect(status).toBe(401);
  });

  it("A cannot see, patch or delete B's profile", async () => {
    const list = await bffFetch("/bff/profiles", { headers: { Cookie: cookieA } });
    const profiles = list.body as { id: string }[];
    expect(profiles.map((p) => p.id)).not.toContain(profileBId);
    const patch = await bffFetch(`/bff/profiles/${profileBId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ name: "Hijacked" }),
    });
    expect(patch.status).toBe(403);
    const del = await bffFetch(`/bff/profiles/${profileBId}`, {
      method: "DELETE",
      headers: { Cookie: cookieA },
    });
    expect(del.status).toBe(403);
  });

  it("disallowed gateway paths are refused (webapp tickets, platform ingress, cron fire)", async () => {
    for (const path of [
      "/bff/gateway/api/webapp/socket-ticket",
      "/bff/gateway/api/platforms/telegram/events",
      "/bff/gateway/api/cron/fire",
    ]) {
      const { status } = await bffFetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieA,
          "X-Bff-Profile": profileAId,
        },
        body: JSON.stringify({}),
      });
      expect(status).toBe(403);
    }
  });

  it("path traversal outside the profile root is refused", async () => {
    const { status } = await bffFetch("/bff/gateway/..%2f..%2fetc%2fpasswd", {
      headers: { Cookie: cookieA, "X-Bff-Profile": profileAId },
    });
    expect(status).toBe(403);
  });

  it("a WS ticket minted for B cannot be issued to A", async () => {
    const { status } = await bffFetch("/bff/ws-ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ profileId: profileBId }),
    });
    expect(status).toBe(403);
  });

  it("a BFF ticket is one-use and bound to its profile", async () => {
    const accountA = store.findAccountByEmail("user@example.com");
    if (!accountA) throw new Error("test setup failed");
    const profileA = store.findProfile(accountA.id, profileAId);
    if (!profileA) throw new Error("test setup failed");
    const { ticket } = mintBffTicket(accountA.id, profileA);
    const first = consumeBffTicket(ticket);
    expect(first).not.toBeNull();
    expect(first?.hermesProfile).toBe("profile-a");
    expect(consumeBffTicket(ticket)).toBeNull();
  });

  it("a full WS round trip stays inside A's profile (relay + gateway ticket)", async () => {
    const minted = await bffFetch("/bff/ws-ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ profileId: profileAId }),
    });
    expect(minted.status).toBe(200);
    const ticket = (minted.body as { ticket: string }).ticket;
    const ws = new WebSocket(
      `ws://127.0.0.1:${bffPort}/bff/ws?ticket=${encodeURIComponent(ticket)}`,
    );
    const reply = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS round trip timed out")), 10_000);
      ws.on("open", () => {
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "1",
            method: "session.list",
            params: { limit: 10 },
          }),
        );
      });
      ws.on("message", (data) => {
        clearTimeout(timer);
        resolve(JSON.parse(data.toString()) as unknown);
      });
      ws.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    ws.close();
    expect(
      (reply as { result?: { sessions?: { session_id: string }[] } }).result?.sessions?.[0]
        ?.session_id,
    ).toBe("stub-1");
    // The BFF minted the gateway ticket for profile-a only.
    expect(stub.ticketProfiles).toContain("profile-a");
    expect(stub.ticketProfiles).not.toContain("profile-b");
    expect(
      stub.wsSubprotocols.some((p) =>
        p.startsWith("hermes-gateway-ticket.stub-gateway-ticket-profile-a"),
      ),
    ).toBe(true);
  });

  it("a WS upgrade with a spent ticket is refused", async () => {
    const minted = await bffFetch("/bff/ws-ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ profileId: profileAId }),
    });
    const ticket = (minted.body as { ticket: string }).ticket;
    consumeBffTicket(ticket); // spend it out of band
    const ws = new WebSocket(
      `ws://127.0.0.1:${bffPort}/bff/ws?ticket=${encodeURIComponent(ticket)}`,
    );
    const outcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), 5_000);
      ws.on("open", () => {
        clearTimeout(timer);
        resolve("opened");
      });
      ws.on("error", () => {
        clearTimeout(timer);
        resolve("error");
      });
      ws.on("close", () => {
        clearTimeout(timer);
        resolve("closed");
      });
    });
    expect(outcome).not.toBe("opened");
  });

  it("a disallowed settings command is refused without touching the gateway", async () => {
    const { status } = await bffFetch("/bff/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({
        profileId: profileAId,
        sessionId: "s1",
        command: "config",
        arg: "set x",
      }),
    });
    expect(status).toBe(403);
  });
});

describe("IsolationGuard + ProfileScope (client-side fail-fast)", () => {
  it("refuses a request without a scope", () => {
    expect(() =>
      requireOwnScope({ requestedScope: null, currentProfileId: "a", label: "sessions" }),
    ).toThrow(IsolationError);
  });

  it("refuses a request for another profile", () => {
    expect(() =>
      requireOwnScope({
        requestedScope: { profileId: "b", hermesProfile: "profile-b" },
        currentProfileId: "a",
        label: "sessions",
      }),
    ).toThrow(IsolationError);
  });

  it("accepts a request for the current profile", () => {
    const scope = requireOwnScope({
      requestedScope: { profileId: "a", hermesProfile: "profile-a" },
      currentProfileId: "a",
      label: "sessions",
    });
    expect(scope.hermesProfile).toBe("profile-a");
    expect(requireScope(scope, "sessions").profileId).toBe("a");
    expect(isOwnProfile("a", "a")).toBe(true);
    expect(isOwnProfile("b", "a")).toBe(false);
    expect(isOwnProfile(null, "a")).toBe(false);
  });

  it("always prefixes REST paths with /p/<profile>/", () => {
    expect(scopedRestPath({ profileId: "a", hermesProfile: "profile-a" }, "/api/sessions")).toBe(
      "/p/profile-a/api/sessions",
    );
  });
});
