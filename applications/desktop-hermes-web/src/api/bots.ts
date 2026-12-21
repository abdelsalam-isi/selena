// Bots + group rooms — WS `bot_relay.*` / `a2a.forward` and REST
// `/v1/room-members/*` (via the BFF proxy). See docs/API-MAP.md §2.
// Signature status: method names VERIFIED from gateway/session_controls.py;
// `bot_relay.roster.sync` PARTIAL (params {agents} read, sync semantics not
// fully proven); deliver/settle/outbox/a2a UNVERIFIED.

import { bffFetch } from "./http";
import type { GatewayClient } from "./gateway";
import type { BotRosterEntry } from "./types";

export function createBotsApi(gateway: GatewayClient) {
  return {
    /** WS: sync the bot roster. PARTIAL — params {agents} read from the handler. */
    rosterSync(agents: unknown[]): Promise<{ count?: number }> {
      return gateway.request<{ count?: number }>("bot_relay.roster.sync", { agents });
    },

    /**
     * Roster, normalised. The sync reply shape is UNVERIFIED: accept
     * `bots` / `roster` / `agents` arrays, else fall back to a bare count.
     * Never invents entries — an absent list is an empty list.
     */
    async roster(): Promise<{ entries: BotRosterEntry[]; count: number }> {
      const result = (await gateway.request("bot_relay.roster.sync", {
        agents: [],
      })) as unknown;
      const record =
        result && typeof result === "object" ? (result as Record<string, unknown>) : {};
      const rawList = record.bots ?? record.roster ?? record.agents;
      const entries = Array.isArray(rawList)
        ? (rawList as BotRosterEntry[])
        : [];
      const count =
        typeof record.count === "number" ? record.count : entries.length;
      return { entries, count };
    },

    /** WS: drain the bot outbox. UNVERIFIED signature — params passed through. */
    outboxDrain(params?: Record<string, unknown>): Promise<unknown> {
      return gateway.request("bot_relay.outbox.drain", params ?? {});
    },

    /** WS: reply to a bot message. PARTIAL — fields {id, reply, error, reason} read. */
    reply(
      id: string,
      reply: string,
      extra?: { error?: string; reason?: string },
    ): Promise<unknown> {
      return gateway.request("bot_relay.reply", { id, reply, ...(extra ?? {}) });
    },

    /** WS: deliver a bot envelope. UNVERIFIED signature — params passed through. */
    deliver(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("bot_relay.deliver", params);
    },

    /** WS: settle a bot delivery. UNVERIFIED signature — params passed through. */
    settle(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("bot_relay.settle", params);
    },

    /** WS: forward between agents. UNVERIFIED signature — params passed through. */
    forward(params: Record<string, unknown>): Promise<unknown> {
      return gateway.request("a2a.forward", params);
    },

    /** WS: title-as-identity lookup for a bot's forever chat (verified via session.list). */
    async botChatSession(botTitle: string): Promise<BotRosterEntry | null> {
      const result = await gateway.request<{ sessions: BotRosterEntry[] }>("session.list", {
        title: botTitle,
      });
      return result.sessions?.[0] ?? null;
    },

    /** REST: room-member capabilities / grants / invitations (proxied). */
    roomCapabilities(): Promise<unknown> {
      return bffFetch<unknown>("/bff/gateway/v1/room-members/capabilities");
    },
    refreshRoomGrants(body: Record<string, unknown>): Promise<unknown> {
      return bffFetch<unknown>("/bff/gateway/v1/room-members/grants/refresh", {
        method: "POST",
        body,
      });
    },
    revokeRoomGrants(body: Record<string, unknown>): Promise<unknown> {
      return bffFetch<unknown>("/bff/gateway/v1/room-members/grants/revoke", {
        method: "POST",
        body,
      });
    },
    inviteRoomMembers(body: Record<string, unknown>): Promise<unknown> {
      return bffFetch<unknown>("/bff/gateway/v1/room-members/invitations", {
        method: "POST",
        body,
      });
    },
  };
}

export type BotsApi = ReturnType<typeof createBotsApi>;
