// Settings writes — ONLY via documented `/` slash commands, executed on a
// server-side gateway WS connection (there is NO `config.set`).
// Verified from the gateway code (v0.22.7):
// - `slash.exec` params are exactly {session_id, profile?, command}
//   (gateway/session_commands.py `_parse`); `command` is "/<name> <arg>".
// - Setting commands named in gateway/session_setting_commands.py:
//   `/reasoning`, `/busy`, `/verbose`, `/fast` (reasoning: `/reasoning
//   <level>` or `reset`, persisted via `commit_reasoning_command`).
// - A `profile` that does not match the connection's home is refused with
//   `profile_mismatch` — so the profile is passed explicitly (defense in depth).
// Anything outside the allowlist below is rejected with 403. No other
// settings write path exists in this BFF.

import { WebSocket } from "ws";

import type { BffConfig } from "./config.ts";
import { mintGatewayTicket } from "./gatewayProxy.ts";
import type { ProfileRow } from "./profilesStore.ts";

/** Commands the BFF will ever execute as settings writes. */
export const ALLOWED_SETTING_COMMANDS = new Set(["reasoning", "busy", "verbose", "fast"]);

export function isAllowedSettingCommand(command: string): boolean {
  return ALLOWED_SETTING_COMMANDS.has(command);
}

/** Args must be a single line, bounded, with no control characters. */
export function isValidSettingArg(arg: string): boolean {
  if (arg.length > 200) return false;
  for (const ch of arg) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

export interface SettingWriteResult {
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface JsonRpcResponse {
  id?: unknown;
  result?: unknown;
  error?: { message?: string; code?: number };
}

/**
 * Apply one allowed setting via `/` command on a live gateway WS connection
 * bound to the profile. The connection is opened, used once, and closed.
 * Never runs a model turn: `slash.exec` only runs the command handler.
 */
export async function applySettingViaSlash(
  config: BffConfig,
  profile: ProfileRow,
  sessionId: string,
  command: string,
  arg: string,
): Promise<SettingWriteResult> {
  if (!isAllowedSettingCommand(command)) {
    return { ok: false, error: "command not allowed" };
  }
  if (!isValidSettingArg(arg)) {
    return { ok: false, error: "invalid argument" };
  }
  let ticket: { ticket: string };
  try {
    ticket = await mintGatewayTicket(config, profile.hermes_profile);
  } catch {
    return { ok: false, error: "gateway ticket unavailable" };
  }
  const wsUrl = `${config.gatewayUrl.replace(/^http/, "ws")}/api/ws`;
  const socket = new WebSocket(wsUrl, [`hermes-gateway-ticket.${ticket.ticket}`]);
  const requestId = `bff-settings-${Date.now()}`;
  const commandText = `/${command}${arg ? ` ${arg}` : ""}`;
  return new Promise<SettingWriteResult>((resolve) => {
    const timer = setTimeout(() => {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      resolve({ ok: false, error: "gateway did not answer" });
    }, 30_000);
    const done = (result: SettingWriteResult) => {
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      resolve(result);
    };
    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "slash.exec",
          params: { session_id: sessionId, profile: profile.hermes_profile, command: commandText },
        }),
      );
    });
    socket.on("message", (data) => {
      let frame: JsonRpcResponse;
      try {
        frame = JSON.parse(data.toString()) as JsonRpcResponse;
      } catch {
        return;
      }
      if (typeof frame !== "object" || frame === null) return;
      // The reply to our request only; other frames are not ours.
      if (frame.id !== requestId) return;
      if (frame.error) {
        done({ ok: false, error: frame.error.message ?? "gateway error" });
      } else {
        done({ ok: true, result: frame.result });
      }
    });
    socket.on("error", () => done({ ok: false, error: "gateway socket error" }));
    socket.on("close", () => done({ ok: false, error: "gateway socket closed" }));
  });
}
