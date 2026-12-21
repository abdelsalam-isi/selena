// API smoke — read-only calls against the TEST gateway through the BFF.
// No model turns, no writes to the gateway, no session creation on any
// gateway. Two modes:
//  - LIVE (test gateway reachable on GATEWAY_URL, default http://127.0.0.1:9120):
//    real calls, real data. Requires API_SERVER_KEY in the BFF environment.
//  - STUB (always runs): the same BFF code paths against a stub upstream,
//    proving the proxy wiring even while the test gateway is down.
//
// 2026-11-05 status: the test gateway was stopped by an external SIGTERM at
// 14:59:11 UTC (clean exit, pid 9253) and this worker must not restart it,
// so the LIVE suite is expected to SKIP until the gateway is back and the
// BFF is started with the gateway's API_SERVER_KEY. A skip is recorded, not
// a pass — see the `live gateway unavailable` test below.

import { createServer as createHttpServer } from "node:http";
import type { AddressInfo, Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBffServer } from "../server/index.ts";
import { gatewayStatus } from "../server/gatewayProxy.ts";
import { ProfilesStore } from "../server/profilesStore.ts";
import type { BffConfig } from "../server/config.ts";

const GATEWAY_URL = process.env.GATEWAY_URL ?? "http://127.0.0.1:9120";
const LIVE_KEY_PRESENT = Boolean(process.env.API_SERVER_KEY);

async function probeGateway(): Promise<boolean> {
  const status = await gatewayStatus({ gatewayUrl: GATEWAY_URL } as BffConfig);
  return status.reachable;
}

let live = false;
let liveSkippedReason = "";

// Top-level probe (runs before collection): describe.skipIf is evaluated at
// collection time, so liveness must be known before the suites are defined.
{
  const reachable = await probeGateway();
  live = reachable && LIVE_KEY_PRESENT;
  if (!live) {
    liveSkippedReason = reachable
      ? "gateway reachable but API_SERVER_KEY is not in this process env (BFF cannot authenticate)"
      : "test gateway unreachable on " + GATEWAY_URL;
  }
}

// ---------------------------------------------------------------------------
// LIVE suite (skipped while the test gateway is down — recorded, not hidden)
// ---------------------------------------------------------------------------

describe("live gateway smoke (read-only, through the BFF)", () => {
  it("records why the live suite is skipped when the gateway is down", () => {
    if (live) {
      expect(live).toBe(true);
      return;
    }
    expect(liveSkippedReason.length).toBeGreaterThan(0);
    console.warn(`LIVE SMOKE SKIPPED: ${liveSkippedReason}`);
  });
});

// The live cases below can only run with a live gateway + key; they are
// written out explicitly so the runbook is exact when the gateway returns.
describe.skipIf(!live)("live gateway smoke — real calls", () => {
  let bff: Server;
  let bffPort: number;
  let store: ProfilesStore;
  let cookie = "";
  let profileId = "";

  beforeAll(async () => {
    const config: BffConfig = {
      gatewayUrl: GATEWAY_URL,
      gatewayApiKey: process.env.API_SERVER_KEY as string,
      gatewaySessionToken: process.env.GATEWAY_SESSION_TOKEN ?? "",
      gatewayHome: process.env.GATEWAY_HOME ?? "",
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
    const register = await fetch(`http://127.0.0.1:${bffPort}/bff/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user@example.com", password: "REDACTED_EXAMPLE" }),
    });
    expect(register.status).toBe(201);
    cookie = (register.headers.get("set-cookie") ?? "").split(";")[0];
    const created = await fetch(`http://127.0.0.1:${bffPort}/bff/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Smoke",
        color: "#DDB33F",
        hermesProfile: "default",
        soulMd: null,
      }),
    });
    expect(created.status).toBe(201);
    profileId = ((await created.json()) as { id: string }).id;
  }, 30_000);

  afterAll(() => {
    bff.close();
    store.close();
  });

  it("unauthenticated REST through the BFF returns 401", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/api/sessions`, {
      headers: { "X-Bff-Profile": profileId },
    });
    expect(response.status).toBe(401);
  });

  it("authenticated read-only GET /api/sessions returns real gateway data", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/api/sessions`, {
      headers: { Cookie: cookie, "X-Bff-Profile": profileId },
    });
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it("authenticated GET /v1/capabilities returns the gateway capability flags", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/v1/capabilities`, {
      headers: { Cookie: cookie, "X-Bff-Profile": profileId },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.object).toBe("hermes.api_server.capabilities");
  });
});

// ---------------------------------------------------------------------------
// STUB suite (always runs): same BFF code paths, stub upstream
// ---------------------------------------------------------------------------

describe("stub gateway smoke (same BFF paths, always runs)", () => {
  let stub: Server;
  let stubPort: number;
  let bff: Server;
  let bffPort: number;
  let store: ProfilesStore;
  let cookie = "";
  let profileId = "";

  beforeAll(async () => {
    stub = createHttpServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === "/v1/capabilities") {
        send(200, { object: "hermes.api_server.capabilities", admin_config_rw: false });
        return;
      }
      const match = /^\/p\/([^/]+)\/api\/sessions$/.exec(url.pathname);
      if (match && req.method === "GET") {
        if (req.headers.authorization !== "Bearer stub-key") {
          send(401, {
            error: {
              message: "Invalid gateway API key (API_SERVER_KEY)",
              type: "gateway_auth_error",
            },
          });
          return;
        }
        send(200, [{ id: "stub-session", profile: match[1] }]);
        return;
      }
      send(404, { error: "not found" });
    });
    await new Promise<void>((resolve) => {
      stub.listen(0, "127.0.0.1", () => {
        stubPort = (stub.address() as AddressInfo).port;
        resolve();
      });
    });
    const config: BffConfig = {
      gatewayUrl: `http://127.0.0.1:${stubPort}`,
      gatewayApiKey: "stub-key",
      gatewaySessionToken: "",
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
    const register = await fetch(`http://127.0.0.1:${bffPort}/bff/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user@example.com", password: "REDACTED_EXAMPLE" }),
    });
    expect(register.status).toBe(201);
    cookie = (register.headers.get("set-cookie") ?? "").split(";")[0];
    const created = await fetch(`http://127.0.0.1:${bffPort}/bff/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Stub",
        color: "#DDB33F",
        hermesProfile: "stub-profile",
        soulMd: null,
      }),
    });
    expect(created.status).toBe(201);
    profileId = ((await created.json()) as { id: string }).id;
  }, 20_000);

  afterAll(() => {
    bff.close();
    stub.close();
    store.close();
  });

  it("unauthenticated REST through the BFF returns 401", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/api/sessions`, {
      headers: { "X-Bff-Profile": profileId },
    });
    expect(response.status).toBe(401);
  });

  it("authenticated read-only GET /api/sessions returns upstream data", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/api/sessions`, {
      headers: { Cookie: cookie, "X-Bff-Profile": profileId },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { profile: string }[];
    expect(body).toHaveLength(1);
    expect(body[0].profile).toBe("stub-profile");
  });

  it("the gateway key never appears in any BFF response", async () => {
    const response = await fetch(`http://127.0.0.1:${bffPort}/bff/gateway/api/sessions`, {
      headers: { Cookie: cookie, "X-Bff-Profile": profileId },
    });
    const text = await response.text();
    expect(text).not.toContain("stub-key");
    const health = await fetch(`http://127.0.0.1:${bffPort}/bff/health`);
    expect(await health.text()).not.toContain("stub-key");
  });
});
