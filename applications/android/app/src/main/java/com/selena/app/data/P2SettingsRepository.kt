package com.selena.app.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.selena.app.network.GatewaySocket
import com.selena.app.network.TurnProtocol
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

private val Context.p2DataStore: DataStore<Preferences> by preferencesDataStore(name = "p2_settings")

/**
 * P2 settings slice — the WS-only config routes (GAP-INVENTORY.md P2, 47 rows).
 *
 * Wire facts, all traced read-only from the live host 2026-11-14 (never guessed):
 *  - `config.get` (tui_gateway/methods_config.py:298) answers a WHITELIST of
 *    getters only: provider, project, full, prompt, skin, indicator,
 *    personality, reasoning, fast, daybreak, busy, approval_mode,
 *    approvals.mode, details_mode, thinking_mode, density, theme, statusbar,
 *    focus, mouse, mtime. Unknown key -> JSON-RPC 4002.
 *  - `config.set` (tui_gateway/methods_config_set.py:589) setters: model,
 *    fast, yolo, reasoning, approval_mode, approvals.mode, details_mode,
 *    thinking_mode, density, battery, timestamps, theme, statusbar, mouse,
 *    indicator, voice.voice_chat_mode, cwd/terminal.cwd/workdir, prompt,
 *    personality, skin, daybreak, busy, verbose, focus (+ display toggles,
 *    details_mode.*). Unknown key -> 4002. Session-scoped keys:
 *    model, fast, yolo, reasoning.
 *  - §36 (tui_gateway/selena_isolation.py:492-520, 696-716): a NORMAL user may
 *    `config.get` every key EXCEPT full / prompt / profile (4031), and may
 *    `config.set` ONLY model / fast / reasoning / yolo — session-scoped, never
 *    scope=global (4031). Every other config write is admin-only.
 *  - The webapp's config-schema pages do NOT use this WS for the full schema:
 *    they read/write the whole record via REST `GET/PUT /api/config`
 *    (webapp/app/hooks/use-config-record.ts:15, admin-gated REST twin) with
 *    field names from webapp/app/settings/config-subpages.ts. The field names
 *    ARE traced (see [P2Settings.fieldForRef]); the WS path for a normal user
 *    is DENIED (4031) — so those rows persist locally + outbox and render
 *    their honest gated state, never fake server values.
 *  - `session.list` (methods_session.py:593) — claims-filtered server-side
 *    (selena_isolation.py:814: rows filtered to owner == caller).
 *  - `plugins.list` (methods_tools.py:268) + `plugins.manage` list action
 *    (methods_tools.py:1939; list-only carve-out for normal users,
 *    selena_isolation.py:616-640; every other action admin-only).
 *  - `tools.list` (methods_tools.py:271) — toolsets with tools.
 *  - `vault.list` / `vault.sources` (methods_vault.py:45/63) — METADATA ONLY;
 *    passwords NEVER appear in any response. The client additionally drops
 *    any value/password/secret field if one ever arrives (see [P2Settings.maskSecret]).
 *  - `approval.pending` / `approval.respond` (methods_prompt.py:1555/1575),
 *    session-scoped.
 *  - Keys (S-14/S-72/S-73): env vars via REST `GET /api/env`
 *    (webapp/api/config.ts:205, desktop `hermesDesktop.api`) — NO gateway WS
 *    method exists. Gated on the WS path; values shown masked only, never
 *    revealed (reveal is POST /api/env/reveal — not called here).
 *  - Notifications (S-15/S-58/S-59): webapp client-local stores only
 *    (browser-notification-permission, completion-sound, haptics,
 *    native-notifications) — local-only, no WS method.
 *  - About (S-10): `$desktopVersion` client store — local-only.
 *  - Terminal rows (S-35/S-50): the terminal is NOT opened to users —
 *    honest gated state, no terminal surface.
 *
 * Persistence: this slice owns its own DataStore file (`p2_settings`) —
 * cached values + a JSON outbox. It does NOT touch Room (AppDatabase is a
 * shared file owned by the coordinator) or SettingsStore. A write is:
 * persist locally first, then send on the WS when (and only when) the key is
 * normal-user-settable AND a runtime session id is available (session-scoped
 * writes need a session; without one the write stays local-only — never a
 * sessionless write that could land on the global profile default).
 */
object P2Settings {

    /** Fixed mask — never length-revealing, never the real value. */
    const val MASK: String = "••••••••"

    /** Normal-user `config.set` allowlist (selena_isolation.py:512). */
    val NORMAL_USER_SET_KEYS: Set<String> = setOf("model", "fast", "reasoning", "yolo")

    /** Normal-user `config.get` denylist (selena_isolation.py:499-505). */
    val NORMAL_USER_GET_BLOCKED: Set<String> = setOf("full", "prompt", "profile")

    /** Gateway `config.get` getters (methods_config.py:268-296). */
    val GATEWAY_GETTERS: Set<String> = setOf(
        "provider", "project", "full", "prompt", "skin", "indicator",
        "personality", "reasoning", "fast", "daybreak", "busy",
        "approval_mode", "approvals.mode", "details_mode", "thinking_mode",
        "density", "theme", "statusbar", "focus", "mouse", "mtime"
    )

    /** Gateway `config.set` setters (methods_config_set.py:589 + _CONFIG_SETTERS). */
    val GATEWAY_SETTERS: Set<String> = setOf(
        "model", "fast", "yolo", "reasoning", "approval_mode", "approvals.mode",
        "details_mode", "thinking_mode", "density", "battery", "timestamps",
        "theme", "statusbar", "mouse", "indicator", "voice.voice_chat_mode",
        "cwd", "terminal.cwd", "workdir", "prompt", "personality", "skin",
        "daybreak", "busy", "verbose", "focus"
    )

    /**
     * One traced config-schema field: its webapp field name (config-subpages.ts),
     * whether the gateway WS can read it for a normal user, and whether the
     * gateway WS can write it for a normal user.
     */
    data class Field(
        val key: String,
        /** Gateway WS read for a normal user: true / false (4031 / no getter). */
        val wsReadable: Boolean,
        /** Gateway WS write for a normal user: true only for model/fast/reasoning/yolo. */
        val wsWritable: Boolean
    )

    private fun field(key: String): Field = Field(
        key = key,
        wsReadable = key in GATEWAY_GETTERS && key !in NORMAL_USER_GET_BLOCKED,
        wsWritable = key in NORMAL_USER_SET_KEYS
    )

    /**
     * Traced fields per inventory ref, from
     * /opt/selena-web/src/webapp/app/settings/config-subpages.ts (exact field
     * names + prefixes). A prefix entry (e.g. `memory.`) means "every field
     * under that prefix on that page" — the page renders whatever fields the
     * cached record holds under it, and no field name is invented.
     */
    val FIELDS_BY_REF: Map<String, List<Field>> = mapOf(
        "S-01" to listOf("model", "model_context_length", "agent.reasoning_effort", "agent.service_tier", "reasoning", "fast").map(::field),
        "S-02" to listOf("display.personality", "timezone", "display.show_reasoning", "agent.image_input_mode").map(::field),
        "S-04" to listOf("terminal.cwd", "terminal.persistent_shell", "terminal.env_passthrough", "code_execution.mode", "file_read_max_chars").map(::field),
        "S-05" to listOf("command_allowlist", "approvals.mode").map(::field),
        "S-06" to listOf("browser.use_real_profile", "browser.allow_private_urls", "browser.auto_local_for_private_urls").map(::field),
        "S-07" to listOf("memory.", "context.", "compression.", "auxiliary.compression.").map(::field),
        "S-08" to listOf("voice.voice_chat_mode", "voice.max_recording_seconds", "voice.client_direct", "stt.", "tts.", "voice.auto_tts").map(::field),
        "S-09" to listOf("agent.max_turns", "agent.api_max_retries", "agent.service_tier", "toolsets", "agent.tool_use_enforcement", "terminal.", "tool_output.", "checkpoints.", "updates.").map(::field),
        "S-32" to listOf("display.personality", "timezone", "display.show_reasoning", "personality").map(::field),
        "S-33" to listOf("agent.image_input_mode").map(::field),
        "S-34" to listOf("terminal.cwd", "desktop.repo_scan_").map(::field),
        "S-35" to emptyList(),
        "S-36" to listOf("code_execution.mode", "file_read_max_chars").map(::field),
        "S-37" to listOf("command_allowlist", "approvals.mode").map(::field),
        "S-38" to listOf("security.").map(::field),
        "S-39" to listOf("checkpoints.").map(::field),
        "S-40" to listOf("browser.use_real_profile").map(::field),
        "S-41" to listOf("browser.allow_private_urls", "browser.auto_local_for_private_urls").map(::field),
        "S-42" to listOf("memory.").map(::field),
        "S-43" to listOf("context.", "compression.", "auxiliary.compression.").map(::field),
        "S-44" to listOf("voice.voice_chat_mode", "voice.max_recording_seconds", "voice.client_direct", "voice.gpt_live.").map(::field),
        "S-45" to listOf("stt.").map(::field),
        "S-46" to listOf("voice.auto_tts", "tts.").map(::field),
        "S-47" to listOf("updates.").map(::field),
        "S-48" to listOf("agent.max_turns", "agent.api_max_retries", "agent.service_tier").map(::field),
        "S-49" to listOf("toolsets", "agent.tool_use_enforcement").map(::field),
        "S-50" to emptyList(),
        "S-51" to listOf("tool_output.", "checkpoints.").map(::field)
    )

    /** Every ref this slice owns (47 rows). */
    val OWNED_REFS: Set<String> = setOf(
        "R-03", "S-01", "S-02", "S-03", "S-04", "S-05", "S-06", "S-07", "S-08",
        "S-09", "S-10", "S-12", "S-14", "S-15", "S-16", "S-18", "S-19", "S-20",
        "S-32", "S-33", "S-34", "S-35", "S-36", "S-37", "S-38", "S-39", "S-40",
        "S-41", "S-42", "S-43", "S-44", "S-45", "S-46", "S-47", "S-48", "S-49",
        "S-50", "S-51", "S-58", "S-59", "S-60", "S-61", "S-62", "S-63", "S-72",
        "S-73", "S-74"
    )

    /** A config key is a prefix entry (ends with '.') — matched, never expanded into invented fields. */
    fun isPrefixKey(key: String): Boolean = key.endsWith(".")

    /** Mask a secret for display. Always the fixed mask — never the value, never its length. */
    fun maskSecret(@Suppress("UNUSED_PARAMETER") value: String?): String = MASK

    /** True when a display value must be masked (secret-bearing key names). */
    fun isSecretKey(key: String): Boolean {
        val k = key.lowercase()
        return "password" in k || "secret" in k || "token" in k || "api_key" in k ||
            "apikey" in k || "credential" in k || k == "key" || k.endsWith(".key")
    }

    /**
     * Builds `config.set` params, or null when the write must NOT be sent.
     * Fail-closed: a key outside the normal-user allowlist, a global scope,
     * or a missing runtime session id all return null — the caller persists
     * locally instead and never touches the wire.
     */
    fun buildConfigSetParams(key: String, value: String, runtimeSessionId: String?): Map<String, Any?>? {
        if (key !in NORMAL_USER_SET_KEYS) return null
        if (runtimeSessionId.isNullOrBlank()) return null
        return mapOf("key" to key, "value" to value, "session_id" to runtimeSessionId)
    }

    // ------------------------------------------------------------ result parsing

    data class SessionRow(val id: String, val title: String?, val archived: Boolean)
    data class PluginRow(val key: String, val name: String, val version: String?, val enabled: Boolean, val description: String?, val status: String?)
    data class ToolsetRow(val name: String, val toolNames: List<String>)
    data class VaultItem(val id: String, val kind: String?, val label: String?, val origin: String?, val identifier: String?, val backend: String?)
    data class VaultSource(val name: String, val displayName: String?, val enabled: Boolean, val needsUnlock: Boolean, val unlocked: Boolean, val installed: Boolean)
    data class ApprovalRow(val requestId: String, val kind: String?, val summary: String?)

    private fun asString(v: Any?): String? = when (v) {
        is String -> v
        is Number, is Boolean -> v.toString()
        else -> null
    }

    private fun asBool(v: Any?, default: Boolean = false): Boolean = when (v) {
        is Boolean -> v
        is String -> v.equals("true", ignoreCase = true)
        is Number -> v.toInt() != 0
        else -> default
    }

    @Suppress("UNCHECKED_CAST")
    private fun asListOfMaps(v: Any?): List<Map<String, Any?>> =
        (v as? List<*>)?.mapNotNull { it as? Map<String, Any?> } ?: emptyList()

    /** `session.list` result -> rows. Server claims-filters (selena_isolation.py:814);
     * the client keeps only rows with a non-blank id and never invents an owner. */
    fun parseSessions(result: Map<String, Any?>): List<SessionRow> =
        asListOfMaps(result["sessions"]).mapNotNull { row ->
            val id = asString(row["id"] ?: row["session_id"] ?: row["stored_session_id"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            SessionRow(id = id, title = asString(row["title"]), archived = asBool(row["archived"]))
        }

    /** `plugins.manage` list rows (rich) — falls back to the thin `plugins.list` shape. */
    fun parsePlugins(result: Map<String, Any?>): List<PluginRow> {
        val rows = asListOfMaps(result["plugins"])
        if (rows.isEmpty()) return emptyList()
        return rows.mapNotNull { row ->
            val name = asString(row["name"] ?: row["key"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            PluginRow(
                key = asString(row["key"]) ?: name,
                name = name,
                version = asString(row["version"]),
                enabled = asBool(row["enabled"], true),
                description = asString(row["description"]),
                status = asString(row["status"])
            )
        }
    }

    /** `tools.list` result -> toolsets with their tool names. */
    fun parseToolsets(result: Map<String, Any?>): List<ToolsetRow> =
        asListOfMaps(result["toolsets"]).mapNotNull { row ->
            val name = asString(row["name"] ?: row["id"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val tools = asListOfMaps(row["tools"]).mapNotNull { asString(it["name"]) }
            ToolsetRow(name = name, toolNames = tools)
        }

    /**
     * `vault.list` items -> metadata rows. Any value/password/secret field in
     * a row is DROPPED here (never parsed, never displayed) — the server
     * promises metadata-only (methods_vault.py:45), this is the second lock.
     */
    fun parseVaultItems(result: Map<String, Any?>): List<VaultItem> =
        asListOfMaps(result["items"]).mapNotNull { row ->
            val id = asString(row["id"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            VaultItem(
                id = id,
                kind = asString(row["kind"]),
                label = asString(row["label"]),
                origin = asString(row["origin"]),
                identifier = asString(row["identifier"]),
                backend = asString(row["backend"])
            )
        }

    /** `vault.sources` result -> source rows. */
    fun parseVaultSources(result: Map<String, Any?>): List<VaultSource> =
        asListOfMaps(result["sources"]).mapNotNull { row ->
            val name = asString(row["name"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            VaultSource(
                name = name,
                displayName = asString(row["display_name"]),
                enabled = asBool(row["enabled"], true),
                needsUnlock = asBool(row["needs_unlock"]),
                unlocked = asBool(row["unlocked"]),
                installed = asBool(row["installed"], true)
            )
        }

    /** `approval.pending` result -> pending approval rows. */
    fun parseApprovals(result: Map<String, Any?>): List<ApprovalRow> {
        val rows = asListOfMaps(result["approvals"] ?: result["pending"] ?: result["items"])
        return rows.mapNotNull { row ->
            val id = asString(row["request_id"] ?: row["id"])?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            ApprovalRow(
                requestId = id,
                kind = asString(row["kind"] ?: row["type"]),
                summary = asString(row["summary"] ?: row["text"] ?: row["description"])
            )
        }
    }

    /** Extract a display value from a `config.get` result: `value`, else `model` (provider getter). */
    fun parseConfigValue(result: Map<String, Any?>, key: String): String? {
        val raw = result["value"] ?: if (key == "provider") result["model"] else null
        return asString(raw)
    }
}

/** Outcome of a P2 settings operation. Gated is honest, not an error to retry. */
sealed class P2Result<out T> {
    data class Ok<T>(val value: T) : P2Result<T>()
    /** Server (or client fail-closed rule) refuses this for a normal user — show the honest state. */
    data class Gated(val reasonAr: String, val code: Int? = null) : P2Result<Nothing>()
    /** Saved locally only (outbox) — no wire attempt was made or it failed. */
    data class LocalOnly<T>(val value: T, val noteAr: String) : P2Result<T>()
    data class Failed(val error: SelenaError) : P2Result<Nothing>()
}

data class P2OutboxItem(val key: String, val value: String, val createdAt: Long)

/**
 * P2 settings repository — DataStore cache + outbox, gateway WS for the
 * allowlisted methods. Never edits shared files; never sends a denied call.
 */
class P2SettingsRepository(
    private val context: Context,
    private val gatewayProvider: () -> GatewaySocket?
) {
    private val gson = Gson()
    private val outboxType = object : TypeToken<List<P2OutboxItem>>() {}.type

    // ------------------------------------------------------------ WS plumbing

    private suspend fun rpc(
        method: String,
        params: Map<String, Any?> = emptyMap(),
        timeoutMs: Long = TurnProtocol.SUBMIT_TIMEOUT_MS
    ): TurnProtocol.RpcOutcome {
        val gw = gatewayProvider() ?: return TurnProtocol.RpcOutcome.Transport("no socket")
        return suspendCancellableCoroutine { cont ->
            gw.call(method, params, timeoutMs) { outcome -> cont.resume(outcome) }
        }
    }

    private fun mapOutcome(outcome: TurnProtocol.RpcOutcome, whatAr: String): P2Result<Map<String, Any?>> = when (outcome) {
        is TurnProtocol.RpcOutcome.Ok -> P2Result.Ok(outcome.result)
        is TurnProtocol.RpcOutcome.Err -> when (outcome.error.code) {
            4031 -> P2Result.Gated("الخادم يرفض هذا الإجراء لحساب عادي (4031) — $whatAr.", 4031)
            4001, 4007 -> P2Result.Failed(SelenaError.Gateway("انتهت هذه الجلسة على الخادم — ابدأ جلسة جديدة."))
            4002 -> P2Result.Gated("المفتاح غير معروف على البوابة (4002) — $whatAr.", 4002)
            401, 403 -> P2Result.Failed(SelenaError.Auth())
            else -> P2Result.Failed(SelenaError.Gateway(outcome.error.message.ifBlank { null }))
        }
        is TurnProtocol.RpcOutcome.Transport -> P2Result.Failed(SelenaError.Offline())
    }

    // ------------------------------------------------------------ local cache + outbox

    private fun cacheKey(key: String) = stringPreferencesKey("cache:$key")
    private fun localKey(name: String) = stringPreferencesKey("local:$name")
    private fun localBoolKey(name: String) = booleanPreferencesKey("local:$name")

    suspend fun cachedValue(key: String): String? =
        context.p2DataStore.data.first()[cacheKey(key)]

    suspend fun cachedValues(keys: List<String>): Map<String, String> {
        val prefs = context.p2DataStore.data.first()
        return keys.mapNotNull { k -> prefs[cacheKey(k)]?.let { k to it } }.toMap()
    }

    private suspend fun saveCachedValue(key: String, value: String) {
        context.p2DataStore.edit { it[cacheKey(key)] = value }
    }

    suspend fun localText(name: String): String? =
        context.p2DataStore.data.first()[localKey(name)]

    suspend fun setLocalText(name: String, value: String) {
        context.p2DataStore.edit { it[localKey(name)] = value }
    }

    suspend fun localToggle(name: String): Boolean? =
        context.p2DataStore.data.first()[localBoolKey(name)]

    suspend fun setLocalToggle(name: String, value: Boolean) {
        context.p2DataStore.edit { it[localBoolKey(name)] = value }
    }

    suspend fun pendingOutbox(): List<P2OutboxItem> {
        val raw = context.p2DataStore.data.first()[stringPreferencesKey("outbox")] ?: return emptyList()
        return runCatching { gson.fromJson<List<P2OutboxItem>>(raw, outboxType) }.getOrNull() ?: emptyList()
    }

    private suspend fun saveOutbox(items: List<P2OutboxItem>) {
        context.p2DataStore.edit { it[stringPreferencesKey("outbox")] = gson.toJson(items) }
    }

    private suspend fun enqueueOutbox(key: String, value: String) {
        val items = pendingOutbox().filterNot { it.key == key } + P2OutboxItem(key, value, System.currentTimeMillis())
        saveOutbox(items)
    }

    // ------------------------------------------------------------ config get/set

    /** Read one config value. `model` reads via `config.get provider` (returns {model, ...}). */
    suspend fun readConfigValue(key: String): P2Result<String?> {
        if (key in P2Settings.NORMAL_USER_GET_BLOCKED) {
            return P2Result.Gated("الخادم يمنع قراءة هذا المفتاح لحساب عادي (4031) — تُعرض القيمة المحفوظة محليًا فقط.", 4031)
        }
        val getKey = if (key == "model") "provider" else key
        if (getKey !in P2Settings.GATEWAY_GETTERS) {
            return P2Result.Gated("لا توجد قراءة WS لهذا المفتاح على البوابة — القيمة من سجل الإعدادات (GET /api/config، للمشرف فقط).", null)
        }
        return when (val out = mapOutcome(rpc("config.get", mapOf("key" to getKey)), "قراءة $key")) {
            is P2Result.Ok -> {
                val value = P2Settings.parseConfigValue(out.value, getKey)
                if (value != null) saveCachedValue(key, value)
                P2Result.Ok(value)
            }
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(null, out.noteAr)
        }
    }

    /**
     * Write one config value: persist locally first, then send `config.set`
     * ONLY when the key is normal-user-settable AND a runtime session id is
     * available. Anything else stays local-only (outbox) — never sent.
     */
    suspend fun writeConfigValue(key: String, value: String, runtimeSessionId: String?): P2Result<Unit> {
        saveCachedValue(key, value)
        val params = P2Settings.buildConfigSetParams(key, value, runtimeSessionId)
        if (params == null) {
            enqueueOutbox(key, value)
            val note = if (key !in P2Settings.NORMAL_USER_SET_KEYS)
                "هذا المفتاح يُحفظ محليًا فقط — الخادم يسمح لحساب عادي بكتابة model / fast / reasoning / yolo فقط."
            else
                "حُفظ محليًا — سيُرسل عند فتح جلسة (الكتابة المحدودة بالجلسة تحتاج معرّف جلسة حي)."
            return P2Result.LocalOnly(Unit, note)
        }
        return when (val out = mapOutcome(rpc("config.set", params), "كتابة $key")) {
            is P2Result.Ok -> {
                saveOutbox(pendingOutbox().filterNot { it.key == key })
                P2Result.Ok(Unit)
            }
            is P2Result.Gated -> {
                // Server refused: keep the local value + outbox (do not lose the edit).
                P2Result.Gated(out.reasonAr, out.code)
            }
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(Unit, out.noteAr)
        }
    }

    /** Drain the outbox on reconnect: only allowlisted keys with a live runtime session id are sent. */
    suspend fun syncPendingWrites(runtimeSessionId: String?): P2Result<Int> {
        if (runtimeSessionId.isNullOrBlank()) return P2Result.LocalOnly(0, "لا توجد جلسة حية — تبقى الكتابات المعلّقة محليًا.")
        var sent = 0
        var remaining = pendingOutbox()
        for (item in pendingOutbox()) {
            val params = P2Settings.buildConfigSetParams(item.key, item.value, runtimeSessionId) ?: continue
            when (val out = mapOutcome(rpc("config.set", params), "مزامنة ${item.key}")) {
                is P2Result.Ok -> {
                    sent++
                    remaining = remaining.filterNot { it.key == item.key }
                }
                is P2Result.Gated -> {
                    // 4031: drop from outbox, keep the local value (it is local-only by policy).
                    remaining = remaining.filterNot { it.key == item.key }
                }
                else -> { /* transport/auth: keep pending for the next reconnect */ }
            }
        }
        saveOutbox(remaining)
        return P2Result.Ok(sent)
    }

    // ------------------------------------------------------------ sessions

    /** `session.list` — claims-filtered server-side (selena_isolation.py:814). */
    suspend fun listSessions(limit: Int = 200): P2Result<List<P2Settings.SessionRow>> =
        when (val out = mapOutcome(rpc("session.list", mapOf("limit" to limit)), "قائمة الجلسات")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parseSessions(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }

    // ------------------------------------------------------------ plugins

    /**
     * Plugins, list-only. `plugins.manage` list first (rich rows: key /
     * description / source / status); thin `plugins.list` as fallback.
     * Any other `plugins.manage` action is admin-only — never attempted.
     */
    suspend fun listPlugins(): P2Result<List<P2Settings.PluginRow>> {
        val manage = mapOutcome(rpc("plugins.manage", mapOf("action" to "list")), "قائمة الإضافات")
        if (manage is P2Result.Ok) {
            val rows = P2Settings.parsePlugins(manage.value)
            if (rows.isNotEmpty()) return P2Result.Ok(rows)
        }
        if (manage is P2Result.Failed) return P2Result.Failed(manage.error)
        return when (val out = mapOutcome(rpc("plugins.list"), "قائمة الإضافات")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parsePlugins(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }
    }

    // ------------------------------------------------------------ tools

    /** `tools.list` — toolsets with tools (methods_tools.py:271). */
    suspend fun listToolsets(): P2Result<List<P2Settings.ToolsetRow>> =
        when (val out = mapOutcome(rpc("tools.list"), "قائمة الأدوات")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parseToolsets(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }

    // ------------------------------------------------------------ vault

    /** `vault.list` — metadata only; secrets never arrive (methods_vault.py:45). */
    suspend fun listVaultItems(): P2Result<List<P2Settings.VaultItem>> =
        when (val out = mapOutcome(rpc("vault.list"), "قائمة الخزنة")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parseVaultItems(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }

    /** `vault.sources` — external manager status (methods_vault.py:63). */
    suspend fun listVaultSources(): P2Result<List<P2Settings.VaultSource>> =
        when (val out = mapOutcome(rpc("vault.sources"), "مصادر الخزنة")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parseVaultSources(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }

    /** `vault.source.set` — enable/disable an external manager (methods_vault.py:81). */
    suspend fun setVaultSource(name: String, enabled: Boolean): P2Result<Unit> =
        when (val out = mapOutcome(rpc("vault.source.set", mapOf("name" to name, "enabled" to enabled)), "تبديل مصدر الخزنة")) {
            is P2Result.Ok -> P2Result.Ok(Unit)
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(Unit, out.noteAr)
        }

    // ------------------------------------------------------------ approvals

    /** `approval.pending` — session-scoped (methods_prompt.py:1555). */
    suspend fun pendingApprovals(runtimeSessionId: String): P2Result<List<P2Settings.ApprovalRow>> =
        when (val out = mapOutcome(rpc("approval.pending", mapOf("session_id" to runtimeSessionId)), "الموافقات المعلّقة")) {
            is P2Result.Ok -> P2Result.Ok(P2Settings.parseApprovals(out.value))
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(emptyList(), out.noteAr)
        }

    /** `approval.respond` — choice approve/deny (+ all), session-scoped (methods_prompt.py:1575). */
    suspend fun respondApproval(runtimeSessionId: String, requestId: String, choice: String, all: Boolean = false): P2Result<Unit> =
        when (val out = mapOutcome(
            rpc("approval.respond", mapOf("session_id" to runtimeSessionId, "request_id" to requestId, "choice" to choice, "all" to all)),
            "الرد على الموافقة"
        )) {
            is P2Result.Ok -> P2Result.Ok(Unit)
            is P2Result.Gated -> P2Result.Gated(out.reasonAr, out.code)
            is P2Result.Failed -> P2Result.Failed(out.error)
            is P2Result.LocalOnly -> P2Result.LocalOnly(Unit, out.noteAr)
        }
}
