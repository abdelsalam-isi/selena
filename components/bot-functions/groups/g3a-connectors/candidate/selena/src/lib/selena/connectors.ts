/**
 * Connected-services client (Selena side, candidate, G3a).
 *
 * Thin fetch wrapper over the contract in ../CONTRACT.md. No credential
 * ever passes through here: start() only returns an auth URL (the user
 * consents at the provider), list() only returns public connection
 * records, revoke() only disconnects. If the endpoints do not exist yet
 * the calls fail with a normal HTTP error — this file creates no
 * behaviour on its own.
 */

export type ConnectorService = "gmail" | "calendar" | "github";

export interface ConnectionInfo {
  user_id: string;
  service: ConnectorService;
  scopes: string[];
  status: "connected" | "revoked";
  connected_at: number;
  account: string | null;
}

export interface ConnectStart {
  auth_url: string;
  state: string;
  service: ConnectorService;
  scopes: string[];
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    throw new Error(`Connectors request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

export async function listConnections(): Promise<ConnectionInfo[]> {
  const data = await req<{ connections: ConnectionInfo[] }>("/v1/connectors");
  return data.connections ?? [];
}

export async function startConnect(
  service: ConnectorService,
): Promise<ConnectStart> {
  return req<ConnectStart>(`/v1/connectors/${service}/start`, {
    method: "POST",
    body: JSON.stringify({
      redirect_uri: `${window.location.origin}/v1/connectors/callback`,
    }),
  });
}

export function openConnect(service: ConnectorService): Promise<ConnectStart> {
  return startConnect(service).then((started) => {
    window.open(started.auth_url, "_blank", "noopener,noreferrer");
    return started;
  });
}

export async function revokeConnection(service: ConnectorService): Promise<void> {
  await req(`/v1/connectors/${service}`, { method: "DELETE" });
}
