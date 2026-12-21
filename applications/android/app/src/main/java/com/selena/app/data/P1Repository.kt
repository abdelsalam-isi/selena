package com.selena.app.data

import com.selena.app.network.AnalyticsUsageResponse
import com.selena.app.network.Blueprint
import com.selena.app.network.BlueprintInstantiate
import com.selena.app.network.CronJob
import com.selena.app.network.CronJobCreate
import com.selena.app.network.CronJobUpdate
import com.selena.app.network.CronRun
import com.selena.app.network.DeliveryTarget
import com.selena.app.network.LogsResponse
import com.selena.app.network.MediaEntry
import com.selena.app.network.MessagingPlatform
import com.selena.app.network.ModelSetRequest
import com.selena.app.network.ProfileCreate
import com.selena.app.network.ProfileItem
import com.selena.app.network.ProfileRename
import com.selena.app.network.StatusResponse
import com.selena.app.network.WebhookCreate
import com.selena.app.network.WebhookEnabledToggle
import com.selena.app.network.WebhookSubscription
import retrofit2.Response

/**
 * P1Repository — the 44 P1 (REST-exists) rows (GAP-INVENTORY.md).
 *
 * Transport: the dashboard/web path only (same session cookie + ticket flow
 * as HermesRepository.api()); NEVER the raw API server (Phase A NO-GO).
 * §36: every call runs as the caller's own session — cron lists are
 * own-jobs-only and analytics are own-rows-only server-side; the client
 * never asserts an owner and never requests another user's data.
 * Quota/billing is enforced server-side; this client only surfaces verdicts.
 * Admin-only routes (profiles, webhooks, memory/starmap) are pre-gated on
 * repo.isSuperAdminFlow AND map a server 403 to the same honest state.
 * No fake data: every function returns Result<T>; a failure is a typed
 * SelenaError the UI renders as loading/error/empty/denied.
 *
 * This class takes HermesRepository and uses only its public surface
 * (api(), isSuperAdmin(), baseUrl()); it does not touch HermesRepository.kt.
 */
class P1Repository(private val repo: HermesRepository) {

    // ------------------------------------------------------------ plumbing

    private suspend fun isAdmin(): Boolean = runCatching { repo.isSuperAdmin() }.getOrDefault(false)

    private suspend fun <T> call(route: String, block: suspend () -> Response<T>): Result<T> =
        runCatching {
            val res = block()
            if (res.isSuccessful) {
                res.body() ?: throw SelenaError.Gateway("ردّ فارغ من $route — لم تصل بيانات.")
            } else {
                throw P1Parsing.mapHttpError(res.code(), route)
            }
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException,
                is java.net.ConnectException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    private suspend fun requireAdmin(): Result<Unit> =
        if (isAdmin()) Result.success(Unit)
        else Result.failure(P1Parsing.adminOnlyError())

    // ------------------------------------------------------------ R-04 / CC-02 / CC-03 / CC-04 / CC-06 / CC-07 / CC-08

    /** GET /api/status (status.py:564) — public liveness probe, 200 for normal users. */
    suspend fun status(): Result<StatusResponse> =
        call("GET /api/status") { repo.api().status() }

    /** GET /api/system/stats (status.py:672) — host/process stats, raw object. */
    suspend fun systemStatsRaw(): Result<String> =
        call("GET /api/system/stats") { repo.api().systemStats() }
            .map { it.toString() }

    /**
     * GET /api/logs (status.py:966). file: agent | errors | gateway | gui |
     * desktop | update (hermes_cli/logs.py LOG_FILES). CC-06=errors,
     * CC-07=gateway, CC-08=desktop.
     */
    suspend fun logs(file: String, lines: Int = 100, search: String? = null): Result<LogsResponse> =
        call("GET /api/logs") { repo.api().logs(file, lines, null, search) }

    // ------------------------------------------------------------ R-11 / CR-01 / R-15

    /** GET /api/cron/jobs — own-jobs-only for normal users (cron.py:235). */
    suspend fun cronJobs(): Result<List<CronJob>> =
        call("GET /api/cron/jobs") { repo.api().cronJobs() }

    suspend fun cronJob(jobId: String): Result<CronJob> =
        call("GET /api/cron/jobs/{id}") { repo.api().cronJob(jobId) }

    /** GET /api/cron/jobs/{id}/runs — envelope parsed tolerantly (P1Parsing). */
    suspend fun cronRuns(jobId: String, limit: Int = 20): Result<List<CronRun>> =
        runCatching {
            val res = repo.api().cronJobRuns(jobId, limit)
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/cron/jobs/{id}/runs")
            P1Parsing.parseCronRuns(res.body()?.string())
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    /** POST /api/cron/jobs — normal-user shape rules enforced server-side. */
    suspend fun createCronJob(body: CronJobCreate): Result<CronJob> =
        call("POST /api/cron/jobs") { repo.api().createCronJob(body) }

    suspend fun updateCronJob(jobId: String, updates: Map<String, Any?>): Result<CronJob> =
        call("PUT /api/cron/jobs/{id}") { repo.api().updateCronJob(jobId, CronJobUpdate(updates)) }

    suspend fun pauseCronJob(jobId: String): Result<CronJob> =
        call("POST /api/cron/jobs/{id}/pause") { repo.api().pauseCronJob(jobId) }

    suspend fun resumeCronJob(jobId: String): Result<CronJob> =
        call("POST /api/cron/jobs/{id}/resume") { repo.api().resumeCronJob(jobId) }

    suspend fun triggerCronJob(jobId: String): Result<CronJob> =
        call("POST /api/cron/jobs/{id}/trigger") { repo.api().triggerCronJob(jobId) }

    suspend fun cancelCronJobRun(jobId: String): Result<CronJob> =
        call("POST /api/cron/jobs/{id}/cancel") { repo.api().cancelCronJob(jobId) }

    suspend fun deleteCronJob(jobId: String): Result<Unit> =
        call("DELETE /api/cron/jobs/{id}") { repo.api().deleteCronJob(jobId) }.map { }

    /** GET /api/cron/blueprints (cron.py:1120) — R-15. */
    suspend fun blueprints(): Result<List<Blueprint>> =
        call("GET /api/cron/blueprints") { repo.api().cronBlueprints() }
            .map { it.blueprints ?: emptyList() }

    suspend fun instantiateBlueprint(key: String, values: Map<String, Any?> = emptyMap()): Result<CronJob> =
        call("POST /api/cron/blueprints/instantiate") {
            repo.api().instantiateBlueprint(BlueprintInstantiate(key, values))
        }

    /** GET /api/cron/delivery-targets — normal users get local only (cron.py:934). */
    suspend fun deliveryTargets(): Result<List<DeliveryTarget>> =
        call("GET /api/cron/delivery-targets") { repo.api().cronDeliveryTargets() }
            .map { it.targets ?: emptyList() }

    // ------------------------------------------------------------ R-06 / M-01

    /** GET /api/messaging/platforms (messaging.py:1014) — catalog + state.
     *  Linking/pairing needs the server flow (M-02 is P2) — read-only here. */
    suspend fun messagingPlatforms(): Result<List<MessagingPlatform>> =
        call("GET /api/messaging/platforms") { repo.api().messagingPlatforms() }
            .map { it.platforms ?: emptyList() }

    suspend fun messagingPlatform(platformId: String): Result<MessagingPlatform> =
        messagingPlatforms().mapCatching { list ->
            list.firstOrNull { it.id == platformId }
                ?: throw SelenaError.Endpoint(404)
        }

    // ------------------------------------------------------------ R-07 / W-01 / W-02 (admin)

    /** GET /api/webhooks (ops.py:158) — admin prefix; normal user gets 403. */
    suspend fun webhooks(): Result<List<WebhookSubscription>> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("GET /api/webhooks") { repo.api().webhooks() }
            .map { it.subscriptions ?: emptyList() }
    }

    suspend fun webhook(name: String): Result<WebhookSubscription> =
        webhooks().mapCatching { list ->
            list.firstOrNull { it.name == name }
                ?: throw SelenaError.Endpoint(404)
        }

    /** POST /api/webhooks (ops.py:194). Edit is NOT built server-side. */
    suspend fun createWebhook(body: WebhookCreate): Result<WebhookSubscription> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("POST /api/webhooks") { repo.api().createWebhook(body) }
    }

    suspend fun deleteWebhook(name: String): Result<Unit> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("DELETE /api/webhooks/{name}") { repo.api().deleteWebhook(name) }.map { }
    }

    suspend fun setWebhookEnabled(name: String, enabled: Boolean): Result<Unit> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("PUT /api/webhooks/{name}/enabled") {
            repo.api().setWebhookEnabled(name, WebhookEnabledToggle(enabled))
        }.map { }
    }

    // ------------------------------------------------------------ R-12 / P-01 / P-02 / P-03 (admin)

    /** GET /api/profiles (profiles.py:883) — admin prefix per inventory. */
    suspend fun profiles(): Result<List<ProfileItem>> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("GET /api/profiles") { repo.api().profiles() }
            .map { it.profiles ?: emptyList() }
    }

    /** POST /api/profiles (profiles.py:894) — known create defect server-side;
     *  the typed result is reported, never faked as success. */
    suspend fun createProfile(body: ProfileCreate): Result<String> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("POST /api/profiles") { repo.api().createProfile(body) }
            .mapCatching {
                if (it.ok != true) throw SelenaError.Gateway(it.modelError ?: "تعذّر إنشاء الملف الشخصي.")
                it.name ?: body.name
            }
    }

    /** PATCH /api/profiles/{name} (profiles.py:1045) — {new_name}. */
    suspend fun renameProfile(name: String, newName: String): Result<Unit> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("PATCH /api/profiles/{name}") {
            repo.api().renameProfile(name, ProfileRename(newName))
        }.map { }
    }

    /** DELETE /api/profiles/{name} (profiles.py:1064). */
    suspend fun deleteProfile(name: String): Result<Unit> {
        requireAdmin().getOrElse { return Result.failure(it) }
        return call("DELETE /api/profiles/{name}") { repo.api().deleteProfile(name) }.map { }
    }

    // ------------------------------------------------------------ R-17 Projects

    /** GET /api/profiles/projects/tree (profiles.py:782) — envelope tolerant. */
    suspend fun projectsTree(): Result<List<ProjectTreeNode>> =
        runCatching {
            val res = repo.api().projectsTree()
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/profiles/projects/tree")
            P1Parsing.parseProjectsTree(P1Parsing.parseObject(res.body()?.string()))
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    // ------------------------------------------------------------ R-14 / SM-01 / SM-02 / SM-03 (admin)

    /**
     * GET /api/memory (ops.py:498) — provider status only ({active, providers,
     * builtin_files}). There is NO node-list endpoint traced for the starmap
     * itself: SM-02 node detail is BLOCKED (see report) and the screens render
     * the status + that honest state, never invented nodes.
     */
    suspend fun memoryStatus() =
        runCatching {
            requireAdmin().getOrThrow()
            val res = repo.api().memoryStatus()
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/memory")
            res.body() ?: throw SelenaError.Gateway("ردّ فارغ من GET /api/memory.")
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    // ------------------------------------------------------------ R-18 / R-19 / CC-03 / S-11 / S-66 / S-67

    /** GET /api/analytics/usage (analytics.py:155) — own-rows-only, days 1..365. */
    suspend fun analyticsUsage(days: Int = 30): Result<AnalyticsUsageResponse> =
        call("GET /api/analytics/usage") { repo.api().analyticsUsage(days.coerceIn(1, 365)) }

    /** GET /api/analytics/models (analytics.py:428) — same {models, totals} shape. */
    suspend fun analyticsModels(days: Int = 30): Result<AnalyticsUsageResponse> =
        call("GET /api/analytics/models") { repo.api().analyticsModels(days.coerceIn(1, 365)) }

    /** Usage/billing read reuses the existing verified call (HermesRepository). */
    suspend fun refreshUsage() = repo.refreshUsage()
    suspend fun cachedUsage() = repo.cachedUsage()

    // ------------------------------------------------------------ S-17 / S-27..S-31 / S-68 / S-69 / S-70 / C-04

    /** GET /api/model/info (models.py:90). */
    suspend fun modelInfo() =
        call("GET /api/model/info") { repo.api().modelInfo() }

    /** GET /api/model/options (models.py:138) — REST twin of WS model.options. */
    suspend fun modelOptions(refresh: Boolean = false) =
        runCatching {
            val res = repo.api().modelOptions(refresh)
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/model/options")
            P1Parsing.parseModelOptions(res.body())
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    /** GET /api/model/auxiliary (models.py:219) — helper slots (S-29). */
    suspend fun auxiliaryModels() =
        runCatching {
            val res = repo.api().auxiliaryModels()
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/model/auxiliary")
            P1Parsing.parseAuxiliary(res.body())
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    /** GET /api/model/moa (models.py:272) — agent-mix slots (S-31). */
    suspend fun moaModels() =
        runCatching {
            val res = repo.api().moaModels()
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/model/moa")
            P1Parsing.parseMoa(res.body())
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    /**
     * POST /api/model/set (models.py:376) — body {scope, provider, model}
     * (webapp models.ts setGlobalModel). scope "main" (S-27) or an aux task.
     * The model LOCK itself stays WS-owned per inventory; this is the REST set.
     */
    suspend fun setModel(scope: String, provider: String, model: String) =
        call("POST /api/model/set") {
            repo.api().setModel(ModelSetRequest(scope, provider, model))
        }.mapCatching {
            if (it.ok != true) throw SelenaError.Gateway("تعذّر تثبيت النموذج.")
            it
        }

    /** GET /api/credentials/pool (ops.py:351) — provider + entry counts only. */
    suspend fun credentialPoolSummaries(): Result<List<CredentialPoolSummary>> =
        runCatching {
            val res = repo.api().credentialPool()
            if (!res.isSuccessful) throw P1Parsing.mapHttpError(res.code(), "GET /api/credentials/pool")
            P1Parsing.parseCredentialPool(res.body())
        }.recoverCatching { e ->
            when (e) {
                is SelenaError -> throw e
                is java.net.UnknownHostException -> throw SelenaError.Offline()
                else -> throw SelenaError.Gateway(e.message)
            }
        }

    // ------------------------------------------------------------ R-09 / R-10 / C-08 / MD-01

    /**
     * GET /api/files/media (files.py:643) — the requesting user's OWN media
     * only; with session_id, only files delivered in that conversation, and
     * the session must belong to the requester (403 otherwise).
     */
    suspend fun mediaList(sessionId: String? = null): Result<List<MediaEntry>> =
        call("GET /api/files/media") { repo.api().mediaList(sessionId) }
            .map { it.entries ?: emptyList() }

    /** GET /api/files (files.py:617) — managed-files listing, jailed per user. */
    suspend fun filesList(path: String? = null) =
        call("GET /api/files") { repo.api().filesList(path) }

    /** Download URLs are built from the live base URL + the jailed path.
     *  The session cookie authenticates them; the server jails the path. */
    suspend fun mediaDownloadUrl(path: String): String {
        val base = repo.baseUrl().trimEnd('/')
        return "$base/api/files/download?path=${java.net.URLEncoder.encode(path, "UTF-8")}"
    }

    suspend fun fsDownloadUrl(path: String, sessionId: String? = null): String {
        val base = repo.baseUrl().trimEnd('/')
        val q = "path=${java.net.URLEncoder.encode(path, "UTF-8")}" +
            (sessionId?.let { "&session_id=${java.net.URLEncoder.encode(it, "UTF-8")}" } ?: "")
        return "$base/api/fs/download?$q"
    }

    // ------------------------------------------------------------ B-02 (base bot chat)

    /**
     * B-02: a bot chat is a normal chat turn (DESIGN-v1.1 §2) on a fresh
     * local session bound to the bot's profile. The turn itself is
     * HermesRepository.submitTurn — this class only owns the session setup,
     * never the turn protocol (chat coordinator owns that).
     */
    suspend fun newBotSession() = repo.newSession()
    suspend fun submitTurn(
        localSessionId: String,
        text: String,
        modelLabel: String,
        effortLabel: String,
        onDelta: (String) -> Unit
    ) = repo.submitTurn(localSessionId, text, modelLabel, effortLabel, onDelta)
}
