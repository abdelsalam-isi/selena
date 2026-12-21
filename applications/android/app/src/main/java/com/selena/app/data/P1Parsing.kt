package com.selena.app.data

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.selena.app.network.CronRun
import com.selena.app.network.MediaEntry

/**
 * P1 pure parsing — JVM-testable, no Android imports (same rule as
 * TurnProtocol). Tolerant by design: every shape that was NOT pinned
 * field-for-field in live source is read through candidate keys, and a
 * missing/unparseable value yields null/empty — never invented data.
 *
 * Pinned shapes (see HermesApi.kt header): status, logs, cron jobs,
 * analytics, profiles, messaging platforms, media entries, webhooks,
 * memory status, model info/set, credential pool envelope.
 * Unpinned (tolerant parse): model-options payload, auxiliary/moa payloads,
 * projects tree, cron runs envelope, system stats.
 */

data class ProjectTreeNode(
    val name: String,
    val path: String?,
    val kind: String, // "folder" | "project" | "profile"
    val children: List<ProjectTreeNode> = emptyList()
)

data class ModelProviderOption(
    val providerId: String,
    val providerLabel: String?,
    val modelId: String,
    val modelLabel: String?,
    val baseUrl: String?,
    val configured: Boolean?
)

data class ModelOptionGroup(
    val providerId: String,
    val providerLabel: String?,
    val models: List<ModelProviderOption>
)

data class AuxModelSlot(
    val task: String,
    val label: String?,
    val provider: String?,
    val model: String?,
    val baseUrl: String?
)

data class CredentialPoolSummary(
    val provider: String,
    val entryCount: Int,
    val entryIndexes: List<Int>
)

object P1Parsing {

    // ------------------------------------------------------------ small helpers

    fun str(obj: JsonObject?, vararg keys: String): String? {
        if (obj == null) return null
        for (key in keys) {
            val el = obj.get(key) ?: continue
            if (el.isJsonPrimitive && el.asJsonPrimitive.isString) {
                val v = el.asString
                if (v.isNotBlank()) return v
            }
            if (el.isJsonPrimitive && el.asJsonPrimitive.isNumber) return el.asString
        }
        return null
    }

    fun bool(obj: JsonObject?, vararg keys: String): Boolean? {
        if (obj == null) return null
        for (key in keys) {
            val el = obj.get(key) ?: continue
            if (el.isJsonPrimitive && el.asJsonPrimitive.isBoolean) return el.asBoolean
        }
        return null
    }

    fun long(obj: JsonObject?, vararg keys: String): Long? {
        if (obj == null) return null
        for (key in keys) {
            val el = obj.get(key) ?: continue
            if (el.isJsonPrimitive && el.asJsonPrimitive.isNumber) {
                return runCatching { el.asLong }.getOrNull()
            }
        }
        return null
    }

    fun obj(el: JsonElement?): JsonObject? =
        if (el != null && el.isJsonObject) el.asJsonObject else null

    fun arr(obj: JsonObject?, vararg keys: String): List<JsonElement> {
        if (obj == null) return emptyList()
        for (key in keys) {
            val el = obj.get(key) ?: continue
            if (el.isJsonArray) return el.asJsonArray.toList()
        }
        return emptyList()
    }

    fun parseObject(raw: String?): JsonObject? = runCatching {
        if (raw == null) null else JsonParser.parseString(raw).asJsonObject
    }.getOrNull()

    // ------------------------------------------------------------ HTTP mapping

    /** HTTP status -> typed error. 401 = session dead; 403 on an admin route =
     *  honest "admin only" (never a crash, never a silent empty list); 404 =
     *  endpoint missing; anything else = gateway. */
    fun mapHttpError(code: Int, route: String): SelenaError = when (code) {
        401 -> SelenaError.Auth()
        403 -> SelenaError.AdminDenied()
        404 -> SelenaError.Endpoint(code)
        429 -> SelenaError.Billing()
        else -> SelenaError.Gateway("الخادم ردّ بالرمز $code على $route.")
    }

    /** Admin-only gate error (client-side pre-check on repo.isSuperAdminFlow). */
    fun adminOnlyError(): SelenaError = SelenaError.AdminDenied()

    /** The typed predicate the P1 ViewModels branch on — never a substring check. */
    fun isAdminDenied(err: SelenaError): Boolean = err is SelenaError.AdminDenied

    // ------------------------------------------------------------ model options

    /**
     * Model-options payload (inventory.build_model_options_payload): the
     * `providers` list is pinned; each provider's model list is read through
     * the candidate keys `models` / `model_list` / `options`, each model
     * through `id` / `model` / `name`. A provider with no readable models is
     * kept as a group with an empty list (visible, honest) rather than dropped.
     */
    fun parseModelOptions(root: JsonObject?): List<ModelOptionGroup> {
        if (root == null) return emptyList()
        val providers = arr(root, "providers")
        if (providers.isEmpty()) return emptyList()
        return providers.mapNotNull { el ->
            val p = obj(el) ?: return@mapNotNull null
            val providerId = str(p, "id", "provider", "slug") ?: return@mapNotNull null
            val label = str(p, "label", "name", "display_name")
            val configured = bool(p, "configured", "is_configured", "authenticated")
            val baseUrl = str(p, "base_url", "baseUrl")
            val models = arr(p, "models", "model_list", "options").mapNotNull { mEl ->
                val m = obj(mEl) ?: return@mapNotNull null
                val modelId = str(m, "id", "model", "name") ?: return@mapNotNull null
                ModelProviderOption(
                    providerId = providerId,
                    providerLabel = label,
                    modelId = modelId,
                    modelLabel = str(m, "label", "display_name", "title"),
                    baseUrl = str(m, "base_url", "baseUrl") ?: baseUrl,
                    configured = bool(m, "configured") ?: configured
                )
            }
            ModelOptionGroup(providerId, label, models)
        }
    }

    /** Auxiliary slots: GET /api/model/auxiliary -> {tasks: [...], main: {...}}. */
    fun parseAuxiliary(root: JsonObject?): List<AuxModelSlot> {
        if (root == null) return emptyList()
        return arr(root, "tasks").mapNotNull { el ->
            val t = obj(el) ?: return@mapNotNull null
            val task = str(t, "task", "key", "id") ?: return@mapNotNull null
            AuxModelSlot(
                task = task,
                label = str(t, "label", "hint", "title"),
                provider = str(t, "provider"),
                model = str(t, "model"),
                baseUrl = str(t, "base_url", "baseUrl")
            )
        }
    }

    /** MoA config: GET /api/model/moa -> {slots/models..., enabled, fanout, ...}.
     *  Only the pinned top keys are surfaced; the slot map is returned raw. */
    fun parseMoa(root: JsonObject?): Pair<Boolean?, JsonObject?> {
        if (root == null) return null to null
        return bool(root, "enabled") to root
    }

    // ------------------------------------------------------------ projects tree

    /**
     * GET /api/profiles/projects/tree — return envelope unpinned in source
     * (profiles.py:782). Reads `tree` / `profiles` / `folders` / `projects`
     * arrays; each node through name/path + children/subtree/items.
     */
    fun parseProjectsTree(root: JsonObject?): List<ProjectTreeNode> {
        if (root == null) return emptyList()
        val top = arr(root, "tree", "profiles", "folders", "projects", "items")
        if (top.isEmpty()) {
            // Single-profile object shape: {"name": ..., "projects": [...]}
            val name = str(root, "name", "profile")
            if (name != null) return listOf(parseTreeNode(root, name))
            return emptyList()
        }
        return top.mapNotNull { el ->
            val o = obj(el) ?: return@mapNotNull null
            val name = str(o, "name", "profile", "title", "path") ?: return@mapNotNull null
            parseTreeNode(o, name)
        }
    }

    private fun parseTreeNode(o: JsonObject, name: String): ProjectTreeNode {
        val children = arr(o, "children", "projects", "folders", "items", "tree")
            .mapNotNull { el ->
                val c = obj(el) ?: return@mapNotNull null
                val cn = str(c, "name", "title", "path") ?: return@mapNotNull null
                parseTreeNode(c, cn)
            }
        val kind = str(o, "kind", "type")
            ?: if (children.isNotEmpty()) "folder" else "project"
        return ProjectTreeNode(
            name = name,
            path = str(o, "path"),
            kind = kind,
            children = children
        )
    }

    // ------------------------------------------------------------ cron runs

    /**
     * GET /api/cron/jobs/{id}/runs — webapp client expects SessionInfo[]
     * (cron.ts:50); the server may also wrap as {runs: [...]}. Both accepted.
     * Row keys: id / session_id / started_at / status / title / preview.
     */
    fun parseCronRuns(raw: String?): List<CronRun> {
        if (raw.isNullOrBlank()) return emptyList()
        val parsed = runCatching { JsonParser.parseString(raw) }.getOrNull() ?: return emptyList()
        val items: List<JsonElement> = when {
            parsed.isJsonArray -> parsed.asJsonArray.toList()
            parsed.isJsonObject -> arr(parsed.asJsonObject, "runs", "sessions", "items")
            else -> emptyList()
        }
        return items.mapNotNull { el ->
            val o = obj(el) ?: return@mapNotNull null
            CronRun(
                id = str(o, "id", "session_id"),
                sessionId = str(o, "session_id", "id"),
                startedAt = o.get("started_at")?.takeIf { !it.isJsonNull }?.let {
                    if (it.isJsonPrimitive && it.asJsonPrimitive.isNumber) it.asLong else it.asString
                },
                status = str(o, "status", "state"),
                title = str(o, "title", "name"),
                preview = str(o, "preview", "summary"),
                error = str(o, "error", "last_error")
            )
        }
    }

    // ------------------------------------------------------------ media / files

    /** Media list envelope: {user, session_id, count, entries} (files.py:643). */
    fun parseMediaList(raw: String?): List<MediaEntry> {
        val root = parseObject(raw) ?: return emptyList()
        return arr(root, "entries").mapNotNull { el ->
            val o = obj(el) ?: return@mapNotNull null
            MediaEntry(
                name = str(o, "name"),
                path = str(o, "path"),
                size = long(o, "size"),
                mtime = o.get("mtime")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asDouble,
                mimeType = str(o, "mime_type", "mimeType"),
                kind = str(o, "kind"),
                source = str(o, "source"),
                downloadUrl = str(o, "download_url", "downloadUrl"),
                previewUrl = str(o, "preview_url", "previewUrl")
            )
        }
    }

    // ------------------------------------------------------------ credential pool

    /** GET /api/credentials/pool -> {providers: [{provider, entries: [...]}]}
     *  (ops.py:351). Only provider + entry count/index are surfaced —
     *  secret values are never read into a displayed field. */
    fun parseCredentialPool(root: JsonObject?): List<CredentialPoolSummary> {
        if (root == null) return emptyList()
        return arr(root, "providers").mapNotNull { el ->
            val p = obj(el) ?: return@mapNotNull null
            val provider = str(p, "provider", "id", "name") ?: return@mapNotNull null
            val entries = arr(p, "entries")
            CredentialPoolSummary(
                provider = provider,
                entryCount = entries.size,
                entryIndexes = entries.mapIndexedNotNull { i, e ->
                    long(obj(e), "index")?.toInt() ?: (i + 1)
                }
            )
        }
    }

    // ------------------------------------------------------------ display helpers

    /** Cron state (cron/jobs.py:542 effective_job_state) -> Arabic label. */
    fun cronStateAr(state: String?, enabled: Boolean?): String = when {
        state == "completed" -> "اكتملت"
        state == "error" -> "خطأ"
        state == "paused" || enabled == false -> "متوقفة"
        state == "running" -> "تعمل الآن"
        else -> "مفعّلة"
    }

    fun formatTokens(n: Long?): String =
        n?.let { "%,d".format(it) } ?: "—"

    fun formatBytes(n: Long?): String {
        if (n == null) return "—"
        return when {
            n < 1024 -> "$n بايت"
            n < 1024 * 1024 -> "%.1f ك.ب".format(n / 1024.0)
            n < 1024 * 1024 * 1024 -> "%.1f م.ب".format(n / (1024.0 * 1024.0))
            else -> "%.1f ج.ب".format(n / (1024.0 * 1024.0 * 1024.0))
        }
    }

    /** Usage share 0..1 for a progress bar; null when the budget is unknown. */
    fun usageShare(used: Long?, budget: Long?): Float? {
        if (used == null || budget == null || budget <= 0) return null
        return (used.toFloat() / budget.toFloat()).coerceIn(0f, 1f)
    }
}
