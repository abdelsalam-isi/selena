// Files + terminal + Git — all via WS session tools (API-MAP §4).
// There is NO REST file API. `shell.exec` is one-shot (30s, local session
// only, no permanent PTY — a gateway constraint, not a UI one), and the
// terminal is AI-only by owner order: no interactive terminal for users.
// Signature status: shell.exec VERIFIED ({session_id, profile, command});
// file.attach / complete_path / tools.show UNVERIFIED (names only).

import type { GatewayClient } from "./gateway";

export interface ShellResult {
  stdout?: string;
  stderr?: string;
  exit_code?: number;
  [key: string]: unknown;
}

export function createFilesApi(gateway: GatewayClient) {
  return {
    /**
     * One-shot shell command in a session's frozen cwd (30s, local session
     * only). AI-only: never exposed as an interactive user terminal.
     * Params VERIFIED: exactly {session_id, profile?, command}.
     */
    async exec(sessionId: string, command: string, profile?: string): Promise<ShellResult> {
      return gateway.request<ShellResult>("shell.exec", {
        session_id: sessionId,
        command,
        ...(profile !== undefined ? { profile } : {}),
      });
    },

    /** WS: attach a file to the session. UNVERIFIED signature. */
    attachFile(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("file.attach", params);
    },

    /** WS: attach image bytes (paste). UNVERIFIED signature. */
    attachImageBytes(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("image.attach_bytes", params);
    },

    /** WS: path completion. UNVERIFIED signature. */
    completePath(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("complete_path", params);
    },

    /** WS: show tools available in the session. UNVERIFIED signature. */
    showTools(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("tools.show", params ?? {});
    },

    /** WS: list/kill/stop agent processes. UNVERIFIED signatures. */
    listProcesses(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("process.list", params ?? {});
    },
    killProcess(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("process.kill", params);
    },
    stopProcesses(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("process.stop", params);
    },
  };
}

export type FilesApi = ReturnType<typeof createFilesApi>;
