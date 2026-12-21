package com.selena.app.network

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.annotations.SerializedName
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * HTTP client of Hermes — the app is a client over HTTP, nothing invented
 * (DESIGN-v3 §9, inventory §7). Transport: dashboard/web path, per-user
 * session cookie + short-lived WS ticket. NEVER the raw API server
 * (Phase A NO-GO: one shared Bearer key, no per-user scoping, no quota).
 *
 * Verified live on the host (read-only, 2026-11-14):
 *  - POST /api/webapp/socket-ticket?socket=gateway -> { ticket }
 *    (src/app/api/webapp/socket-ticket/route.ts — translates to dashboard
 *    POST /api/auth/ws-ticket; WS dialled at /api/ws)
 *  - GET /api/account/usage-overview (src/webapp/api/usage.ts — plan, daily
 *    budget, bank, last 7 days; null means "could not be read live", never invented)
 *  - GET /api/auth/me (route src/app/selena/api/auth/me/route.ts; client
 *    src/lib/selena/auth.ts — session identity)
 *  - WS gateway JSON-RPC 2.0, one multiplexed connection per session
 *    (src/lib/selena/hermes-rpc.ts — the gateway rejects parallel connections
 *    for the same session, closing the first)
 *
 * UNVERIFIED (bridge gap BG-AUTH-01): no native username/password login
 * endpoint was found in the web tree — no /api/auth/login route exists anywhere
 * under src/ (auth routes live under src/app/selena/api/auth/; the directory
 * src/app/api/auth/ does not exist). AuthRepository attempts it and reports the
 * typed result honestly; the app stays navigable signed-out with gated states.
 */

data class WsTicketResponse(@SerializedName("ticket") val ticket: String?)

data class MeResponse(
    @SerializedName("user_id") val userId: String?,
    @SerializedName("id") val id: String?,
    @SerializedName("username") val username: String?,
    @SerializedName("label") val label: String?,
    @SerializedName("role") val role: String?,
    @SerializedName("org_id") val orgId: String?,
    @SerializedName("is_super_admin") val isSuperAdmin: Boolean?,
    @SerializedName("superadmin") val superAdminAlt: Boolean?
) {
    fun resolvedUserId(): String? = userId ?: id
    fun resolvedLabel(): String? = label ?: username
    fun resolvedSuperAdmin(): Boolean = isSuperAdmin ?: superAdminAlt ?: false
}

data class UsageToday(
    @SerializedName("used") val used: Long?,
    @SerializedName("remaining") val remaining: Long?,
    @SerializedName("total_remaining") val totalRemaining: Long?,
    @SerializedName("bank_remaining") val bankRemaining: Long?,
    @SerializedName("bank_used") val bankUsed: Long?
)

data class UsagePlan(
    @SerializedName("id") val id: String?,
    @SerializedName("label_ar") val labelAr: String?,
    @SerializedName("daily_budget") val dailyBudget: Long?,
    @SerializedName("bank_cap") val bankCap: Long?
)

data class UsageOverviewResponse(
    @SerializedName("today") val today: UsageToday?,
    @SerializedName("plan") val plan: UsagePlan?,
    @SerializedName("generated_at") val generatedAt: Long?
)

data class RpcRequest(
    @SerializedName("jsonrpc") val jsonrpc: String = "2.0",
    @SerializedName("id") val id: Long,
    @SerializedName("method") val method: String,
    @SerializedName("params") val params: Map<String, Any?> = emptyMap()
)

data class LoginRequest(
    @SerializedName("username") val username: String,
    @SerializedName("password") val password: String
)

interface HermesApi {
    @POST("/api/webapp/socket-ticket")
    suspend fun socketTicket(@Query("socket") socket: String = "gateway"): Response<WsTicketResponse>

    @GET("/api/auth/me")
    suspend fun me(): Response<MeResponse>

    @GET("/api/account/usage-overview")
    suspend fun usageOverview(): Response<UsageOverviewResponse>

    /** BG-AUTH-01: endpoint not found in the web tree; attempted, result reported honestly. */
    @POST("/api/auth/login")
    suspend fun login(@Body body: LoginRequest): Response<ResponseBody>

    @GET("/api/files/media")
    suspend fun mediaList(): Response<ResponseBody>

    // ── P1 (REST-exists) — verified live on the host 2026-11-14, read-only ──
    // Dashboard routers: hermes_cli/web_routers/{status,cron,analytics,profiles,
    // models,messaging,files,ops}.py in /usr/local/lib/hermes-agent.
    // Every field below is nullable: an unpinned/missing key decodes as null
    // (honest empty state), never a crash, never invented data.

    @GET("/api/status")
    suspend fun status(): Response<StatusResponse>

    @GET("/api/system/stats")
    suspend fun systemStats(): Response<JsonObject>

    @GET("/api/logs")
    suspend fun logs(
        @Query("file") file: String,
        @Query("lines") lines: Int = 100,
        @Query("level") level: String? = null,
        @Query("search") search: String? = null
    ): Response<LogsResponse>

    @GET("/api/cron/jobs")
    suspend fun cronJobs(): Response<List<CronJob>>

    @GET("/api/cron/jobs/{job_id}")
    suspend fun cronJob(@Path("job_id") jobId: String): Response<CronJob>

    @GET("/api/cron/jobs/{job_id}/runs")
    suspend fun cronJobRuns(
        @Path("job_id") jobId: String,
        @Query("limit") limit: Int = 20
    ): Response<ResponseBody>

    @POST("/api/cron/jobs")
    suspend fun createCronJob(@Body body: CronJobCreate): Response<CronJob>

    @PUT("/api/cron/jobs/{job_id}")
    suspend fun updateCronJob(
        @Path("job_id") jobId: String,
        @Body body: CronJobUpdate
    ): Response<CronJob>

    @POST("/api/cron/jobs/{job_id}/pause")
    suspend fun pauseCronJob(@Path("job_id") jobId: String): Response<CronJob>

    @POST("/api/cron/jobs/{job_id}/resume")
    suspend fun resumeCronJob(@Path("job_id") jobId: String): Response<CronJob>

    @POST("/api/cron/jobs/{job_id}/trigger")
    suspend fun triggerCronJob(@Path("job_id") jobId: String): Response<CronJob>

    @POST("/api/cron/jobs/{job_id}/cancel")
    suspend fun cancelCronJob(@Path("job_id") jobId: String): Response<CronJob>

    @DELETE("/api/cron/jobs/{job_id}")
    suspend fun deleteCronJob(@Path("job_id") jobId: String): Response<ResponseBody>

    @GET("/api/cron/blueprints")
    suspend fun cronBlueprints(): Response<BlueprintsResponse>

    @POST("/api/cron/blueprints/instantiate")
    suspend fun instantiateBlueprint(@Body body: BlueprintInstantiate): Response<CronJob>

    @GET("/api/cron/delivery-targets")
    suspend fun cronDeliveryTargets(): Response<DeliveryTargetsResponse>

    @GET("/api/messaging/platforms")
    suspend fun messagingPlatforms(): Response<MessagingPlatformsResponse>

    @GET("/api/webhooks")
    suspend fun webhooks(): Response<WebhooksResponse>

    @POST("/api/webhooks")
    suspend fun createWebhook(@Body body: WebhookCreate): Response<WebhookSubscription>

    @DELETE("/api/webhooks/{name}")
    suspend fun deleteWebhook(@Path("name") name: String): Response<ResponseBody>

    @PUT("/api/webhooks/{name}/enabled")
    suspend fun setWebhookEnabled(
        @Path("name") name: String,
        @Body body: WebhookEnabledToggle
    ): Response<ResponseBody>

    @GET("/api/profiles")
    suspend fun profiles(): Response<ProfilesResponse>

    @POST("/api/profiles")
    suspend fun createProfile(@Body body: ProfileCreate): Response<ProfileCreateResponse>

    @PATCH("/api/profiles/{name}")
    suspend fun renameProfile(
        @Path("name") name: String,
        @Body body: ProfileRename
    ): Response<ResponseBody>

    @DELETE("/api/profiles/{name}")
    suspend fun deleteProfile(@Path("name") name: String): Response<ResponseBody>

    /** Tree shape unpinned in source (profiles.py:782) — parsed tolerantly in P1Repository. */
    @GET("/api/profiles/projects/tree")
    suspend fun projectsTree(): Response<ResponseBody>

    @GET("/api/memory")
    suspend fun memoryStatus(): Response<MemoryStatusResponse>

    @GET("/api/analytics/usage")
    suspend fun analyticsUsage(@Query("days") days: Int = 30): Response<AnalyticsUsageResponse>

    @GET("/api/analytics/models")
    suspend fun analyticsModels(@Query("days") days: Int = 30): Response<AnalyticsUsageResponse>

    @GET("/api/model/info")
    suspend fun modelInfo(): Response<ModelInfoResponse>

    /** Top-level keys unpinned (inventory.build_model_options_payload) — parsed tolerantly. */
    @GET("/api/model/options")
    suspend fun modelOptions(
        @Query("refresh") refresh: Boolean = false,
        @Query("include_unconfigured") includeUnconfigured: Boolean = false
    ): Response<JsonObject>

    @GET("/api/model/auxiliary")
    suspend fun auxiliaryModels(): Response<JsonObject>

    @GET("/api/model/moa")
    suspend fun moaModels(): Response<JsonObject>

    /** Body pinned by webapp models.ts setGlobalModel: {scope, provider, model}. */
    @POST("/api/model/set")
    suspend fun setModel(@Body body: ModelSetRequest): Response<ModelSetResponse>

    @GET("/api/files/media")
    suspend fun mediaList(@Query("session_id") sessionId: String?): Response<MediaListResponse>

    @GET("/api/files")
    suspend fun filesList(@Query("path") path: String? = null): Response<FilesListResponse>

    @GET("/api/files/download")
    suspend fun fileDownload(@Query("path") path: String): Response<ResponseBody>

    @GET("/api/fs/download")
    suspend fun fsDownload(
        @Query("path") path: String,
        @Query("session_id") sessionId: String? = null
    ): Response<ResponseBody>

    /** Pool summaries only — secret values are NEVER surfaced (ops.py:351). */
    @GET("/api/credentials/pool")
    suspend fun credentialPool(): Response<JsonObject>
}

// ── P1 response / request models ──────────────────────────────────────────
// Sources (live tree, read-only 2026-11-14):
//  status.py:564 get_status · status.py:966 get_logs (LOG_FILES agent/errors/
//  gateway/gui/desktop/update) · cron.py:901-995 + 1120 (jobs + blueprints;
//  job shape cron/jobs.py:507 _normalize_job_record) · analytics.py:155
//  (own-rows-only for normal users) + :84 _get_usage_analytics
//  ({models, totals, period_days}) · profiles.py:883/894/1045/1064/782
//  (_profile_to_dict:90) · models.py:90/138/219/272/376 · messaging.py:1014
//  (_messaging_platform_payload:303) · files.py:643/1395 (+ web_server_files.py:846
//  _media_listing_entries: name/path/size/mtime/mime_type/kind/source/
//  download_url/preview_url) · ops.py:158/194/258/274 (webhooks), :498
//  (/api/memory -> {active, providers, builtin_files}), :351 (pool).

data class StatusResponse(
    @SerializedName("version") val version: String?,
    @SerializedName("release_date") val releaseDate: String?,
    @SerializedName("gateway_running") val gatewayRunning: Boolean?,
    @SerializedName("gateway_state") val gatewayState: String?,
    @SerializedName("gateway_platforms") val gatewayPlatforms: JsonElement?,
    @SerializedName("gateway_exit_reason") val gatewayExitReason: String?,
    @SerializedName("gateway_updated_at") val gatewayUpdatedAt: String?,
    @SerializedName("gateway_heartbeat_stale_s") val gatewayHeartbeatStaleS: Double?,
    @SerializedName("active_sessions") val activeSessions: Int?,
    @SerializedName("active_agents") val activeAgents: Int?,
    @SerializedName("gateway_busy") val gatewayBusy: Boolean?,
    @SerializedName("gateway_drainable") val gatewayDrainable: Boolean?,
    @SerializedName("overall") val overall: String?,
    @SerializedName("components") val components: JsonObject?,
    @SerializedName("profiles") val profiles: JsonElement?,
    @SerializedName("shared_profile_warning") val sharedProfileWarning: Boolean?,
    @SerializedName("install_id") val installId: String?,
    @SerializedName("auth_required") val authRequired: Boolean?
)

data class LogsResponse(
    @SerializedName("file") val file: String?,
    @SerializedName("lines") val lines: List<String>?
)

/** Cron job, normalized server-side (cron/jobs.py:507): id/name/prompt/
 *  schedule_display/state are always present; the rest is the stored record. */
data class CronJob(
    @SerializedName("id") val id: String?,
    @SerializedName("job_id") val jobIdAlt: String?,
    @SerializedName("name") val name: String?,
    @SerializedName("prompt") val prompt: String?,
    @SerializedName("schedule") val schedule: String?,
    @SerializedName("schedule_display") val scheduleDisplay: String?,
    @SerializedName("state") val state: String?,
    @SerializedName("enabled") val enabled: Boolean?,
    @SerializedName("deliver") val deliver: String?,
    @SerializedName("created_by") val createdBy: String?,
    @SerializedName("last_error") val lastError: String?,
    @SerializedName("script") val script: String?,
    @SerializedName("model") val model: String?,
    @SerializedName("provider") val provider: String?,
    @SerializedName("skills") val skills: List<String>?
) {
    fun resolvedId(): String? = id?.takeIf { it != "unknown" } ?: jobIdAlt
    fun displayName(): String = name?.takeIf { it.isNotBlank() }
        ?: prompt?.takeIf { it.isNotBlank() }?.take(50)
        ?: resolvedId() ?: "مهمة مجدولة"
}

/** web_models.py:325 CronJobCreate. Normal users: prompt-only, deliver=local,
 *  60-minute floor, 10-job cap — enforced server-side (cron.py:916). */
data class CronJobCreate(
    @SerializedName("prompt") val prompt: String,
    @SerializedName("schedule") val schedule: String,
    @SerializedName("name") val name: String? = null,
    @SerializedName("deliver") val deliver: String = "local",
    @SerializedName("paused") val paused: Boolean = false,
    @SerializedName("skills") val skills: List<String>? = null,
    @SerializedName("model") val model: String? = null,
    @SerializedName("provider") val provider: String? = null,
    @SerializedName("script") val script: String? = null
)

/** web_models.py:352 CronJobUpdate — a single `updates` dict. */
data class CronJobUpdate(
    @SerializedName("updates") val updates: Map<String, Any?>
)

/** One cron run row (cron.py:489 _list_cron_output_runs + SessionInfo rows);
 *  shape tolerant — started_at/status/title/preview are the pinned keys. */
data class CronRun(
    @SerializedName("id") val id: String?,
    @SerializedName("session_id") val sessionId: String?,
    @SerializedName("started_at") val startedAt: Any?,
    @SerializedName("status") val status: String?,
    @SerializedName("title") val title: String?,
    @SerializedName("preview") val preview: String?,
    @SerializedName("error") val error: String?
)

data class Blueprint(
    @SerializedName("key") val key: String?,
    @SerializedName("name") val name: String?,
    @SerializedName("title") val title: String?,
    @SerializedName("description") val description: String?
) {
    fun resolvedKey(): String? = key ?: name
    fun displayTitle(): String = title ?: name ?: key ?: "مخطط"
}

data class BlueprintsResponse(
    @SerializedName("blueprints") val blueprints: List<Blueprint>?
)

data class BlueprintInstantiate(
    @SerializedName("blueprint") val blueprint: String,
    @SerializedName("values") val values: Map<String, Any?> = emptyMap()
)

data class DeliveryTarget(
    @SerializedName("id") val id: String?,
    @SerializedName("name") val name: String?,
    @SerializedName("home_target_set") val homeTargetSet: Boolean?,
    @SerializedName("home_env_var") val homeEnvVar: String?
)

data class DeliveryTargetsResponse(
    @SerializedName("targets") val targets: List<DeliveryTarget>?
)

/** messaging.py:303 _messaging_platform_payload. env_vars carry redacted
 *  previews only — the client NEVER displays a credential value. */
data class MessagingPlatform(
    @SerializedName("id") val id: String?,
    @SerializedName("name") val name: String?,
    @SerializedName("description") val description: String?,
    @SerializedName("docs_url") val docsUrl: String?,
    @SerializedName("enabled") val enabled: Boolean?,
    @SerializedName("configured") val configured: Boolean?,
    @SerializedName("gateway_running") val gatewayRunning: Boolean?,
    @SerializedName("state") val state: String?,
    @SerializedName("error_code") val errorCode: String?,
    @SerializedName("error_message") val errorMessage: String?,
    @SerializedName("updated_at") val updatedAt: String?,
    @SerializedName("home_channel") val homeChannel: JsonObject?
)

data class MessagingPlatformsResponse(
    @SerializedName("env_path") val envPath: String?,
    @SerializedName("gateway_start_command") val gatewayStartCommand: String?,
    @SerializedName("platforms") val platforms: List<MessagingPlatform>?
)

data class WebhookSubscription(
    @SerializedName("name") val name: String?,
    @SerializedName("description") val description: String?,
    @SerializedName("url") val url: String?,
    @SerializedName("secret_set") val secretSet: Boolean?,
    @SerializedName("enabled") val enabled: Boolean?,
    @SerializedName("created_at") val createdAt: String?,
    @SerializedName("events") val events: List<String>?,
    @SerializedName("deliver") val deliver: String?,
    @SerializedName("prompt") val prompt: String?,
    @SerializedName("secret") val secret: String?
)

data class WebhooksResponse(
    @SerializedName("enabled") val enabled: Boolean?,
    @SerializedName("base_url") val baseUrl: String?,
    @SerializedName("subscriptions") val subscriptions: List<WebhookSubscription>?
)

/** web_models.py:396 WebhookCreate. Edit is NOT built server-side (ops.py has
 *  no PUT /api/webhooks/{name}) — the app offers create + delete + enable only. */
data class WebhookCreate(
    @SerializedName("name") val name: String,
    @SerializedName("description") val description: String? = null,
    @SerializedName("events") val events: List<String> = emptyList(),
    @SerializedName("prompt") val prompt: String? = null,
    @SerializedName("script") val script: String? = null,
    @SerializedName("skills") val skills: List<String> = emptyList(),
    @SerializedName("deliver") val deliver: String = "log",
    @SerializedName("deliver_only") val deliverOnly: Boolean = false,
    @SerializedName("deliver_chat_id") val deliverChatId: String? = null
)

data class WebhookEnabledToggle(
    @SerializedName("enabled") val enabled: Boolean
)

/** profiles.py:90 _profile_to_dict. */
data class ProfileItem(
    @SerializedName("name") val name: String?,
    @SerializedName("path") val path: String?,
    @SerializedName("is_default") val isDefault: Boolean?,
    @SerializedName("model") val model: String?,
    @SerializedName("provider") val provider: String?,
    @SerializedName("has_env") val hasEnv: Boolean?,
    @SerializedName("skill_count") val skillCount: Int?,
    @SerializedName("gateway_running") val gatewayRunning: Boolean?,
    @SerializedName("description") val description: String?,
    @SerializedName("description_auto") val descriptionAuto: Boolean?,
    @SerializedName("display_name") val displayName: String?,
    @SerializedName("bot_title") val botTitle: String?
) {
    fun displayTitle(): String = displayName?.takeIf { it.isNotBlank() }
        ?: botTitle?.takeIf { it.isNotBlank() }
        ?: name ?: "ملف شخصي"
}

data class ProfilesResponse(
    @SerializedName("profiles") val profiles: List<ProfileItem>?
)

/** web_models.py:454 ProfileCreate. NOTE (inventory): create is a known
 *  defect server-side — the call is attempted and its typed result reported. */
data class ProfileCreate(
    @SerializedName("name") val name: String,
    @SerializedName("soul") val soul: String? = null,
    @SerializedName("clone_from") val cloneFrom: String? = null,
    @SerializedName("clone_from_default") val cloneFromDefault: Boolean = false,
    @SerializedName("clone_all") val cloneAll: Boolean = false,
    @SerializedName("clone_channels") val cloneChannels: Boolean = false,
    @SerializedName("no_skills") val noSkills: Boolean = false,
    @SerializedName("description") val description: String? = null,
    @SerializedName("provider") val provider: String? = null,
    @SerializedName("model") val model: String? = null
)

data class ProfileCreateResponse(
    @SerializedName("ok") val ok: Boolean?,
    @SerializedName("name") val name: String?,
    @SerializedName("path") val path: String?,
    @SerializedName("model_set") val modelSet: Boolean?,
    @SerializedName("model_error") val modelError: String?
)

/** web_models.py:474 ProfileRename — {new_name}. */
data class ProfileRename(
    @SerializedName("new_name") val newName: String
)

/** ops.py:498 GET /api/memory -> {active, providers, builtin_files}.
 *  This is provider STATUS, not the starmap node list (SM-02: no node-list
 *  endpoint was traced — the node list is BLOCKED, reported honestly). */
data class MemoryStatusResponse(
    @SerializedName("active") val active: String?,
    @SerializedName("providers") val providers: JsonObject?,
    @SerializedName("builtin_files") val builtinFiles: Map<String, Long>?
)

/** analytics.py:84/155 _get_usage_analytics -> {models, totals, period_days}.
 *  Normal users see ONLY their own sessions' rows (server-side). */
data class AnalyticsModelRow(
    @SerializedName("model") val model: String?,
    @SerializedName("provider") val provider: String?,
    @SerializedName("billing_provider") val billingProvider: String?,
    @SerializedName("input_tokens") val inputTokens: Long?,
    @SerializedName("output_tokens") val outputTokens: Long?,
    @SerializedName("cache_read_tokens") val cacheReadTokens: Long?,
    @SerializedName("reasoning_tokens") val reasoningTokens: Long?,
    @SerializedName("estimated_cost") val estimatedCost: Double?,
    @SerializedName("actual_cost") val actualCost: Double?,
    @SerializedName("sessions") val sessions: Long?,
    @SerializedName("api_calls") val apiCalls: Long?,
    @SerializedName("tool_calls") val toolCalls: Long?,
    @SerializedName("last_used_at") val lastUsedAt: Long?,
    @SerializedName("avg_tokens_per_session") val avgTokensPerSession: Double?,
    @SerializedName("capabilities") val capabilities: JsonObject?
) {
    fun totalTokens(): Long = (inputTokens ?: 0L) + (outputTokens ?: 0L)
    fun displayProvider(): String? = provider?.takeIf { it.isNotBlank() } ?: billingProvider
}

data class AnalyticsTotals(
    @SerializedName("total_input") val totalInput: Long?,
    @SerializedName("total_output") val totalOutput: Long?,
    @SerializedName("total_cache_read") val totalCacheRead: Long?,
    @SerializedName("total_reasoning") val totalReasoning: Long?,
    @SerializedName("total_estimated_cost") val totalEstimatedCost: Double?,
    @SerializedName("total_actual_cost") val totalActualCost: Double?,
    @SerializedName("total_sessions") val totalSessions: Long?,
    @SerializedName("total_api_calls") val totalApiCalls: Long?,
    @SerializedName("distinct_models") val distinctModels: Int?
)

data class AnalyticsUsageResponse(
    @SerializedName("models") val models: List<AnalyticsModelRow>?,
    @SerializedName("totals") val totals: AnalyticsTotals?,
    @SerializedName("period_days") val periodDays: Int?
)

/** models.py:90 GET /api/model/info. */
data class ModelInfoResponse(
    @SerializedName("model") val model: String?,
    @SerializedName("provider") val provider: String?,
    @SerializedName("auto_context_length") val autoContextLength: Long?,
    @SerializedName("config_context_length") val configContextLength: Long?,
    @SerializedName("effective_context_length") val effectiveContextLength: Long?,
    @SerializedName("capabilities") val capabilities: JsonObject?
)

/** models.py:376 POST /api/model/set — body {scope, provider, model}
 *  (webapp models.ts setGlobalModel). scope "main" | task name for aux slots. */
data class ModelSetRequest(
    @SerializedName("scope") val scope: String,
    @SerializedName("provider") val provider: String,
    @SerializedName("model") val model: String,
    @SerializedName("task") val task: String? = null,
    @SerializedName("base_url") val baseUrl: String? = null,
    @SerializedName("reasoning_effort") val reasoningEffort: String? = null,
    @SerializedName("confirm_expensive_model") val confirmExpensiveModel: Boolean? = null
)

data class ModelSetResponse(
    @SerializedName("ok") val ok: Boolean?,
    @SerializedName("scope") val scope: String?,
    @SerializedName("provider") val provider: String?,
    @SerializedName("model") val model: String?
)

/** Media entry (web_server_files.py:846 _media_listing_entries). */
data class MediaEntry(
    @SerializedName("name") val name: String?,
    @SerializedName("path") val path: String?,
    @SerializedName("size") val size: Long?,
    @SerializedName("mtime") val mtime: Double?,
    @SerializedName("mime_type") val mimeType: String?,
    @SerializedName("kind") val kind: String?,
    @SerializedName("source") val source: String?,
    @SerializedName("download_url") val downloadUrl: String?,
    @SerializedName("preview_url") val previewUrl: String?
) {
    fun displayName(): String = name ?: path?.substringAfterLast("/") ?: "ملف"
    fun isImage(): Boolean = kind == "image" || (mimeType?.startsWith("image/") == true)
}

data class MediaListResponse(
    @SerializedName("user") val user: String?,
    @SerializedName("session_id") val sessionId: String?,
    @SerializedName("count") val count: Int?,
    @SerializedName("entries") val entries: List<MediaEntry>?
)

data class ManagedFileEntry(
    @SerializedName("name") val name: String?,
    @SerializedName("path") val path: String?,
    @SerializedName("is_directory") val isDirectory: Boolean?,
    @SerializedName("size") val size: Long?,
    @SerializedName("mtime") val mtime: Double?,
    @SerializedName("mime_type") val mimeType: String?
)

data class FilesListResponse(
    @SerializedName("path") val path: String?,
    @SerializedName("parent") val parent: String?,
    @SerializedName("entries") val entries: List<ManagedFileEntry>?
)
