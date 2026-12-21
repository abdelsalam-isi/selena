// Selena :3100 — home client (CANDIDATE).
//
// Talks to Hermes /api/v1/home/*: pairing, device list, control,
// camera snapshots. Control actions are proposed to the user first
// (Sentinel approval) for anything beyond a plain read — the API
// returns 403 with an approval id when a decision is needed.
//
// Camera snapshots come back as a Selena-side proxy URL
// (/api/v1/home/devices/{entity_id}/snapshot-image): the browser's
// <img> points at Selena, and Hermes fetches the image from the hub
// with the vault token (see hermes/connectors/home/camera_proxy.py).
// The raw hub URL is never exposed to the browser — an <img> cannot
// send the hub's Bearer token, so the raw URL would 401.

export type HomeDevice = {
  entity_id: string;
  domain: string;
  state: string;
  friendly_name: string;
  granted: boolean;
  allowed_actions: string[];
  sensitive: boolean;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1/home${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `home request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const homeApi = {
  pairing: () => api<{ paired: boolean; hub_url?: string; hub_name?: string }>(""),
  pair: (hubUrl: string, token: string, hubName?: string) =>
    api<{ ok: boolean }>("", {
      method: "POST",
      body: JSON.stringify({
        hub_url: hubUrl,
        long_lived_token: token,
        hub_name: hubName,
      }),
    }),
  unpair: () => api<{ ok: boolean }>("", { method: "DELETE" }),
  listDevices: () => api<{ devices: HomeDevice[] }>("devices"),
  control: (entityId: string, service: string, serviceData?: Record<string, unknown>) =>
    api<{ ok: boolean; data?: unknown; error?: string }>("devices/control", {
      method: "POST",
      body: JSON.stringify({
        entity_id: entityId,
        service,
        service_data: serviceData ?? {},
      }),
    }),
  cameraSnapshot: (entityId: string) =>
    api<{ ok: boolean; data?: { snapshot_url: string }; error?: string }>(
      `devices/${encodeURIComponent(entityId)}/snapshot`,
    ),
};
