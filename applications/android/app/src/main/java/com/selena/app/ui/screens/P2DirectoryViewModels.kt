package com.selena.app.ui.screens

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.selena.app.data.P2Denial
import com.selena.app.data.P2DirectoryParsing
import com.selena.app.data.P2DirectoryRepository
import com.selena.app.data.SelenaError
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * P2-directory ViewModels — the WS-only slice (GAP-INVENTORY.md P2 rows).
 * One ViewModel per group; every state is cached-first with refresh + retry.
 * A 4031 renders as [P2State.Denied] (honest gated state), never as an
 * error card and never as invented rows. No ViewModel here touches chat
 * (R-01/C-01 ChatScreen, TurnProtocol) or the NavGraph.
 */

/** Shared UI state: loading / data / empty / denied / typed error. */
sealed class P2State<out T> {
    data object Loading : P2State<Nothing>()
    data class Data<T>(val items: T, val stale: Boolean = false) : P2State<T>()
    data object Empty : P2State<Nothing>()
    data class Denied(val denial: P2Denial) : P2State<Nothing>()
    data class Failed(val error: SelenaError) : P2State<Nothing>()
}

private fun <T> Result<T>.toP2State(method: String): P2State<T> = fold(
    onSuccess = { value ->
        val list = value as? List<*>
        if (list != null && list.isEmpty()) P2State.Empty else P2State.Data(value)
    },
    onFailure = { e ->
        val denial = P2DirectoryParsing.denialOf(e)
        if (denial != null) P2State.Denied(denial)
        else P2State.Failed(e as? SelenaError ?: SelenaError.Gateway(e.message))
    }
)

private fun Throwable.toSelenaError(): SelenaError =
    this as? SelenaError ?: SelenaError.Gateway(message)

/** Base: loading flag + typed error, cached-first refresh helper. */
open class P2BaseViewModel(protected val repo: P2DirectoryRepository) : ViewModel() {
    val loading = MutableStateFlow(false)
    val error = MutableStateFlow<SelenaError?>(null)
    val isSuperAdmin = MutableStateFlow(false)

    init {
        viewModelScope.launch { isSuperAdmin.value = repo.isSuperAdmin().first() }
    }

    protected fun <T> load(state: MutableStateFlow<P2State<T>>, block: suspend () -> Result<T>) {
        viewModelScope.launch {
            val hadData = state.value is P2State.Data
            if (!hadData) state.value = P2State.Loading
            loading.value = true
            error.value = null
            state.value = block().toP2State("").let {
                // A failed refresh keeps the cached rows visible (stale), never a blank screen.
                if (it is P2State.Failed && hadData) state.value else it
            }
            loading.value = false
        }
    }
}

// ------------------------------------------------------------ Capabilities (R-05, CAP-01..07)

class P2CapabilitiesViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val skills = MutableStateFlow<P2State<List<P2DirectoryParsing.SkillRow>>>(P2State.Loading)
    val plugins = MutableStateFlow<P2State<List<P2DirectoryParsing.PluginRow>>>(P2State.Loading)
    val connectors = MutableStateFlow<P2State<List<P2DirectoryParsing.ConnectorRow>>>(P2State.Loading)
    val toolsets = MutableStateFlow<P2State<List<P2DirectoryParsing.ToolRow>>>(P2State.Loading)
    val mcpServers = MutableStateFlow<P2State<List<P2DirectoryParsing.McpServerRow>>>(P2State.Loading)
    val catalog = MutableStateFlow<P2State<List<P2DirectoryParsing.SkillRow>>>(P2State.Loading)
    val skillDetail = MutableStateFlow<Map<String, Any?>?>(null)
    val detailLoading = MutableStateFlow(false)

    fun refreshSkills() = load(skills) { repo.listSkills() }
    fun refreshPlugins() = load(plugins) { repo.listPlugins() }
    fun refreshConnectors() = load(connectors) { repo.listConnectors() }
    fun refreshToolsets() = load(toolsets) { repo.listToolsets() }
    fun refreshMcpServers() = load(mcpServers) { repo.listMcpServers() }
    fun refreshAll() {
        refreshSkills(); refreshPlugins(); refreshConnectors(); refreshToolsets(); refreshMcpServers()
    }

    /** CAP-05 catalog browser — skills.manage action=browse, paged. */
    fun browseCatalog(page: Int) = load(catalog) { repo.browseSkills(page) }

    /** CAP-06 skill detail dialog — skills.manage action=inspect. */
    fun openSkillDetail(name: String) {
        viewModelScope.launch {
            detailLoading.value = true
            repo.inspectSkill(name).onSuccess { skillDetail.value = it }
                .onFailure { error.value = it.toSelenaError() }
            detailLoading.value = false
        }
    }

    fun closeSkillDetail() { skillDetail.value = null }
}

// ------------------------------------------------------------ Agents (R-13, R-16, CC-05)

class P2AgentsViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val agents = MutableStateFlow<P2State<List<P2DirectoryParsing.AgentRow>>>(P2State.Loading)
    val subagents = MutableStateFlow<P2State<P2DirectoryParsing.SubagentList>>(P2State.Loading)
    val agentLog = MutableStateFlow<P2State<List<Map<String, Any?>>>>(P2State.Loading)
    val tree = MutableStateFlow<Map<String, List<Map<String, Any?>>>>(emptyMap())

    fun refreshAgents() = load(agents) { repo.listAgents() }

    /** R-13/R-16: own subagents for one session + the generation tree built from lineage. */
    fun refreshSubagents(sessionId: String) {
        viewModelScope.launch {
            subagents.value = P2State.Loading
            repo.listSubagents(sessionId).onSuccess {
                subagents.value = if (it.subagents.isEmpty() && it.delegations.isEmpty()) P2State.Empty
                else P2State.Data(it)
                tree.value = P2DirectoryParsing.generationTree(it.subagents)
            }.onFailure {
                subagents.value = P2DirectoryParsing.denialOf(it)?.let { d -> P2State.Denied(d) }
                    ?: P2State.Failed(it.toSelenaError())
            }
        }
    }

    /** CC-05 agent log: session events + one subagent tail. */
    fun refreshAgentLog(sessionId: String) {
        viewModelScope.launch {
            agentLog.value = P2State.Loading
            val events = repo.sessionEventsSince(sessionId)
            val tail = repo.tailSubagent(sessionId)
            events.onSuccess { rows ->
                val withTail = tail.getOrNull()?.takeIf { it.isNotBlank() }
                    ?.let { rows + mapOf<String, Any?>("type" to "subagent.tail", "text" to it) } ?: rows
                agentLog.value = if (withTail.isEmpty()) P2State.Empty else P2State.Data(withTail)
            }.onFailure {
                agentLog.value = P2DirectoryParsing.denialOf(it)?.let { d -> P2State.Denied(d) }
                    ?: P2State.Failed(it.toSelenaError())
            }
        }
    }
}

// ------------------------------------------------------------ Sessions (C-01, C-05, CC-01)

class P2SessionsViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val sessions = MutableStateFlow<P2State<List<P2DirectoryParsing.SessionRow>>>(P2State.Loading)
    val detail = MutableStateFlow<P2State<List<Map<String, Any?>>>>(P2State.Loading)
    val selectedId = MutableStateFlow<String?>(null)

    fun refresh() = load(sessions) { repo.listSessions() }

    /** C-01 session detail: history of the picked session (claims-filtered server-side). */
    fun openSession(id: String) {
        selectedId.value = id
        viewModelScope.launch {
            detail.value = P2State.Loading
            repo.sessionHistory(id).onSuccess {
                detail.value = if (it.isEmpty()) P2State.Empty else P2State.Data(it)
            }.onFailure {
                detail.value = P2DirectoryParsing.denialOf(it)?.let { d -> P2State.Denied(d) }
                    ?: P2State.Failed(it.toSelenaError())
            }
        }
    }
}

// ------------------------------------------------------------ Session import (R-02, SI-01 — admin-only)

class P2SessionImportViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val foreign = MutableStateFlow<P2State<List<Map<String, Any?>>>>(P2State.Loading)
    val importProgress = MutableStateFlow<String?>(null)
    val importResult = MutableStateFlow<Map<String, Any?>?>(null)

    fun refresh() = load(foreign) { repo.listForeignSessions() }

    fun preview(id: String, onDone: (Map<String, Any?>?) -> Unit) {
        viewModelScope.launch {
            repo.previewForeignSession(id).onSuccess { onDone(it) }
                .onFailure { error.value = it.toSelenaError(); onDone(null) }
        }
    }

    /** SI-01 import flow: preview -> import, with honest progress text (never a fake %). */
    fun import(id: String) {
        viewModelScope.launch {
            importProgress.value = "جارٍ الاستيراد…"
            importResult.value = null
            repo.importForeignSession(id).onSuccess {
                importProgress.value = null
                importResult.value = it
                refresh()
            }.onFailure {
                importProgress.value = null
                error.value = it.toSelenaError()
            }
        }
    }
}

// ------------------------------------------------------------ Groups (R-21, G-01..G-05)

class P2GroupsViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val groups = MutableStateFlow<P2State<List<P2DirectoryParsing.GroupRow>>>(P2State.Loading)
    val selectedId = MutableStateFlow<String?>(null)
    val groupDetail = MutableStateFlow<Map<String, Any?>?>(null)
    val groupLog = MutableStateFlow<P2State<List<Map<String, Any?>>>>(P2State.Loading)

    /** Normal users get the 4031 denial state here — the list is admin-only. */
    fun refresh() = load(groups) { repo.listGroups() }

    fun openGroup(id: String) {
        selectedId.value = id
        viewModelScope.launch {
            repo.groupState(id).onSuccess { groupDetail.value = it }
                .onFailure { error.value = it.toSelenaError() }
            groupLog.value = P2State.Loading
            repo.groupLog(id).onSuccess {
                groupLog.value = if (it.isEmpty()) P2State.Empty else P2State.Data(it)
            }.onFailure {
                groupLog.value = P2DirectoryParsing.denialOf(it)?.let { d -> P2State.Denied(d) }
                    ?: P2State.Failed(it.toSelenaError())
            }
        }
    }

    fun createGroup(name: String) {
        viewModelScope.launch {
            repo.createGroup(name).onSuccess { refresh() }
                .onFailure { error.value = it.toSelenaError() }
        }
    }
}

// ------------------------------------------------------------ Bots directory (B-01..B-23)

class P2BotsViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val roster = MutableStateFlow<P2State<List<P2DirectoryParsing.BotProfile>>>(P2State.Loading)
    val sections = MutableStateFlow<Map<String, List<P2DirectoryParsing.BotProfile>>>(emptyMap())
    val routines = MutableStateFlow<P2State<Map<String, Any?>>>(P2State.Loading)
    val mentionQuery = MutableStateFlow("")
    val mentions: StateFlow<List<P2DirectoryParsing.BotProfile>> = MutableStateFlow(emptyList())

    /** Cached-first: a timed-out profiles.list keeps the cached roster + Retry. */
    fun refresh() {
        val cached = (roster.value as? P2State.Data)?.items ?: emptyList()
        if (cached.isEmpty()) roster.value = P2State.Loading
        loading.value = true
        viewModelScope.launch {
            repo.listProfiles().onSuccess { rows ->
                roster.value = if (rows.isEmpty()) P2State.Empty else P2State.Data(rows)
                applyLocalSections(rows)
            }.onFailure { e ->
                roster.value = if (cached.isNotEmpty()) P2State.Data(cached, stale = true)
                else P2DirectoryParsing.denialOf(e)?.let { P2State.Denied(it) }
                    ?: P2State.Failed(e.toSelenaError())
            }
            loading.value = false
        }
    }

    /**
     * B-05/B-11/B-12 sections: NO section RPC exists — sections are LOCAL-ONLY
     * grouping (one default section until a server op is traced). Renames and
     * moves never claim a server round trip.
     */
    fun applyLocalSections(rows: List<P2DirectoryParsing.BotProfile>) {
        sections.value = mapOf("البوتات" to rows)
    }

    fun newSection(name: String) {
        val current = sections.value.toMutableMap()
        if (!current.containsKey(name)) current[name] = emptyList()
        sections.value = current
    }

    fun renameSection(oldName: String, newName: String) {
        val current = sections.value.toMutableMap()
        val rows = current.remove(oldName) ?: return
        current[newName] = rows
        sections.value = current
    }

    fun moveBotToSection(botName: String, section: String) {
        val current = sections.value.mapValues { (_, rows) -> rows.filter { it.name != botName }.toMutableList() }.toMutableMap()
        val target = current.getOrPut(section) { mutableListOf() }
        val bot = (roster.value as? P2State.Data)?.items?.firstOrNull { it.name == botName } ?: return
        target.add(bot)
        sections.value = current
    }

    /** B-06 new bot — profiles.create (traced). */
    fun createBot(name: String, description: String?) {
        viewModelScope.launch {
            repo.createBot(name, description).onSuccess { refresh() }
                .onFailure { error.value = it.toSelenaError() }
        }
    }

    /** B-09 edit profile — profiles.configure (traced). */
    fun editBot(name: String, fields: Map<String, Any?>) {
        viewModelScope.launch {
            repo.configureBot(name, fields).onSuccess { refresh() }
                .onFailure { error.value = it.toSelenaError() }
        }
    }

    /** B-22 avatar — profiles.set_asset (method traced; payload shape untraced, failure is honest). */
    fun setAvatar(name: String, asset: String, data: String) {
        viewModelScope.launch {
            repo.setBotAsset(name, asset, data).onSuccess { refresh() }
                .onFailure { error.value = it.toSelenaError() }
        }
    }

    /** B-10 delete: no RPC exists — the UI shows the honest state from [repo.deleteBotUnsupported]. */
    fun deleteBotError(): SelenaError.BridgeGap = repo.deleteBotUnsupported()

    /** B-15 routine board — cron.manage (traced); cron REST itself is R-11/P1. */
    fun refreshRoutines() = load(routines) { repo.cronManage("list") }

    /** B-20 @ completions over the cached roster only — never a live lookup per keystroke. */
    fun updateMentions(query: String) {
        mentionQuery.value = query
        val rows = (roster.value as? P2State.Data)?.items ?: emptyList()
        (mentions as MutableStateFlow).value = P2DirectoryParsing.mentionCompletions(rows, query)
    }
}

// ------------------------------------------------------------ Artifacts attach (R-08)

class P2ArtifactsViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val attachResult = MutableStateFlow<String?>(null)

    /** Bytes only — the caller supplies base64 bytes from the system picker; a host path is never sent. */
    fun attach(kind: String, sessionId: String, name: String, base64Bytes: String) {
        viewModelScope.launch {
            val result = when (kind) {
                "image" -> repo.attachImage(sessionId, name, base64Bytes)
                "pdf" -> repo.attachPdf(sessionId, name, base64Bytes)
                else -> repo.attachFile(sessionId, name, base64Bytes)
            }
            result.onSuccess { attachResult.value = "تم الإرفاق: $name" }
                .onFailure { error.value = it.toSelenaError() }
        }
    }
}

// ------------------------------------------------------------ Screen (C-02, B-16, B-17 — read-only)

class P2ScreenViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    val status = MutableStateFlow<P2State<Map<String, Any?>>>(P2State.Loading)
    val observe = MutableStateFlow<Map<String, Any?>?>(null)
    /** Display control is denied 4031 for everyone incl. superadmin — this is always true. */
    val controlDenied = MutableStateFlow(true)

    fun refreshStatus() = load(status) { repo.displayStatus() }

    /** display.observe — read-only watch ticket; never followed by a lease acquire. */
    fun observe() {
        viewModelScope.launch {
            repo.displayObserve().onSuccess { observe.value = it }
                .onFailure { error.value = it.toSelenaError() }
        }
    }
}

// ------------------------------------------------------------ Live Mode (C-03 — Gemini Live, gated)

class P2LiveModeViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    /** One free minute per user, then the call stops; the free minute is server-enforced. */
    val freeMinutesLeft = MutableStateFlow(1)
    val liveAvailable = MutableStateFlow(false)

    /** No gateway RPC starts Live Mode — this only records the honest gated state. */
    fun markUnavailable() { liveAvailable.value = false }
}

// ------------------------------------------------------------ Messaging pairing (M-02 — UNTRACED on WS)

class P2MessagingPairingViewModel(repo: P2DirectoryRepository) : P2BaseViewModel(repo) {
    /**
     * No pairing RPC exists in the 262-method gateway contract (only the
     * `pairing.changed` event); the desktop QR flow is REST
     * (/api/pairing, /api/messaging/telegram/onboarding/…). This ViewModel
     * therefore holds the honest untraced state and nothing else.
     */
    val pairingUntraced = MutableStateFlow(true)
}
