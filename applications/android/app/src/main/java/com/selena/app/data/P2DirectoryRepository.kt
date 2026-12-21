package com.selena.app.data

import com.google.gson.JsonParser
import com.selena.app.network.GatewaySocket
import com.selena.app.network.TurnProtocol
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * P2-directory repository — the WS-only slice (GAP-INVENTORY.md P2 rows).
 * Client-side only: every call is one gateway WS JSON-RPC over the
 * ticket-bound socket the app already opens (DESIGN-v1.1 §2). An `error`
 * field is a failure, never a success (TurnProtocol.parseRpcResponse).
 *
 * Method trace (live tree, read-only SSH 2026-11-14, contract
 * `apps/shared/src/gateway-contract.openrpc.json`, 262 methods):
 *  - tools.list / toolsets.list — tui_gateway/methods_tools.py:271/:272
 *    (codes 5031/5032). plugins.list — methods_tools.py:268 (5032).
 *  - skills.manage {list,search,browse,inspect} — methods_tools.py:1408-1427.
 *    There is NO `skills.list` RPC in the contract (only skills.manage /
 *    skills.reload); CAP-01/05/06 use skills.manage, never a guessed name.
 *  - connectors.list — tui_gateway/methods_connectors.py:280. A normal user
 *    whose session has no connectors gets 4031 (connector_refusals.py:10,
 *    methods_connectors.py:81) — rendered as a denial state, never an error.
 *  - mcp.servers.list — methods_tools.py, `_mcp_rpc("list")` (MCP section).
 *  - subagent.list — tui_gateway/methods_subagents.py:53 (own session only;
 *    4001 "session not found or not owned by this transport"). agents.list —
 *    methods_tools.py:273. subagent.tail / subagent.roster in contract.
 *  - session.list — tui_gateway/methods_session.py:593 (claims-filtered by
 *    selena_isolation; include_hidden is for surfaces that own hidden
 *    sessions). session.history / session.status / session.events.since in
 *    the sessions contract (DESIGN-v1.1 §1, 28 methods).
 *  - session.foreign.list/preview/import — methods_session_foreign.py:9/:35/:40;
 *    admin-only by design (server.py _LONG_HANDLERS + allowlist).
 *  - profiles.list — methods_profiles.py:282 (5061, include_sessions);
 *    profiles.create — :306 (name/description/clone_from/...);
 *    profiles.configure — :386 (5064); profiles.set_asset / get_asset in
 *    contract + server.py:215. There is NO profiles.delete RPC — B-10 has
 *    no backend op (honest state, never a guessed method).
 *  - groups.list — tui_gateway/methods_groups.py:427 (5110);
 *    contracts/groups_bot_relay.py:198. Normal users are denied 4031
 *    (selena_isolation.py:649 "method not allowed"; BridgeGaps R-21).
 *  - file.attach — methods_prompt.py:1360; image.attach — :1243
 *    (+ image.attach_bytes); pdf.attach — :1302. Bytes only; a host path
 *    is denied server-side.
 *  - display.status — methods_display.py:119; display.thumbnail — :130;
 *    display.observe — :220 (mints a 30 s /api/display/ws ticket).
 *    Display CONTROL is denied 4031 for EVERY authenticated identity,
 *    incl. superadmin (selena_isolation.py:600-611); display reads need
 *    an own profile home or 4031 "no personal screen provisioned"
 *    (selena_isolation.py:662). This repo NEVER calls display.start/stop/
 *    display.lease.* — read-only observe/status/thumbnail only.
 *  - cron.manage — methods_tools.py:1311 (5023); cron.* in contract.
 *  - bot_relay.roster.sync — tui_gateway/methods_bot_relay.py:31.
 *  - NO section RPC exists anywhere (contract grep + tui_gateway grep):
 *    B-05/B-11/B-12 have no backend op; bot sections are local-only
 *    grouping in the ViewModel. NO pairing RPC exists (only the
 *    `pairing.changed` event + desktop REST /api/pairing and
 *    /api/messaging/telegram/onboarding/… — apps/desktop/src/api/messaging.ts:100-186):
 *    M-02 is UNTRACED on WS.
 *  - C-03 Live Mode is the separate Gemini Live path (1 free minute/user),
 *    not a gateway RPC — gated card only, never a fake call.
 *
 * §36: only the caller's own data — claims-filtered lists, session-scoped
 * subagent queries, no `user_id`/`owner` field ever sent (the client never
 * asserts the owner). No shared key anywhere in this path.
 */
class P2DirectoryRepository(
    private val gateway: () -> GatewaySocket?,
    private val isSuperAdminFlow: Flow<Boolean>
) {
    fun isSuperAdmin(): Flow<Boolean> = isSuperAdminFlow

    // ------------------------------------------------------------ WS plumbing

    /** One typed RPC round trip. Timeout is TERMINAL — never auto-retried. */
    private suspend fun rpc(
        method: String,
        params: Map<String, Any?> = emptyMap(),
        timeoutMs: Long = TurnProtocol.SUBMIT_TIMEOUT_MS
    ): TurnProtocol.RpcOutcome {
        val gw = gateway() ?: return TurnProtocol.RpcOutcome.Transport("no socket")
        return suspendCancellableCoroutine { cont ->
            gw.call(method, params, timeoutMs) { outcome -> cont.resume(outcome) }
        }
    }

    /** Outcome -> parsed rows or a typed failure. 4031 is a DENIAL, not a crash. */
    private fun <T> resultOrThrow(
        outcome: TurnProtocol.RpcOutcome,
        method: String,
        parse: (Map<String, Any?>) -> T
    ): Result<T> = when (outcome) {
        is TurnProtocol.RpcOutcome.Ok -> runCatching { parse(outcome.result) }
        is TurnProtocol.RpcOutcome.Err -> Result.failure(P2DirectoryParsing.rpcErrorToFailure(outcome.error, method))
        is TurnProtocol.RpcOutcome.Transport ->
            Result.failure(SelenaError.Gateway("تعذّر الوصول إلى البوابة (${outcome.detail}) — لم يُرسَل شيء."))
    }

    // ------------------------------------------------------------ Capabilities (R-05, CAP-01..07)

    suspend fun listTools(): Result<List<P2DirectoryParsing.ToolRow>> =
        resultOrThrow(rpc("tools.list"), "tools.list") { P2DirectoryParsing.parseToolsets(it, withTools = true) }

    suspend fun listToolsets(): Result<List<P2DirectoryParsing.ToolRow>> =
        resultOrThrow(rpc("toolsets.list"), "toolsets.list") { P2DirectoryParsing.parseToolsets(it, withTools = false) }

    /** skills.manage action=list — there is no `skills.list` RPC. */
    suspend fun listSkills(): Result<List<P2DirectoryParsing.SkillRow>> =
        resultOrThrow(rpc("skills.manage", mapOf("action" to "list")), "skills.manage") { P2DirectoryParsing.parseSkills(it) }

    /** skills.manage action=browse — the full catalog, paged. */
    suspend fun browseSkills(page: Int, pageSize: Int = 20): Result<List<P2DirectoryParsing.SkillRow>> =
        resultOrThrow(rpc("skills.manage", mapOf("action" to "browse", "page" to page, "page_size" to pageSize)), "skills.manage") {
            P2DirectoryParsing.parseSkills(it)
        }

    /** skills.manage action=inspect — detail for one skill (CAP-06). */
    suspend fun inspectSkill(name: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("skills.manage", mapOf("action" to "inspect", "query" to name)), "skills.manage") {
            @Suppress("UNCHECKED_CAST")
            (it["info"] as? Map<String, Any?>) ?: emptyMap()
        }

    suspend fun listPlugins(): Result<List<P2DirectoryParsing.PluginRow>> =
        resultOrThrow(rpc("plugins.list"), "plugins.list") { P2DirectoryParsing.parsePlugins(it) }

    suspend fun listConnectors(): Result<List<P2DirectoryParsing.ConnectorRow>> =
        resultOrThrow(rpc("connectors.list"), "connectors.list") { P2DirectoryParsing.parseConnectors(it) }

    /** MCP servers live under mcp.servers.list, NOT connectors.list (CAP-07). */
    suspend fun listMcpServers(): Result<List<P2DirectoryParsing.McpServerRow>> =
        resultOrThrow(rpc("mcp.servers.list"), "mcp.servers.list") { P2DirectoryParsing.parseMcpServers(it) }

    // ------------------------------------------------------------ Agents (R-13, R-16, CC-05)

    /** Own subagents only — the server filters by owner_session_id (methods_subagents.py:53). */
    suspend fun listSubagents(sessionId: String): Result<P2DirectoryParsing.SubagentList> =
        resultOrThrow(rpc("subagent.list", mapOf("session_id" to sessionId)), "subagent.list") {
            P2DirectoryParsing.parseSubagents(it)
        }

    suspend fun listAgents(): Result<List<P2DirectoryParsing.AgentRow>> =
        resultOrThrow(rpc("agents.list"), "agents.list") { P2DirectoryParsing.parseAgents(it) }

    /** Live tail of one subagent's run events (CC-05 agent log). */
    suspend fun tailSubagent(sessionId: String): Result<String> =
        resultOrThrow(rpc("subagent.tail", mapOf("session_id" to sessionId)), "subagent.tail") {
            (it["tail"] as? String) ?: (it["output"] as? String) ?: ""
        }

    /** Session event log since a cursor (CC-05 agent log). */
    suspend fun sessionEventsSince(sessionId: String, since: Long = 0): Result<List<Map<String, Any?>>> =
        resultOrThrow(rpc("session.events.since", mapOf("session_id" to sessionId, "since" to since)), "session.events.since") {
            P2DirectoryParsing.parseEventList(it)
        }

    // ------------------------------------------------------------ Sessions (C-01, C-05, CC-01)

    /** Claims-filtered: the server returns only the caller's own sessions. */
    suspend fun listSessions(limit: Int = 200, includeHidden: Boolean = false): Result<List<P2DirectoryParsing.SessionRow>> =
        resultOrThrow(rpc("session.list", mapOf("limit" to limit, "include_hidden" to includeHidden)), "session.list") {
            P2DirectoryParsing.parseSessions(it)
        }

    suspend fun sessionHistory(sessionId: String): Result<List<Map<String, Any?>>> =
        resultOrThrow(rpc("session.history", mapOf("session_id" to sessionId)), "session.history") {
            P2DirectoryParsing.parseEventList(it)
        }

    suspend fun sessionStatus(sessionId: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("session.status", mapOf("session_id" to sessionId)), "session.status") { it }

    // ------------------------------------------------------------ Session import (R-02, SI-01 — admin-only)

    suspend fun listForeignSessions(source: String? = null, offset: Int = 0, limit: Int = 25): Result<List<Map<String, Any?>>> =
        resultOrThrow(
            rpc("session.foreign.list", mapOf("source" to source, "offset" to offset, "limit" to limit)), "session.foreign.list"
        ) { P2DirectoryParsing.parseEventList(it) }

    suspend fun previewForeignSession(id: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("session.foreign.preview", mapOf("id" to id)), "session.foreign.preview") { it }

    suspend fun importForeignSession(id: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("session.foreign.import", mapOf("id" to id)), "session.foreign.import") { it }

    // ------------------------------------------------------------ Bots roster (B-01..B-23)

    /**
     * profiles.list — the roster. Live runs saw this time out after 30 s
     * (server.py _LONG_HANDLERS: skill-tree walk + state.db open), so the
     * caller ALWAYS shows the cached roster + Retry, never a spinner
     * forever. Timeout here is terminal for this attempt only.
     */
    suspend fun listProfiles(includeSessions: Boolean = true): Result<List<P2DirectoryParsing.BotProfile>> =
        resultOrThrow(
            rpc("profiles.list", mapOf("include_sessions" to includeSessions), timeoutMs = TurnProtocol.SUBMIT_TIMEOUT_MS), "profiles.list"
        ) { P2DirectoryParsing.parseProfiles(it) }

    /** profiles.create — params per methods_profiles.py:306. */
    suspend fun createBot(
        name: String,
        description: String? = null,
        model: String? = null,
        provider: String? = null
    ): Result<Map<String, Any?>> {
        val params = mutableMapOf<String, Any?>("name" to name)
        if (!description.isNullOrBlank()) params["description"] = description
        if (!model.isNullOrBlank()) params["model"] = model
        if (!provider.isNullOrBlank()) params["provider"] = provider
        return resultOrThrow(rpc("profiles.create", params), "profiles.create") { it }
    }

    /** profiles.configure — B-09 edit profile (exact params per profile schema). */
    suspend fun configureBot(name: String, fields: Map<String, Any?>): Result<Map<String, Any?>> =
        resultOrThrow(rpc("profiles.configure", mapOf("name" to name) + fields), "profiles.configure") { it }

    /**
     * profiles.set_asset — B-22 avatar editor. The method is traced
     * (contract + server.py:215); the asset payload shape was NOT traced
     * to source, so callers pass the documented {name, asset, data} shape
     * and the ViewModel surfaces a failure honestly instead of faking it.
     */
    suspend fun setBotAsset(name: String, asset: String, data: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("profiles.set_asset", mapOf("name" to name, "asset" to asset, "data" to data)), "profiles.set_asset") { it }

    /**
     * B-10 delete: NO profiles.delete RPC exists in the 262-method contract.
     * This function deliberately does NOT call anything — the UI shows the
     * honest "no delete endpoint" state. Kept as a named marker so a future
     * traced method has one place to land.
     */
    fun deleteBotUnsupported(): SelenaError.BridgeGap =
        SelenaError.BridgeGap("B-10", "لا توجد طريقة حذف بوت في عقد البوابة — profiles.delete غير موجودة")

    /** bot_relay.roster.sync — pushes other connections' agents for @ resolution. */
    suspend fun syncBotRelayRoster(): Result<Map<String, Any?>> =
        resultOrThrow(rpc("bot_relay.roster.sync"), "bot_relay.roster.sync") { it }

    // ------------------------------------------------------------ Groups (R-21, G-01..G-05, B-07/B-08/B-13/B-14/B-21)

    /** groups.list — admin only; normal users get 4031 -> Denied (never rows). */
    suspend fun listGroups(): Result<List<P2DirectoryParsing.GroupRow>> =
        resultOrThrow(rpc("groups.list"), "groups.list") { P2DirectoryParsing.parseGroups(it) }

    suspend fun groupState(groupId: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("groups.state", mapOf("group_id" to groupId)), "groups.state") { it }

    suspend fun groupLog(groupId: String): Result<List<Map<String, Any?>>> =
        resultOrThrow(rpc("groups.log", mapOf("group_id" to groupId)), "groups.log") { P2DirectoryParsing.parseEventList(it) }

    suspend fun createGroup(name: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("groups.create", mapOf("name" to name)), "groups.create") { it }

    suspend fun renameGroup(groupId: String, name: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("groups.rename", mapOf("group_id" to groupId, "name" to name)), "groups.rename") { it }

    suspend fun sendToGroup(groupId: String, text: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("groups.send", mapOf("group_id" to groupId, "text" to text)), "groups.send") { it }

    // ------------------------------------------------------------ Artifacts attach (R-08 — bytes only)

    /** file.attach — bytes only; a host path is denied server-side. */
    suspend fun attachFile(sessionId: String, name: String, base64Bytes: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("file.attach", mapOf("session_id" to sessionId, "name" to name, "data" to base64Bytes)), "file.attach") { it }

    suspend fun attachImage(sessionId: String, name: String, base64Bytes: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("image.attach", mapOf("session_id" to sessionId, "name" to name, "data" to base64Bytes)), "image.attach") { it }

    suspend fun attachPdf(sessionId: String, name: String, base64Bytes: String): Result<Map<String, Any?>> =
        resultOrThrow(rpc("pdf.attach", mapOf("session_id" to sessionId, "name" to name, "data" to base64Bytes)), "pdf.attach") { it }

    // ------------------------------------------------------------ Screen (C-02, B-16, B-17 — read-only)

    /** display.status — read-only snapshot (lease + runtime state). */
    suspend fun displayStatus(): Result<Map<String, Any?>> =
        resultOrThrow(rpc("display.status"), "display.status") { it }

    /** display.thumbnail — one JPEG grab; null data_url while stopped / human-held. */
    suspend fun displayThumbnail(): Result<Map<String, Any?>> =
        resultOrThrow(rpc("display.thumbnail"), "display.thumbnail") { it }

    /**
     * display.observe — mints a 30 s ticket for /api/display/ws + a
     * server-minted viewer id. Read-only watch; NEVER followed by
     * display.lease.acquire (control is 4031 for everyone).
     */
    suspend fun displayObserve(): Result<Map<String, Any?>> =
        resultOrThrow(rpc("display.observe"), "display.observe") { it }

    // ------------------------------------------------------------ Bot routines (B-15)

    /** cron.manage — bot routine board rows (cron itself is REST, R-11/P1). */
    suspend fun cronManage(action: String, params: Map<String, Any?> = emptyMap()): Result<Map<String, Any?>> =
        resultOrThrow(rpc("cron.manage", mapOf("action" to action) + params), "cron.manage") { it }
}

/** A 4031 denial, carried as a typed value (not an exception) so the UI can render the honest state. */
data class P2Denial(val method: String, val reasonAr: String)

/**
 * Pure parsing + state mapping — no Android, no network, JVM-unit-testable.
 * Mirrors TurnProtocol's discipline: an `error` field is a failure; a
 * missing/empty list is an empty list, never invented rows.
 */
object P2DirectoryParsing {

    data class ToolRow(val name: String, val toolset: String?, val description: String?)
    data class SkillRow(val name: String, val description: String?, val installed: Boolean?)
    data class PluginRow(val key: String, val name: String, val description: String?, val enabled: Boolean?)
    data class ConnectorRow(val name: String, val status: String?, val description: String?)
    data class McpServerRow(val name: String, val transport: String?, val enabled: Boolean?)
    data class AgentRow(val id: String, val label: String?, val status: String?)
    data class SubagentList(val subagents: List<Map<String, Any?>>, val delegations: List<Map<String, Any?>>)
    data class SessionRow(val id: String, val title: String?, val startedAt: Long?)
    data class BotProfile(val name: String, val displayName: String?, val description: String?, val model: String?, val skillCount: Int?)
    data class GroupRow(val id: String, val name: String?, val memberCount: Int?)

    /** 4031 -> denial; 401/403 -> auth; 4402 -> billing; else gateway. */
    fun rpcErrorToFailure(error: TurnProtocol.RpcError, method: String): Throwable = when (error.code) {
        4031 -> P2DeniedException(method, error.message.ifBlank { "غير مسموح لهذا الحساب" })
        401, 403 -> SelenaError.Auth()
        4402 -> SelenaError.Billing()
        else -> SelenaError.Gateway("$method -> ${error.code}: ${error.message.ifBlank { "رفضت البوابة الطلب" }}")
    }

    /** Maps a thrown failure to the UI denial state (4031 only). Null = not a denial. */
    fun denialOf(error: Throwable): P2Denial? {
        val denied = error as? P2DeniedException ?: return null
        return P2Denial(denied.method, denied.reasonAr)
    }

    /** The bots roster cache rule: a timed-out/failed refresh keeps the cached rows. */
    fun rosterAfterRefresh(cached: List<BotProfile>, result: Result<List<BotProfile>>): List<BotProfile> =
        result.getOrElse { cached }

    /** Generation tree: group subagents by their owner session id (lineage from methods_subagents.py). */
    fun generationTree(subagents: List<Map<String, Any?>>): Map<String, List<Map<String, Any?>>> =
        subagents.groupBy { (it["owner_session_id"] as? String) ?: "" }

    /** @ completions: roster names matching the typed prefix, cached data only. */
    fun mentionCompletions(roster: List<BotProfile>, prefix: String): List<BotProfile> {
        val p = prefix.trim().lowercase()
        if (p.isEmpty()) return roster
        return roster.filter {
            (it.displayName ?: it.name).lowercase().startsWith(p) || it.name.lowercase().contains(p)
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun rowsOf(result: Map<String, Any?>, vararg keys: String): List<Map<String, Any?>> {
        for (key in keys) {
            val v = result[key]
            if (v is List<*>) return v.filterIsInstance<Map<String, Any?>>()
        }
        return emptyList()
    }

    @Suppress("UNCHECKED_CAST")
    private fun str(row: Map<String, Any?>, vararg keys: String): String? {
        for (key in keys) {
            val v = row[key] as? String
            if (!v.isNullOrBlank()) return v
        }
        return null
    }

    fun parseToolsets(result: Map<String, Any?>, withTools: Boolean): List<ToolRow> {
        val out = mutableListOf<ToolRow>()
        for (row in rowsOf(result, "toolsets", "tools")) {
            val name = str(row, "name") ?: continue
            if (withTools) {
                val tools = (row["tools"] as? List<*>)?.filterIsInstance<Map<String, Any?>>() ?: emptyList()
                if (tools.isEmpty()) out += ToolRow(name, null, str(row, "description"))
                else for (t in tools) out += ToolRow(str(t, "name") ?: name, name, str(t, "description"))
            } else {
                out += ToolRow(name, null, str(row, "description"))
            }
        }
        return out
    }

    fun parseSkills(result: Map<String, Any?>): List<SkillRow> {
        val out = mutableListOf<SkillRow>()
        for (row in rowsOf(result, "skills", "results", "items")) {
            val name = str(row, "name") ?: continue
            out += SkillRow(name, str(row, "description", "summary"), row["installed"] as? Boolean)
        }
        return out
    }

    fun parsePlugins(result: Map<String, Any?>): List<PluginRow> {
        val out = mutableListOf<PluginRow>()
        for (row in rowsOf(result, "plugins")) {
            val key = str(row, "key", "name") ?: continue
            out += PluginRow(key, str(row, "name") ?: key, str(row, "description"), row["enabled"] as? Boolean)
        }
        return out
    }

    fun parseConnectors(result: Map<String, Any?>): List<ConnectorRow> {
        val out = mutableListOf<ConnectorRow>()
        for (row in rowsOf(result, "connectors", "accounts")) {
            val name = str(row, "name", "slug") ?: continue
            out += ConnectorRow(name, str(row, "status", "state"), str(row, "description"))
        }
        return out
    }

    fun parseMcpServers(result: Map<String, Any?>): List<McpServerRow> {
        val out = mutableListOf<McpServerRow>()
        for (row in rowsOf(result, "servers")) {
            val name = str(row, "name") ?: continue
            out += McpServerRow(name, str(row, "transport"), row["enabled"] as? Boolean)
        }
        return out
    }

    fun parseAgents(result: Map<String, Any?>): List<AgentRow> {
        val out = mutableListOf<AgentRow>()
        for (row in rowsOf(result, "processes", "agents")) {
            val id = str(row, "id", "name") ?: continue
            out += AgentRow(id, str(row, "label", "name"), str(row, "status", "state"))
        }
        return out
    }

    fun parseSubagents(result: Map<String, Any?>): SubagentList {
        @Suppress("UNCHECKED_CAST")
        val subs = (result["subagents"] as? List<*>)?.filterIsInstance<Map<String, Any?>>() ?: emptyList()
        @Suppress("UNCHECKED_CAST")
        val dels = (result["delegations"] as? List<*>)?.filterIsInstance<Map<String, Any?>>() ?: emptyList()
        return SubagentList(subs, dels)
    }

    fun parseSessions(result: Map<String, Any?>): List<SessionRow> {
        val out = mutableListOf<SessionRow>()
        for (row in rowsOf(result, "sessions")) {
            val id = str(row, "id", "session_id") ?: continue
            val started = (row["started_at"] as? Number)?.toLong()
            out += SessionRow(id, str(row, "title"), started)
        }
        return out
    }

    fun parseProfiles(result: Map<String, Any?>): List<BotProfile> {
        val out = mutableListOf<BotProfile>()
        for (row in rowsOf(result, "profiles")) {
            val name = str(row, "name") ?: continue
            val skills = (row["skill_count"] as? Number)?.toInt()
            out += BotProfile(name, str(row, "display_name"), str(row, "description"), str(row, "model"), skills)
        }
        return out
    }

    fun parseGroups(result: Map<String, Any?>): List<GroupRow> {
        val out = mutableListOf<GroupRow>()
        for (row in rowsOf(result, "groups")) {
            val id = str(row, "id", "group_id") ?: continue
            val members = (row["member_count"] as? Number)?.toInt()
                ?: ((row["members"] as? List<*>)?.size)
            out += GroupRow(id, str(row, "name", "title"), members)
        }
        return out
    }

    fun parseEventList(result: Map<String, Any?>): List<Map<String, Any?>> =
        rowsOf(result, "events", "messages", "history", "sessions", "items")

    /** Parses one raw JSON-RPC result frame into a plain map (test helper; same Gson as TurnProtocol). */
    fun parseResultJson(raw: String): Map<String, Any?> {
        val obj = runCatching { JsonParser.parseString(raw).asJsonObject }.getOrNull() ?: return emptyMap()
        val result = obj.get("result")?.takeIf { it.isJsonObject }?.asJsonObject ?: return emptyMap()
        return result.entrySet().associate { (k, v) -> k to jsonToAny(v) }
    }

    private fun jsonToAny(element: com.google.gson.JsonElement?): Any? = when {
        element == null || element.isJsonNull -> null
        element.isJsonPrimitive -> {
            val p = element.asJsonPrimitive
            when {
                p.isString -> p.asString
                p.isBoolean -> p.asBoolean
                p.isNumber -> p.asNumber
                else -> p.asString
            }
        }
        element.isJsonObject -> element.asJsonObject.entrySet().associate { (k, v) -> k to jsonToAny(v) }
        element.isJsonArray -> element.asJsonArray.map { jsonToAny(it) }
        else -> null
    }
}

/** Thrown for a 4031 denial so the ViewModel can render the honest gated state. */
class P2DeniedException(val method: String, val reasonAr: String) :
    RuntimeException("denied $method: $reasonAr")
