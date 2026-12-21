// Settings — read via WS `config.get` (RESTRICTED by design: only display,
// approvals, paste_collapse_* and voice.record_key/submit_mode; providers,
// MCP, plugins and terminal are never returned) and write ONLY via documented
// `/` slash commands through WS `slash.exec` (there is NO `config.set`).
// Provider keys are hidden by owner order and never shown in this UI.
// Signature status: config.get PARTIAL (allowed keys verified);
// slash.exec VERIFIED ({session_id, profile?, command}).

import { bffFetch } from "./http";
import type { GatewayClient } from "./gateway";
import type { RestrictedConfig } from "./types";

export interface AllowedSettingWrite {
  /** Slash command name without the leading `/` (allowlisted server-side too). */
  command: string;
  /** Argument string after the command name. */
  arg: string;
}

export function createSettingsApi(gateway: GatewayClient) {
  return {
    /** WS: restricted config read. PARTIAL — only the allowlisted keys come back. */
    async getConfig(params?: { profile?: string; session_id?: string }): Promise<RestrictedConfig> {
      return gateway.request<RestrictedConfig>("config.get", params ?? {});
    },

    /** WS: model options. UNVERIFIED signature. */
    modelOptions(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("model.options", params ?? {});
    },

    /** WS: slash completions (for the palette/composer). UNVERIFIED. */
    completeSlash(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("complete.slash", params);
    },

    /** WS: command catalog (for the palette/composer). UNVERIFIED. */
    commandCatalog(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("commands.catalog", params ?? {});
    },

    /**
     * Write an allowed setting via a documented `/` command on a session.
     * The BFF enforces the same allowlist server-side (settingsWriter.ts);
     * this client-side check only fails fast. Anything outside the allowlist
     * is rejected — there is no generic config write.
     */
    async writeViaSlash(
      profileId: string,
      sessionId: string,
      write: AllowedSettingWrite,
    ): Promise<unknown> {
      const response = await bffFetch<{ ok: boolean; result?: unknown }>("/bff/settings", {
        method: "POST",
        body: { profileId, sessionId, command: write.command, arg: write.arg },
      });
      return response.result ?? null;
    },

    /** WS: setup status / runtime check (onboarding). UNVERIFIED signatures. */
    setupStatus(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("setup.status", params ?? {});
    },
    setupRuntimeCheck(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("setup.runtime_check", params ?? {});
    },
  };
}

export type SettingsApi = ReturnType<typeof createSettingsApi>;
