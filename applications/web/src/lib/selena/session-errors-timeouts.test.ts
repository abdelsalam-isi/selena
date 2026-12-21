// SESSION-ERRORS-TIMEOUTS (2026-11-17) - staging probes (bun test, no
// live traffic, staging DB copy only - see IMPLEMENTATION.md).
// Run from the staging root:
//   DATABASE_URL="file:/srv/selena-data/tmp/session-errors-fix-20261117/staging-db/custom.db" \
//     bun test src/lib/selena/session-errors-timeouts.test.ts
// What this proves (TESTED-IN-STAGING, not live-proven):
//   (1) A real AbortSignal.timeout abort surfaces as a NAMED error
//       ([fetch:<label>], code FETCH_TIMEOUT_<LABEL>) - not the bare
//       "The operation was aborted due to timeout" of Nov 16.
//   (2) The WS-ticket fetch retries EXACTLY ONCE on abort, and never
//       retries a non-abort failure (HTTP status / generic error).
//   (3) persistWsClose lands wsCloseCode/wsCloseReason on the Message
//       row (staging DB copy), keeps an already-recorded reason when a
//       later close carries none, and no-ops on a null code.
//   (4) checkGatewayHeartbeatStall returns fresh/stale/missing
//       correctly and logs a stall at most once per 10 min (throttle).
// What this does NOT prove (stays for the reviewer's live phase):
//   - A real gateway WS close flowing through ws.onclose end-to-end.
//   - A real 30 s ticket stall against the live dashboard.
//   - The scheduler sweep calling the alert in production (wiring is
//     code-inspected only here).
import { describe, test, expect } from "bun:test";
import { fetchWithNamedTimeout, isAbortError } from "./fetch-timeout";
import { getWsTicket, persistWsClose } from "./hermes-agent";
import { checkGatewayHeartbeatStall } from "./turn-recovery";
import { db } from "../db";
import { promises as fs } from "fs";
import path from "path";
import os from "os";

const origFetch = globalThis.fetch;

function stubFetch(impl: (...args: unknown[]) => unknown): (...args: unknown[]) => number {
  let calls = 0;
  (globalThis as unknown as { fetch: unknown }).fetch = async (...args: unknown[]) => {
    calls += 1;
    return impl(...args) as never;
  };
  return () => calls;
}

function restoreFetch(): void {
  (globalThis as unknown as { fetch: unknown }).fetch = origFetch;
}

function timeoutErr(): Error {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

describe("isAbortError", () => {
  test("TimeoutError / AbortError are aborts, anything else is not", () => {
    expect(isAbortError(timeoutErr())).toBe(true);
    expect(isAbortError(new DOMException("aborted", "AbortError"))).toBe(true);
    expect(isAbortError(new Error("boom"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("The operation was aborted due to timeout")).toBe(false);
  });
});

describe("fetchWithNamedTimeout", () => {
  test("a REAL AbortSignal.timeout abort is named with label + code", async () => {
    const server = Bun.serve({
      port: 0,
      fetch() {
        return new Promise<Response>(() => {}); // never responds
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/hang`;
      let caught: unknown = null;
      try {
        await fetchWithNamedTimeout("ws-ticket", url, { method: "POST" }, 50);
      } catch (e) {
        caught = e;
      }
      expect(caught).not.toBeNull();
      const err = caught as Error & { code?: string };
      expect(err.name).toBe("FetchTimeout");
      expect(err.message).toContain("[fetch:ws-ticket]");
      expect(err.message).toContain("(50ms)");
      expect(err.code).toBe("FETCH_TIMEOUT_WS_TICKET");
      expect(isAbortError(err)).toBe(true);
    } finally {
      server.stop();
    }
  });

  test("success passes through untouched", async () => {
    const server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      },
    });
    try {
      const res = await fetchWithNamedTimeout("file-read", `http://127.0.0.1:${server.port}/x`, {}, 5000);
      expect(res.ok).toBe(true);
      expect((await res.json() as { ok: boolean }).ok).toBe(true);
    } finally {
      server.stop();
    }
  });

  test("a non-abort failure passes through unchanged (no renaming)", async () => {
    const calls = stubFetch(async () => {
      throw new Error("boom");
    });
    try {
      let caught: unknown = null;
      try {
        await fetchWithNamedTimeout("ws-ticket", "http://127.0.0.1:9/x", {}, 5000);
      } catch (e) {
        caught = e;
      }
      expect((caught as Error).message).toBe("boom");
      expect((caught as Error).name).toBe("Error");
      expect(calls()).toBe(1);
    } finally {
      restoreFetch();
    }
  });
});

describe("getWsTicket retry (turn path)", () => {
  test("aborts once, then succeeds: exactly 2 calls, ticket returned", async () => {
    let n = 0;
    const calls = stubFetch(async () => {
      n += 1;
      if (n === 1) throw timeoutErr();
      return { ok: true, json: async () => ({ ticket: "T2" }) };
    });
    try {
      expect(await getWsTicket("c=1")).toBe("T2");
      expect(calls()).toBe(2);
    } finally {
      restoreFetch();
    }
  });

  test("aborts twice: named error, exactly 2 calls (one retry, not more)", async () => {
    const calls = stubFetch(async () => {
      throw timeoutErr();
    });
    try {
      let caught: unknown = null;
      try {
        await getWsTicket("c=1");
      } catch (e) {
        caught = e;
      }
      const err = caught as Error & { code?: string };
      expect(err.name).toBe("FetchTimeout");
      expect(err.message).toContain("[fetch:ws-ticket]");
      expect(err.message).toContain("(30000ms)");
      expect(err.code).toBe("FETCH_TIMEOUT_WS_TICKET");
      expect(calls()).toBe(2);
    } finally {
      restoreFetch();
    }
  });

  test("HTTP 500: NO retry (exactly 1 call)", async () => {
    const calls = stubFetch(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    try {
      let caught: unknown = null;
      try {
        await getWsTicket("c=1");
      } catch (e) {
        caught = e;
      }
      expect((caught as Error).message).toContain("500");
      expect(calls()).toBe(1);
    } finally {
      restoreFetch();
    }
  });

  test("missing ticket: NO retry (exactly 1 call)", async () => {
    const calls = stubFetch(async () => ({ ok: true, json: async () => ({}) }));
    try {
      let caught: unknown = null;
      try {
        await getWsTicket("c=1");
      } catch (e) {
        caught = e;
      }
      expect((caught as Error).message).toContain("تذكرة");
      expect(calls()).toBe(1);
    } finally {
      restoreFetch();
    }
  });

  test("generic (non-abort) error: NO retry (exactly 1 call)", async () => {
    const calls = stubFetch(async () => {
      throw new Error("boom");
    });
    try {
      let caught: unknown = null;
      try {
        await getWsTicket("c=1");
      } catch (e) {
        caught = e;
      }
      expect((caught as Error).message).toBe("boom");
      expect(calls()).toBe(1);
    } finally {
      restoreFetch();
    }
  });
});

describe("persistWsClose (staging DB copy)", () => {
  test("close code + reason land on the row; later reason-less close keeps the reason; null code no-ops", async () => {
    const session = await db.chatSession.create({ data: {} });
    const msg = await db.message.create({
      data: { sessionId: session.id, role: "assistant", content: "probe", status: "streaming" },
    });
    try {
      await persistWsClose(msg.id, 1006, "abnormal closure");
      let row = await db.message.findUnique({ where: { id: msg.id } });
      expect(row?.wsCloseCode).toBe(1006);
      expect(row?.wsCloseReason).toBe("abnormal closure");

      await persistWsClose(msg.id, 1000, undefined);
      row = await db.message.findUnique({ where: { id: msg.id } });
      expect(row?.wsCloseCode).toBe(1000);
      expect(row?.wsCloseReason).toBe("abnormal closure");

      await persistWsClose(msg.id, null, "ignored");
      row = await db.message.findUnique({ where: { id: msg.id } });
      expect(row?.wsCloseCode).toBe(1000);
      expect(row?.wsCloseReason).toBe("abnormal closure");
    } finally {
      await db.message.delete({ where: { id: msg.id } }).catch(() => undefined);
      await db.chatSession.delete({ where: { id: session.id } }).catch(() => undefined);
    }
  });
});

describe("checkGatewayHeartbeatStall", () => {
  test("fresh / missing / stale + 10-min log throttle", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hb-stall-"));
    const freshFile = path.join(dir, "fresh.heartbeat");
    const staleFile = path.join(dir, "stale.heartbeat");
    await fs.writeFile(freshFile, "x");
    await fs.writeFile(staleFile, "x");
    const now = new Date();
    await fs.utimes(staleFile, now, new Date(now.getTime() - 180_000)); // 3 min old

    const origError = console.error;
    let errorCalls = 0;
    console.error = ((..._args: unknown[]) => {
      errorCalls += 1;
    }) as typeof console.error;
    try {
      const fresh = await checkGatewayHeartbeatStall(freshFile);
      expect(fresh.stalled).toBe(false);
      expect(fresh.reason).toBe("fresh");
      expect(fresh.ageMs).not.toBeNull();
      expect((fresh.ageMs as number) < 120_000).toBe(true);
      expect(errorCalls).toBe(0);

      const missing = await checkGatewayHeartbeatStall(path.join(dir, "nope.heartbeat"));
      expect(missing).toEqual({ stalled: true, ageMs: null, reason: "missing" });
      expect(errorCalls).toBe(1); // first stall logs once

      const stale = await checkGatewayHeartbeatStall(staleFile);
      expect(stale.stalled).toBe(true);
      expect(stale.reason).toBe("stale");
      expect((stale.ageMs as number) >= 120_000).toBe(true);
      expect(errorCalls).toBe(1); // throttled: no second log within 10 min
    } finally {
      console.error = origError;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
