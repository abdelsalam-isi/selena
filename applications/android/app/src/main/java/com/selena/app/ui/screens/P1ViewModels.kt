package com.selena.app.ui.screens

import androidx.lifecycle.viewModelScope
import com.selena.app.data.AuxModelSlot
import com.selena.app.data.CredentialPoolSummary
import com.selena.app.data.HermesRepository
import com.selena.app.data.ModelOptionGroup
import com.selena.app.data.P1Parsing
import com.selena.app.data.P1Repository
import com.selena.app.data.ProjectTreeNode
import com.selena.app.data.SelenaError
import com.selena.app.data.local.MessageEntity
import com.selena.app.data.local.UsageCacheEntity
import com.selena.app.network.AnalyticsUsageResponse
import com.selena.app.network.Blueprint
import com.selena.app.network.CronJob
import com.selena.app.network.CronRun
import com.selena.app.network.DeliveryTarget
import com.selena.app.network.LogsResponse
import com.selena.app.network.MediaEntry
import com.selena.app.network.MessagingPlatform
import com.selena.app.network.ModelInfoResponse
import com.selena.app.network.ProfileCreate
import com.selena.app.network.ProfileItem
import com.selena.app.network.StatusResponse
import com.selena.app.network.WebhookCreate
import com.selena.app.network.WebhookSubscription
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * P1 ViewModels — one per screen group (GAP-INVENTORY.md order):
 * usage/billing → media/files → command-center/cron/leaderboard →
 * messaging/webhooks/profiles/starmap/projects → model picker.
 *
 * Every state is one of loading / data / empty / typed error / admin-denied.
 * No fake data: a failed load stays an error card with retry; an admin-only
 * route for a normal user stays a GatedCard. Navigation wiring lives with
 * the coordinator (NavGraph.kt is read-only for this slice).
 */

/** Single-state holder shared by the P1 ViewModels. */
data class P1State<T>(
    val loading: Boolean = false,
    val data: T? = null,
    val error: SelenaError? = null,
    val adminDenied: Boolean = false
) {
    val isEmpty: Boolean get() = !loading && error == null && !adminDenied &&
        (data == null || (data as? Collection<*>)?.isEmpty() == true)
}

open class P1BaseViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    protected val p1 = P1Repository(repo)

    protected fun <T> loadInto(
        state: MutableStateFlow<P1State<T>>,
        block: suspend P1Repository.() -> Result<T>
    ) {
        viewModelScope.launch {
            state.value = P1State(loading = true)
            val result = runCatching { p1.block() }.getOrElse { Result.failure(it) }
            state.value = result.fold(
                onSuccess = { P1State(data = it) },
                onFailure = { e ->
                    val err = e as? SelenaError ?: SelenaError.Gateway(e.message)
                    // Admin-denied is a state, not an error card — typed
                    // check (P1Parsing.isAdminDenied), never a substring
                    // match on Arabic display text (review C1).
                    if (P1Parsing.isAdminDenied(err)) {
                        P1State(adminDenied = true)
                    } else {
                        P1State(error = err)
                    }
                }
            )
        }
    }
}

// ── Usage / billing (R-19, S-11, S-66, S-67, CC-03) ───────────────────────

class P1UsageBillingViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _usage = MutableStateFlow(P1State<UsageCacheEntity>())
    val usage: StateFlow<P1State<UsageCacheEntity>> = _usage.asStateFlow()
    private val _analytics = MutableStateFlow(P1State<AnalyticsUsageResponse>())
    val analytics: StateFlow<P1State<AnalyticsUsageResponse>> = _analytics.asStateFlow()

    init { refresh() }

    fun refresh(days: Int = 30) {
        viewModelScope.launch {
            _usage.value = P1State(loading = true)
            p1.refreshUsage()
                .onSuccess { _usage.value = P1State(data = it) }
                .onFailure { e ->
                    _usage.value = P1State(
                        data = p1.cachedUsage(),
                        error = e as? SelenaError ?: SelenaError.Gateway(e.message)
                    )
                }
        }
        loadInto(_analytics) { analyticsUsage(days) }
    }
}

// ── Media / files (R-09, R-10, C-08, MD-01) ───────────────────────────────

class P1MediaFilesViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _media = MutableStateFlow(P1State<List<MediaEntry>>())
    val media: StateFlow<P1State<List<MediaEntry>>> = _media.asStateFlow()
    private val _files = MutableStateFlow(P1State<List<com.selena.app.network.ManagedFileEntry>>())
    val files: StateFlow<P1State<List<com.selena.app.network.ManagedFileEntry>>> = _files.asStateFlow()
    private val _selected = MutableStateFlow<MediaEntry?>(null)
    val selected: StateFlow<MediaEntry?> = _selected.asStateFlow()

    init { refresh() }

    fun refresh(sessionId: String? = null) {
        loadInto(_media) { mediaList(sessionId) }
        viewModelScope.launch {
            _files.value = P1State(loading = true)
            p1.filesList(null).fold(
                onSuccess = { _files.value = P1State(data = it.entries ?: emptyList()) },
                onFailure = { e -> _files.value = P1State(error = e as? SelenaError ?: SelenaError.Gateway(e.message)) }
            )
        }
    }

    fun refreshSessionFiles(sessionId: String) {
        loadInto(_media) { mediaList(sessionId) }
    }

    fun select(entry: MediaEntry?) { _selected.value = entry }

    fun downloadUrl(path: String, onUrl: (String) -> Unit) {
        viewModelScope.launch { onUrl(p1.mediaDownloadUrl(path)) }
    }
}

// ── Command Center (R-04, CC-02..CC-08) ───────────────────────────────────

class P1CommandCenterViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _status = MutableStateFlow(P1State<StatusResponse>())
    val status: StateFlow<P1State<StatusResponse>> = _status.asStateFlow()
    private val _logs = MutableStateFlow(P1State<LogsResponse>())
    val logs: StateFlow<P1State<LogsResponse>> = _logs.asStateFlow()
    private val _analytics = MutableStateFlow(P1State<AnalyticsUsageResponse>())
    val analytics: StateFlow<P1State<AnalyticsUsageResponse>> = _analytics.asStateFlow()
    private val _logFile = MutableStateFlow("agent")
    val logFile: StateFlow<String> = _logFile.asStateFlow()
    val isSuperAdmin = repo.isSuperAdminFlow

    init { refresh() }

    fun refresh() {
        loadInto(_status) { status() }
        loadInto(_analytics) { analyticsUsage(30) }
        loadLogs(_logFile.value)
    }

    /** CC-06 errors · CC-07 gateway · CC-08 desktop · agent/gui/update. */
    fun loadLogs(file: String, search: String? = null) {
        _logFile.value = file
        loadInto(_logs) { logs(file, 100, search) }
    }
}

// ── Cron + Blueprints + Leaderboard (R-11, R-15, CR-01, R-18) ─────────────

class P1CronLeaderboardViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _jobs = MutableStateFlow(P1State<List<CronJob>>())
    val jobs: StateFlow<P1State<List<CronJob>>> = _jobs.asStateFlow()
    private val _jobDetail = MutableStateFlow(P1State<CronJob>())
    val jobDetail: StateFlow<P1State<CronJob>> = _jobDetail.asStateFlow()
    private val _runs = MutableStateFlow(P1State<List<CronRun>>())
    val runs: StateFlow<P1State<List<CronRun>>> = _runs.asStateFlow()
    private val _blueprints = MutableStateFlow(P1State<List<Blueprint>>())
    val blueprints: StateFlow<P1State<List<Blueprint>>> = _blueprints.asStateFlow()
    private val _targets = MutableStateFlow(P1State<List<DeliveryTarget>>())
    val targets: StateFlow<P1State<List<DeliveryTarget>>> = _targets.asStateFlow()
    private val _leaderboard = MutableStateFlow(P1State<AnalyticsUsageResponse>())
    val leaderboard: StateFlow<P1State<AnalyticsUsageResponse>> = _leaderboard.asStateFlow()

    init { refresh() }

    fun refresh() {
        loadInto(_jobs) { cronJobs() }
        loadInto(_blueprints) { blueprints() }
        loadInto(_targets) { deliveryTargets() }
        loadInto(_leaderboard) { analyticsModels(30) }
    }

    fun openJob(jobId: String) {
        loadInto(_jobDetail) { cronJob(jobId) }
        loadInto(_runs) { cronRuns(jobId) }
    }

    fun createJob(prompt: String, schedule: String, name: String?, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val result = p1.createCronJob(
                com.selena.app.network.CronJobCreate(prompt = prompt, schedule = schedule, name = name)
            )
            onDone(result.isSuccess)
            if (result.isSuccess) refresh()
        }
    }

    fun pause(jobId: String) = act(jobId) { pauseCronJob(jobId) }
    fun resume(jobId: String) = act(jobId) { resumeCronJob(jobId) }
    fun trigger(jobId: String) = act(jobId) { triggerCronJob(jobId) }
    fun cancelRun(jobId: String) = act(jobId) { cancelCronJobRun(jobId) }

    fun delete(jobId: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = p1.deleteCronJob(jobId).isSuccess
            onDone(ok)
            if (ok) refresh()
        }
    }

    private fun act(jobId: String, block: suspend P1Repository.() -> Result<CronJob>) {
        viewModelScope.launch {
            val result = runCatching { p1.block() }.getOrElse { Result.failure(it) }
            result.onSuccess { _jobDetail.value = P1State(data = it); refresh() }
            result.onFailure { e ->
                _jobDetail.value = _jobDetail.value.copy(
                    error = e as? SelenaError ?: SelenaError.Gateway(e.message)
                )
            }
        }
    }
}

// ── Messaging + Webhooks (R-06, M-01, R-07, W-01, W-02) ───────────────────

class P1MessagingWebhooksViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _platforms = MutableStateFlow(P1State<List<MessagingPlatform>>())
    val platforms: StateFlow<P1State<List<MessagingPlatform>>> = _platforms.asStateFlow()
    private val _platformDetail = MutableStateFlow(P1State<MessagingPlatform>())
    val platformDetail: StateFlow<P1State<MessagingPlatform>> = _platformDetail.asStateFlow()
    private val _webhooks = MutableStateFlow(P1State<List<WebhookSubscription>>())
    val webhooks: StateFlow<P1State<List<WebhookSubscription>>> = _webhooks.asStateFlow()
    val isSuperAdmin = repo.isSuperAdminFlow

    init { refresh() }

    fun refresh() {
        loadInto(_platforms) { messagingPlatforms() }
        loadInto(_webhooks) { webhooks() }
    }

    fun openPlatform(platformId: String) {
        loadInto(_platformDetail) { messagingPlatform(platformId) }
    }

    /** W-01 detail is derived from the loaded list — there is no separate
     *  GET /api/webhooks/{name} endpoint server-side (ops.py:158 only). */

    fun createWebhook(body: WebhookCreate, onDone: (WebhookSubscription?) -> Unit) {
        viewModelScope.launch {
            val result = p1.createWebhook(body)
            onDone(result.getOrNull())
            if (result.isSuccess) refresh()
        }
    }

    fun deleteWebhook(name: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = p1.deleteWebhook(name).isSuccess
            onDone(ok)
            if (ok) refresh()
        }
    }

    fun setWebhookEnabled(name: String, enabled: Boolean) {
        viewModelScope.launch {
            if (p1.setWebhookEnabled(name, enabled).isSuccess) refresh()
        }
    }
}

// ── Profiles + Starmap + Projects (R-12, P-01..P-03, R-14, SM-01..03, R-17) ─

class P1ProfilesStarmapProjectsViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _profiles = MutableStateFlow(P1State<List<ProfileItem>>())
    val profiles: StateFlow<P1State<List<ProfileItem>>> = _profiles.asStateFlow()
    private val _memory = MutableStateFlow(P1State<com.selena.app.network.MemoryStatusResponse>())
    val memory: StateFlow<P1State<com.selena.app.network.MemoryStatusResponse>> = _memory.asStateFlow()
    private val _tree = MutableStateFlow(P1State<List<ProjectTreeNode>>())
    val tree: StateFlow<P1State<List<ProjectTreeNode>>> = _tree.asStateFlow()
    val isSuperAdmin = repo.isSuperAdminFlow

    init { refresh() }

    fun refresh() {
        loadInto(_profiles) { profiles() }
        loadInto(_memory) { memoryStatus() }
        loadInto(_tree) { projectsTree() }
    }

    fun createProfile(body: ProfileCreate, onDone: (String?) -> Unit) {
        viewModelScope.launch {
            val result = p1.createProfile(body)
            onDone(result.getOrNull())
            if (result.isSuccess) refresh()
        }
    }

    fun renameProfile(name: String, newName: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = p1.renameProfile(name, newName).isSuccess
            onDone(ok)
            if (ok) refresh()
        }
    }

    fun deleteProfile(name: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = p1.deleteProfile(name).isSuccess
            onDone(ok)
            if (ok) refresh()
        }
    }
}

// ── Model picker + providers (S-17, S-27..S-31, S-68..S-70, C-04) ─────────

class P1ModelPickerViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _info = MutableStateFlow(P1State<ModelInfoResponse>())
    val info: StateFlow<P1State<ModelInfoResponse>> = _info.asStateFlow()
    private val _options = MutableStateFlow(P1State<List<ModelOptionGroup>>())
    val options: StateFlow<P1State<List<ModelOptionGroup>>> = _options.asStateFlow()
    private val _aux = MutableStateFlow(P1State<List<AuxModelSlot>>())
    val aux: StateFlow<P1State<List<AuxModelSlot>>> = _aux.asStateFlow()
    private val _moa = MutableStateFlow(P1State<Pair<Boolean?, com.google.gson.JsonObject?>>())
    val moa: StateFlow<P1State<Pair<Boolean?, com.google.gson.JsonObject?>>> = _moa.asStateFlow()
    private val _pool = MutableStateFlow(P1State<List<CredentialPoolSummary>>())
    val pool: StateFlow<P1State<List<CredentialPoolSummary>>> = _pool.asStateFlow()
    private val _selectedModel = MutableStateFlow<String?>(null)
    val selectedModel: StateFlow<String?> = _selectedModel.asStateFlow()

    init { refresh() }

    fun refresh() {
        loadInto(_info) { modelInfo() }
        loadInto(_options) { modelOptions() }
        loadInto(_aux) { auxiliaryModels() }
        loadInto(_moa) { moaModels() }
        loadInto(_pool) { credentialPoolSummaries() }
    }

    /** S-27 main model set (REST; the lock stays WS-owned per inventory). */
    fun setMainModel(provider: String, model: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val result = p1.setModel("main", provider, model)
            onDone(result.isSuccess)
            if (result.isSuccess) {
                _selectedModel.value = model
                loadInto(_info) { modelInfo() }
            }
        }
    }

    fun setAuxModel(task: String, provider: String, model: String, onDone: (Boolean) -> Unit) {
        viewModelScope.launch {
            val result = p1.setModel(task, provider, model)
            onDone(result.isSuccess)
            if (result.isSuccess) loadInto(_aux) { auxiliaryModels() }
        }
    }
}

// ── B-02 base bot chat ─────────────────────────────────────────────────────

class P1BotChatViewModel(repo: HermesRepository) : P1BaseViewModel(repo) {
    private val _messages = MutableStateFlow<List<MessageEntity>>(emptyList())
    val messages: StateFlow<List<MessageEntity>> = _messages.asStateFlow()
    private val _sending = MutableStateFlow(false)
    val sending: StateFlow<Boolean> = _sending.asStateFlow()
    // NOTE: no local `error` here — BaseViewModel already owns `error`
    // (MutableStateFlow<SelenaError?>); this VM writes that one directly.
    private var sessionId: String? = null
    private var streamingId: String? = null
    private val streamingText = StringBuilder()

    init {
        viewModelScope.launch {
            sessionId = p1.newBotSession().id
        }
    }

    /** One turn via the shared submitTurn (DESIGN-v1.1 §2); the protocol
     *  itself is untouched here — the chat coordinator owns it. */
    fun send(text: String) {
        val sid = sessionId ?: return
        if (_sending.value) return
        _sending.value = true
        error.value = null
        streamingText.clear()
        viewModelScope.launch {
            val queued = repo.queueMessage(sid, text)
            _messages.value = repo.messages(sid)
            val result = p1.submitTurn(sid, text, "DeepSeek V4 · Flash", "Med") { delta ->
                viewModelScope.launch {
                    if (streamingId == null) streamingId = repo.addAssistantMessage(sid, "").id
                    streamingText.append(delta)
                    repo.updateMessageText(streamingId!!, streamingText.toString())
                    _messages.value = repo.messages(sid)
                }
            }
            when (result) {
                is HermesRepository.TurnResult.Success -> {
                    repo.markMessageSent(queued.id)
                    _messages.value = repo.messages(sid)
                }
                is HermesRepository.TurnResult.Failed -> {
                    streamingId?.let { repo.deleteMessage(it) }
                    streamingId = null
                    error.value = result.error
                    _messages.value = repo.messages(sid)
                }
            }
            streamingId = null
            _sending.value = false
        }
    }

    fun clearError() { error.value = null }
}
