// P0-GATE-HUB — Regression test: the Hub All + skills tabs must NEVER
// depend on the catalog service's /summary endpoint.
//
// Background (see p0-gate-proposals/hub/diagnosis.md): /summary is the
// only catalog endpoint that triggers the Hermes registry export
// subprocess (30-minute cache, up to 120 s server-side). A live probe
// caught it blocking 14.842 s during a refresh window — longer than
// Selena's 10 s fetch timeout — so the All and skills tabs failed
// with an honest 502 while /plugins, /mcp and /skills?q= answered in
// milliseconds. The fix derives every count from those fast endpoints.
//
// What this test proves (bun test, no DB, no Hermes, no live server):
//   (1) kind=all and kind=skills (no query) return 200 with the true
//       counts when /summary NEVER responds, in under 5 s.
//   (2) The stub catalog service is never even asked for /summary.
//   (3) Role filtering is preserved: normal users see only enabled
//       plugins / unflagged MCP servers and receive NO raw fields
//       (dir/version/source/raw tool names); admins see everything.
//   (4) A genuine fast-endpoint outage still fail-closes with 502
//       and no counts — never fake data, never an empty list passed
//       off as a result.
//
// How the stub works: globalThis.fetch is replaced with a stub that
// answers /plugins, /mcp and /skills?q= immediately from small
// fixtures, and answers /summary with a promise that only rejects on
// the abort signal — exactly like a hung upstream. Selena's
// fetchCatalog passes AbortSignal.timeout(10000), so against the OLD
// route this test would burn 2 × 10 s + 0.5 s and return 502, failing
// on both the time bound and the status (the 30 s per-test timeout
// below exists so the old code fails on assertions, not on a harness
// timeout). Against the fixed route /summary is never fetched, so
// every test completes in milliseconds.
//
// Auth: the tests run non-production with no SELENA_BACKEND, so
// resolveUser takes the sandbox path: header x-selena-user:
// "hubtest-user" yields a normal user, "dev" yields the superadmin.
// No DB import is touched on either path.
//
// Run from the candidate root after npm install:
//   bun test src/app/selena/api/catalog/catalog-summary-hang.test.ts
// Like the existing *.test.ts files, this file is excluded from tsc
// by the tsconfig **/*.test.ts rule, so it has no build impact.
import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { NextRequest } from "next/server";
import { GET } from "./route";

const realFetch = globalThis.fetch;

type FixtureResponse = { ok: boolean; status: number; json: () => Promise<unknown> };

function okJson(body: unknown): FixtureResponse {
  return { ok: true, status: 200, json: async () => body };
}

const PLUGINS_FIXTURE = {
  generated_at: "2026-11-01T00:00:00+0000",
  installed: 474,
  enabled: 102,
  plugins: [
    {
      name: "weather", dir: "weather", version: "1.0", source: "user",
      description: "Weather plugin", provides_tools: ["wx_conditions"], enabled: true,
    },
    {
      name: "zzz-disabled", dir: "zzz-disabled", version: "1.0", source: "user",
      description: "Disabled plugin", provides_tools: [], enabled: false,
    },
  ],
};

const MCP_FIXTURE = {
  generated_at: "2026-11-01T00:00:00+0000",
  configured: 193,
  enabled: 56,
  verified_tools: 526,
  servers: [
    { name: "calc-srv", transport: "stdio", enabled: true, probe_ok: true, n_tools: 3, tools: [{ name: "calc_add" }] },
    // a2awire-flagged: must be hidden from normal users, visible to admins.
    { name: "bio-preprints", transport: "stdio", enabled: true, probe_ok: true, n_tools: 1, tools: [] },
    // demo server: same rule.
    { name: "mcp-everything", transport: "stdio", enabled: true, probe_ok: true, n_tools: 1, tools: [] },
    { name: "off-srv", transport: "stdio", enabled: false, probe_ok: false, n_tools: 0, tools: [] },
  ],
};

const SKILLS_AGGREGATE_FIXTURE = {
  generated_at: "2026-11-01T00:00:00+0000",
  total: 7674,
  user: 7628,
  builtin: 46,
  with_desc: 5605,
  // Rows are present upstream but the fixed route must ignore them;
  // the fixture keeps them empty to prove the aggregate alone suffices.
  skills: [],
};

const SKILLS_SEARCH_FIXTURE = {
  results: [
    { name: "weather-skill", dir: "x/weather-skill/SKILL.md", category: "weather", origin: "user", desc: "Weather skill" },
  ],
  total_matches: 1,
};

// Mutable per-test knobs for the stub.
let summaryCalls = 0;
let pluginsFail = false;

function stubFetch(url: unknown, options?: { signal?: AbortSignal }): Promise<FixtureResponse> {
  const u = String(url);
  if (u.includes("/summary")) {
    summaryCalls += 1;
    // Hang forever unless aborted — the hung-upstream simulation.
    return new Promise((_resolve, reject) => {
      const signal = options?.signal;
      const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (!signal) return; // No signal: hangs for real (route always passes one).
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    });
  }
  if (u.includes("/plugins")) {
    if (pluginsFail) return Promise.resolve({ ok: false, status: 502, json: async () => ({}) });
    return Promise.resolve(okJson(PLUGINS_FIXTURE));
  }
  if (u.includes("/mcp")) return Promise.resolve(okJson(MCP_FIXTURE));
  if (u.includes("/skills?q=weather")) return Promise.resolve(okJson(SKILLS_SEARCH_FIXTURE));
  if (u.includes("/skills")) return Promise.resolve(okJson(SKILLS_AGGREGATE_FIXTURE));
  return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
}

function req(kind: string, extra = "", userHeader?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (userHeader) headers["x-selena-user"] = userHeader;
  return new NextRequest(`http://localhost/selena/api/catalog?kind=${kind}${extra}`, { headers });
}

type AnyObj = Record<string, any>;

async function bodyOf(res: Response): Promise<AnyObj> {
  return (await res.json()) as AnyObj;
}

beforeEach(() => {
  summaryCalls = 0;
  pluginsFail = false;
  delete process.env.SELENA_BACKEND; // force the sandbox auth path
  (globalThis as unknown as { fetch: typeof fetch }).fetch = stubFetch as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("catalog route under a hung /summary", () => {
  test("kind=all as user: 200 with true counts, fast, /summary never called", async () => {
    const t0 = Date.now();
    const res = await GET(req("all", "", "hubtest-user"));
    const elapsed = Date.now() - t0;
    const b = await bodyOf(res);
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(5000);
    expect(summaryCalls).toBe(0);
    expect(b.counts.plugins).toEqual({ installed: 474, enabled: 102 });
    expect(b.counts.mcp).toEqual({ configured: 193, enabled: 56 });
    expect(b.counts.skills).toEqual({ total: 7674, user: 7628, builtin: 46, with_desc: 5605 });
    expect(b.counts.capabilities_total).toBe(35);
    // Role filtering: only the enabled plugin and the unflagged MCP server.
    expect(b.plugins.total).toBe(1);
    expect(b.mcp.total).toBe(1);
    // No raw fields leak to normal users.
    const pluginItem = b.plugins.items[0] as AnyObj;
    expect("dir" in pluginItem).toBe(false);
    expect("version" in pluginItem).toBe(false);
    expect("source" in pluginItem).toBe(false);
    expect("tools" in pluginItem).toBe(false);
    const mcpItem = b.mcp.items[0] as AnyObj;
    expect("tools" in mcpItem).toBe(false);
    expect("transport" in mcpItem).toBe(false);
  }, 30000);

  test("kind=all as admin: full slices with raw fields, /summary never called", async () => {
    const res = await GET(req("all", "", "dev"));
    const b = await bodyOf(res);
    expect(res.status).toBe(200);
    expect(summaryCalls).toBe(0);
    expect(b.isAdmin).toBe(true);
    expect(b.plugins.total).toBe(2);
    expect(b.mcp.total).toBe(4);
    const pluginItem = b.plugins.items[0] as AnyObj;
    expect("dir" in pluginItem).toBe(true);
    expect("tools" in pluginItem).toBe(true);
  }, 30000);

  test("kind=skills without a query: 200 with the true aggregate, /summary never called", async () => {
    const t0 = Date.now();
    const res = await GET(req("skills", "", "hubtest-user"));
    const elapsed = Date.now() - t0;
    const b = await bodyOf(res);
    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(5000);
    expect(summaryCalls).toBe(0);
    expect(b.aggregate).toEqual({ total: 7674, user: 7628, builtin: 46, with_desc: 5605 });
  }, 30000);

  test("kind=skills with a query still uses the fast search path", async () => {
    const res = await GET(req("skills", "&q=weather", "hubtest-user"));
    const b = await bodyOf(res);
    expect(res.status).toBe(200);
    expect(summaryCalls).toBe(0);
    expect(b.total_matches).toBe(1);
    expect((b.items as unknown[]).length).toBe(1);
  }, 30000);

  test("kind=all fail-closes with 502 and no counts when a fast endpoint fails", async () => {
    pluginsFail = true;
    const res = await GET(req("all", "", "hubtest-user"));
    const b = await bodyOf(res);
    expect(res.status).toBe(502);
    // No counts object at all: an outage must never look like data.
    expect(b.counts).toBeUndefined();
    expect(b.plugins).toBeUndefined();
    expect(b.error?.message).toBeTruthy();
  }, 30000);
});
