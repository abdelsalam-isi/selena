// TRACK-1 — Owner-global model: planModel resolution tests.
//
// What this proves (bun test, no DB, no Hermes, no live server):
//   (1) A normal user's requested model is IGNORED server-side — the
//       owner-set global default wins, even when the request names a
//       different (catalog-valid) model.
//   (2) models.globalDefault, when set, applies to ALL users (free and
//       paying, chat/fast) and returns explicit:true — which is what
//       makes the Hermes bridge attach it to every prompt.submit, so
//       already-open (resumed) sessions follow a changed setting.
//   (3) Changing the setting changes the model for all users (two
//       successive reads with different stored values).
//   (4) Work mode keeps its own override: models.workUser wins when
//       set; otherwise the global default applies; otherwise null.
//   (5) The superadmin's own explicit pick persists as
//       models.globalDefault (replacing the old V23 paidUser write)
//       and drives his own turn.
//   (6) With no global default, the old category fallback is intact
//       (paidUser / freeUser / null smart rotation).
//
// Run: bun test src/app/selena/api/chat/plan-model-global-default.test.ts
import { describe, test, expect, beforeEach, afterAll, mock } from "bun:test";
import { NextRequest } from "next/server";

// ── In-memory Setting store backing the mocked db ──────────────────
const settings = new Map<string, string>();
const upserts: { key: string; value: string }[] = [];

mock.module("@/lib/db", () => ({
  db: {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => {
        const v = settings.get(where.key);
        return v === undefined ? null : { key: where.key, value: v };
      },
      upsert: async ({ where, create, update }: { where: { key: string }; create: { key: string; value: string }; update: { value: string } }) => {
        const value = update?.value ?? create.value;
        settings.set(where.key, value);
        upserts.push({ key: where.key, value });
        return { key: where.key, value };
      },
    },
  },
}));

mock.module("@/lib/selena/hermes-catalog", () => ({
  getHermesCatalog: async () => ({
    fetchedAt: Date.now(),
    current: {},
    providers: [{ slug: "openrouter", models: [] }],
  }),
  isCatalogProviderSlug: (slug: string) => slug === "openrouter",
  resolveProviderForModel: () => "openrouter",
  findAvailableCatalogModel: () => null,
  // TRACK-1-FIX: the models route also imports applyAvailability —
  // the mock must export every name any route under test imports.
  applyAvailability: () => [],
}));

mock.module("@/lib/selena/openrouter", () => ({
  getCustomModels: async () => [],
  // TRACK-1-FIX: the models route also imports these two.
  fetchCatalog: async () => [],
  fetchNvidiaModels: async () => [],
}));

mock.module("@/lib/selena/credits", () => ({
  localQuotaUsed: async () => 0,
  reserveBillable: async () => ({ ok: true }),
  billingDeniedResponse: () => ({ body: {}, status: 403 }),
  welcomeRemaining: async () => 0,
  WELCOME_MESSAGES: 50,
}));

// NOTE: "@/lib/selena/auth" is deliberately NOT mocked — bun test shares
// the module registry across test files in one run, and the catalog
// route test needs the real resolveUser (a mock returning
// authenticated:false made it 401). planModel never calls auth, so
// the real module loading here is harmless.
mock.module("@/lib/selena/rate-limit", () => ({
  rateLimit: () => ({ ok: true }),
  rateKey: () => "test",
  tooMany: () => new Response("too many", { status: 429 }),
  LIMITS: { chat: { limit: 100, windowMs: 60000 } },
}));

mock.module("@/lib/selena/engine", () => ({
  runTurn: async () => "msg-test",
}));

mock.module("@/lib/selena/user-files", () => ({
  ensureFilesReadable: async () => ({ ok: true }),
}));

mock.module("@/lib/selena/hermes-agent", () => ({
  effectiveHermesCookie: () => "",
}));

mock.module("@/lib/selena/turn-recovery", () => ({
  healStuckStreams: async () => undefined,
}));

// Dynamic import AFTER mocks are registered.
const { planModel } = await import("./route");
// TRACK-1-FIX: the models-catalog gate, same mock set (no auth mock —
// this file deliberately uses the real resolveUser + sandbox headers).
const { GET: getModels } = await import("../models/route");

const FREE = { role: "user", paying: false, plan: "free" };
const PAYING = { role: "user", paying: true, plan: "pro" };
const OWNER = { role: "superadmin", paying: true, plan: "pro" };

beforeEach(() => {
  settings.clear();
  upserts.length = 0;
});

// bun test shares the module registry across test files in one run —
// restore the mocked modules when this file is done so other files
// (e.g. the catalog route test) get the real implementations back.
afterAll(() => {
  mock.restore();
});

describe("TRACK-1 planModel — owner-global default", () => {
  test("normal user: global default wins over category + requested model (explicit)", async () => {
    settings.set("models.globalDefault", "test/global-a");
    settings.set("models.paidUser", "test/paid-old");
    settings.set("models.freeUser", "test/free-old");
    const r = await planModel(PAYING, "chat", "test/user-pick", "openrouter", "");
    expect(r.model).toBe("test/global-a");
    expect(r.modelProvider).toBe("openrouter");
    expect(r.explicit).toBe(true);
  });

  test("normal free user: global default applies even though it is a paid model", async () => {
    settings.set("models.globalDefault", "test/global-a");
    const r = await planModel(FREE, "chat", null, null, "");
    expect(r.model).toBe("test/global-a");
    expect(r.explicit).toBe(true);
  });

  test("changing the setting changes the model for all users (read at turn time)", async () => {
    settings.set("models.globalDefault", "test/global-a");
    const first = await planModel(FREE, "chat", null, null, "");
    expect(first.model).toBe("test/global-a");
    settings.set("models.globalDefault", "test/global-b");
    const secondFree = await planModel(FREE, "fast", null, null, "");
    const secondPaying = await planModel(PAYING, "chat", null, null, "");
    expect(secondFree.model).toBe("test/global-b");
    expect(secondPaying.model).toBe("test/global-b");
  });

  test("work mode: workUser wins when set; else global; else null", async () => {
    settings.set("models.globalDefault", "test/global-a");
    settings.set("models.workUser", "test/work-model");
    const withWork = await planModel(PAYING, "work", null, null, "");
    expect(withWork.model).toBe("test/work-model");
    expect(withWork.explicit).toBe(false);
    settings.delete("models.workUser");
    const noWork = await planModel(PAYING, "work", null, null, "");
    expect(noWork.model).toBe("test/global-a");
    expect(noWork.explicit).toBe(true);
    settings.delete("models.globalDefault");
    const neither = await planModel(PAYING, "work", null, null, "");
    expect(neither.model).toBeNull();
  });

  test("work mode: free user keeps the pinned work model (FREE-SAME-MODEL)", async () => {
    settings.set("models.globalDefault", "test/global-a");
    settings.set("models.workUser", "test/work-model");
    const r = await planModel(FREE, "work", null, null, "", "user-free-1");
    expect(r.model).toBe("test/work-model");
    expect(r.explicit).toBe(false);
    expect(r.switchedToFree).toBe(false);
  });

  test("work mode: free user without a pinned work model falls to the global default", async () => {
    settings.set("models.globalDefault", "test/global-a");
    const r = await planModel(FREE, "work", null, null, "", "user-free-1");
    expect(r.model).toBe("test/global-a");
    expect(r.explicit).toBe(true);
  });

  test("superadmin explicit pick persists as models.globalDefault (not paidUser)", async () => {
    const r = await planModel(OWNER, "chat", "test/owner-pick", "openrouter", "");
    expect(r.model).toBe("test/owner-pick");
    expect(r.explicit).toBe(true);
    expect(settings.get("models.globalDefault")).toBe("test/owner-pick");
    expect(settings.has("models.paidUser")).toBe(false);
    expect(upserts).toEqual([{ key: "models.globalDefault", value: "test/owner-pick" }]);
  });

  test("superadmin without a pick falls through to the global default like anyone", async () => {
    settings.set("models.globalDefault", "test/global-a");
    const r = await planModel(OWNER, "chat", null, null, "");
    expect(r.model).toBe("test/global-a");
    expect(r.explicit).toBe(true);
  });

  test("no global default: category fallback intact (paid/free/null rotation)", async () => {
    settings.set("models.paidUser", "test/paid-old");
    settings.set("models.freeUser", "test/free-old");
    const paid = await planModel(PAYING, "chat", null, null, "");
    expect(paid).toEqual({ model: "test/paid-old", modelProvider: "openrouter", explicit: false });
    const free = await planModel(FREE, "chat", null, null, "");
    expect(free).toEqual({ model: "test/free-old", modelProvider: "openrouter", explicit: false });
    settings.delete("models.freeUser");
    const freeNone = await planModel(FREE, "chat", null, null, "");
    expect(freeNone.model).toBeNull();
  });

  test("normal user requested model is ignored when no global default is set", async () => {
    settings.set("models.freeUser", "test/free-old");
    const r = await planModel(FREE, "chat", "test/user-pick", "openrouter", "");
    expect(r.model).toBe("test/free-old");
    expect(r.explicit).toBe(false);
  });
});

// ── TRACK-1-FIX — GET /selena/api/models is superadmin-only ────────
// No auth mock (see file header): the REAL resolveUser is used with its
// sandbox header override (V28, non-prod only): `x-selena-user: alice`
// → role "user", `x-selena-user: dev` → role "superadmin". The gate is
// one comparison (`role !== "superadmin"`), so the user/dev pair
// exercises both branches; a plain "admin" takes the same branch as
// "user".
// Safety note (why a hard 403 cannot break boot): the only client
// caller, selenaApi.models(), swallows any error and returns an empty
// roster, so store boot falls back to staticRoster(); the only other
// fetch caller, provider-status.tsx, returns [] on !res.ok; and the
// /api/v1/models + /selena/api/developer/models routes import the
// catalog libraries directly and never call this endpoint over HTTP.
describe("TRACK-1-FIX GET /selena/api/models — superadmin-only", () => {
  const modelsReq = (user: string) =>
    new NextRequest("http://localhost/selena/api/models", {
      headers: { "x-selena-user": user },
    });

  test("normal user (sandbox header): 403, no roster or catalog keys leak", async () => {
    const res = await getModels(modelsReq("alice"));
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toEqual({ code: 403, message: "كتالوج الموديلات للسوبر أدمن بس" });
    expect("roster" in body).toBe(false);
    expect("providers" in body).toBe(false);
    expect("hermesCatalog" in body).toBe(false);
  });

  test("superadmin (sandbox header dev): 200 with the full roster (names visible to the owner)", async () => {
    const res = await getModels(modelsReq("dev"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      roster?: { id?: unknown; name?: unknown }[];
      paying?: unknown;
      plan?: unknown;
      hermesCatalog?: unknown;
    };
    expect(Array.isArray(body.roster)).toBe(true);
    expect((body.roster ?? []).length).toBeGreaterThan(0);
    expect(typeof (body.roster ?? [])[0]?.id).toBe("string");
    expect(body.paying).toBe(true);
    expect(body.plan).toBe("ultra");
    expect(body.hermesCatalog).toBe(false);
  });
});
