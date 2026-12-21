// Capabilities — REST `/v1/skills`, `/v1/toolsets`, `/v1/models` (read-only,
// via the BFF proxy) and WS `skills.reload` / `reload.mcp` / `plugins.list`.
// See docs/API-MAP.md §4: Skills/Tools read is wired; MCP list, plugin
// install/remove, Connectors (103 apps) and tool enable/disable have NO
// gateway API — those gaps are reported, not faked.

import { bffFetch } from "./http";
import type { GatewayClient } from "./gateway";
import type { ModelInfo, Skill, Toolset } from "./types";

export function createCapabilitiesApi(gateway: GatewayClient) {
  return {
    /** REST: skills (read-only). Response shape UNVERIFIED. */
    listSkills(): Promise<Skill[]> {
      return bffFetch<Skill[]>("/bff/gateway/v1/skills");
    },
    /** REST: toolsets (read-only). Response shape UNVERIFIED. */
    listToolsets(): Promise<Toolset[]> {
      return bffFetch<Toolset[]>("/bff/gateway/v1/toolsets");
    },
    /** REST: models (+aliases). Response shape UNVERIFIED. */
    listModels(): Promise<ModelInfo[]> {
      return bffFetch<ModelInfo[]>("/bff/gateway/v1/models");
    },
    /** REST: model options (reasoning etc.). */
    modelOptions(): Promise<unknown> {
      return bffFetch<unknown>("/bff/gateway/api/model/options");
    },
    /** REST: gateway capability flags (admin_config_rw, jobs_admin, …). */
    gatewayCapabilities(): Promise<Record<string, unknown>> {
      return bffFetch<Record<string, unknown>>("/bff/gateway/v1/capabilities");
    },
    /** WS: reload skills. UNVERIFIED signature. */
    reloadSkills(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("skills.reload", params ?? {});
    },
    /** WS: reload MCP servers (reload only — no list/edit API exists). UNVERIFIED. */
    reloadMcp(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("reload.mcp", params ?? {});
    },
    /** WS: list plugins (read-only). UNVERIFIED signature. */
    listPlugins(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("plugins.list", params ?? {});
    },
    /** WS: reload environment. UNVERIFIED signature. */
    reloadEnv(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("reload.env", params ?? {});
    },
  };
}

export type CapabilitiesApi = ReturnType<typeof createCapabilitiesApi>;
