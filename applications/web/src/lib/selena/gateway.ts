// ═══════════════════════════════════════════════════════════════════
// Gateway — نداءات باك-إند المنصة الحقيقية (dashboard/swarm/hermes/a2a)
// نفس خريطة الخدمات بتاعة النسخة المنشورة + تمرير كوكيز المستخدم
// ═══════════════════════════════════════════════════════════════════
import { NextRequest } from "next/server";

export interface GatewayService {
  base: () => string;
  headers: () => Record<string, string>;
}

export const SERVICES: Record<string, GatewayService> = {
  dashboard: {
    base: () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000",
    headers: (): Record<string, string> =>
      process.env.SELENA_DASHBOARD_TOKEN
        ? { Authorization: `Bearer ${process.env.SELENA_DASHBOARD_TOKEN}` }
        : {},
  },
  // BILLMAN-1 (owner order 2026-09-25 #5): selena-billing on :8087 — the
  // subscription/checkout truth service (nginx fronts it at /api/billing/*
  // for browsers; server-side we call it directly, routes at ROOT level).
  billing: {
    base: () => process.env.SELENA_BILLING_BASE || "http://127.0.0.1:8087",
    headers: (): Record<string, string> => ({}),
  },
  swarm: {
    base: () => process.env.SELENA_SWARM_BASE || "http://127.0.0.1:8300",
    headers: (): Record<string, string> =>
      process.env.SELENA_SWARM_TOKEN
        ? { "x-swarm-internal": process.env.SELENA_SWARM_TOKEN }
        : {},
  },
  hermes: {
    base: () => process.env.HERMES_API_BASE || "http://127.0.0.1:8642",
    headers: (): Record<string, string> =>
      process.env.HERMES_API_KEY
        ? { Authorization: `Bearer ${process.env.HERMES_API_KEY}` }
        : {},
  },
  "a2a-mcp": {
    base: () => process.env.SELENA_A2A_BASE || "http://127.0.0.1:8931",
    headers: (): Record<string, string> => ({}),
  },
};

export interface GatewayResult {
  status: number;
  ok: boolean;
  data: unknown;
  truncated: boolean;
}

export class GatewayError extends Error {
  code: number;
  detail: Record<string, unknown>;
  constructor(code: number, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export async function gatewayCall(
  service: string,
  path: string,
  method: string,
  body?: unknown,
  query?: Record<string, unknown>,
  cookie?: string,
  timeoutMs = 20000
): Promise<GatewayResult> {
  const svc = SERVICES[service];
  if (!svc) {
    throw new GatewayError(-32602, "خدمة غير معروفة", {
      param: "service",
      allowed: Object.keys(SERVICES),
    });
  }
  let url = `${svc.base()}${path}`;
  if (query && Object.keys(query).length > 0) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) sp.append(k, String(v ?? ""));
    url += (url.includes("?") ? "&" : "?") + sp.toString();
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...svc.headers(),
    };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ac.signal,
      cache: "no-store",
    });
    const text = await res.text();
    const truncated = text.length > 8388608;
    const slice = truncated ? text.slice(0, 8388608) : text;
    let data: unknown = slice;
    try {
      data = JSON.parse(slice);
    } catch { /* keep text */ }
    return { status: res.status, ok: res.ok, data, truncated };
  } catch (err) {
    const isTimeout = (err as Error)?.name === "AbortError";
    throw new GatewayError(
      -32000,
      isTimeout ? "الباك-إند متأخر أكتر من ٢٠ ثانية — جرّب تاني" : "مش قادرة أوصل للباك-إند دلوقتي",
      { service, path, stage: "upstream", reason: isTimeout ? "timeout" : "network" }
    );
  } finally {
    clearTimeout(timer);
  }
}

// swarm call with the user's session cookie (per-user tasks)
export function swarmCall(
  req: NextRequest,
  path: string,
  method: string,
  body?: unknown
) {
  return gatewayCall("swarm", path, method, body, undefined, req.headers.get("cookie") ?? "");
}
