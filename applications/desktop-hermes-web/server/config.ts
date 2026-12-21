// BFF configuration — environment variables ONLY (PLAN.md §11.3).
// No secret is ever read from a file in this project and none is ever
// written to a file, a log, or a response. Missing gateway credentials make
// the BFF fail closed (503 on gateway calls), never unauthenticated.

export interface BffConfig {
  /** Gateway base URL (REST + WS). Default: the test gateway on loopback. */
  gatewayUrl: string;
  /** Gateway API key — env only. Never logged, never sent to a browser. */
  gatewayApiKey: string;
  /** Dashboard session token for minting WS tickets — env only (optional). */
  gatewaySessionToken: string;
  /** Gateway home dir — used only to read webapp/session-token when no env token is set. */
  gatewayHome: string;
  /** BFF listen port (loopback only). */
  port: number;
  /** SQLite path for accounts/profiles/audit. */
  dbPath: string;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(): BffConfig {
  return {
    gatewayUrl: (process.env.GATEWAY_URL ?? "http://127.0.0.1:9120").replace(/\/$/, ""),
    gatewayApiKey: process.env.API_SERVER_KEY ?? "",
    gatewaySessionToken: process.env.GATEWAY_SESSION_TOKEN ?? "",
    gatewayHome: process.env.GATEWAY_HOME ?? "",
    port: envInt("BFF_PORT", 8787),
    dbPath: process.env.BFF_DB_PATH ?? "server/data/bff.sqlite",
  };
}
