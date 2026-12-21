package com.selena.app.ui.screens

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.selena.app.data.BridgeGaps
import com.selena.app.data.Destination
import com.selena.app.data.HermesRepository
import com.selena.app.data.SelenaError
import com.selena.app.data.local.AlarmEntity
import com.selena.app.data.local.BotEntity
import com.selena.app.data.local.MessageEntity
import com.selena.app.data.local.SessionEntity
import com.selena.app.data.local.UsageCacheEntity
import com.selena.app.ui.components.RobotMood
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * One ViewModel per screen (anti-merge rule, DESIGN-v3 §3.1): each screen is a
 * real Compose destination with its own route, ViewModel, and data source.
 * All ViewModels read Room via HermesRepository; the server owns intelligence.
 */

open class BaseViewModel(protected val repo: HermesRepository) : ViewModel() {
    val loading = MutableStateFlow(false)
    val error = MutableStateFlow<SelenaError?>(null)
    val offline = MutableStateFlow(false)
    protected fun <T> runGuarded(block: suspend () -> T, onOk: (T) -> Unit = {}) {
        viewModelScope.launch {
            loading.value = true
            error.value = null
            try {
                onOk(block())
            } catch (e: Exception) {
                error.value = when (e) {
                    is HermesRepository.AuthException -> SelenaError.Auth()
                    is java.net.UnknownHostException -> SelenaError.Offline().also { offline.value = true }
                    else -> SelenaError.Gateway(e.message)
                }
            } finally {
                loading.value = false
            }
        }
    }
}

class ChatViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    private val sessionId = MutableStateFlow<String?>(null)
    val messages: StateFlow<List<MessageEntity>> = MutableStateFlow(emptyList())
    val mood = MutableStateFlow(RobotMood.IDLE)
    val isStreaming = MutableStateFlow(false)
    val isListening = MutableStateFlow(false)
    val model = MutableStateFlow("DeepSeek V4 · Flash")
    val effort = MutableStateFlow("Med")

    private val models = listOf("DeepSeek V4 · Flash", "DeepSeek V4.1", "Gemini Live")
    private val efforts = listOf("Low", "Med", "High")

    init {
        viewModelScope.launch {
            val sessions = repo.sessions()
            val session = sessions.firstOrNull() ?: repo.newSession()
            sessionId.value = session.id
            (messages as MutableStateFlow).value = repo.messages(session.id)
        }
    }

    fun cycleModel() {
        val i = models.indexOf(model.value)
        model.value = models[(i + 1) % models.size]
        viewModelScope.launch { repo.store.saveModel(model.value, effort.value) }
    }

    fun cycleEffort() {
        val i = efforts.indexOf(effort.value)
        effort.value = efforts[(i + 1) % efforts.size]
        viewModelScope.launch { repo.store.saveModel(model.value, effort.value) }
    }

    fun toggleListening() { isListening.value = !isListening.value }

    /** Send: optimistic local write ("لم تُرسل بعد" until ack), then the real
     * gateway turn (DESIGN-v1.1 §2): session.create/resume -> prompt.submit ->
     * stream deltas into ONE assistant message -> settle. The old code called
     * the non-existent `session.send` and treated any non-null raw frame as
     * success — that is D-1, and it also appended one message per stream chunk.
     * A second send while a turn is running is ignored (one live turn). */
    fun send(text: String) {
        val sid = sessionId.value ?: return
        if (isStreaming.value) return
        sendJob = viewModelScope.launch {
            val queued = repo.queueMessage(sid, text)
            (messages as MutableStateFlow).value = repo.messages(sid)
            mood.value = RobotMood.THINKING
            isStreaming.value = true
            streamingText.clear()
            streamingMessageId = null
            try {
                val result = repo.submitTurn(sid, text, model.value, effort.value) { delta ->
                    viewModelScope.launch {
                        streamingMutex.withLock {
                            if (streamingMessageId == null) {
                                streamingMessageId = repo.addAssistantMessage(sid, "").id
                            }
                            streamingText.append(delta)
                            repo.updateMessageText(streamingMessageId!!, streamingText.toString())
                            (messages as MutableStateFlow).value = repo.messages(sid)
                        }
                    }
                }
                when (result) {
                    is HermesRepository.TurnResult.Success -> {
                        repo.markMessageSent(queued.id)
                        mood.value = RobotMood.HAPPY
                        (messages as MutableStateFlow).value = repo.messages(sid)
                    }
                    is HermesRepository.TurnResult.Failed -> {
                        // Partial stream is NOT a reply: drop the interim bubble.
                        streamingMessageId?.let { repo.deleteMessage(it) }
                        streamingMessageId = null
                        mood.value = RobotMood.ERROR
                        val card = result.verbatimAr
                            ?: "⚠ ${result.error.headlineAr}\n${result.error.hintAr}"
                        appendAssistant(card)
                    }
                }
            } catch (e: CancellationException) {
                // stopTurn: keep the partial reply; the server turn was interrupted.
                mood.value = RobotMood.IDLE
                throw e
            } finally {
                isStreaming.value = false
            }
        }
    }

    /**
     * Stop button: cancel the local send job AND interrupt the server turn
     * (`session.interrupt` on the live runtime id). Cancelling the job alone
     * would leave the turn running server-side. The composer UI does not wire
     * this yet — the v4 literal-copy skin pass owns the stop button (the
     * webapp chat has one); this is ready for it.
     */
    fun stopTurn() {
        val runtimeId = repo.activeRuntimeSessionId()
        sendJob?.cancel()
        sendJob = null
        if (runtimeId != null) {
            viewModelScope.launch { repo.interruptTurn(runtimeId) }
        }
    }

    private var sendJob: Job? = null
    private var streamingMessageId: String? = null
    private val streamingText = StringBuilder()
    private val streamingMutex = Mutex()

    private suspend fun appendAssistant(text: String) {
        val sid = sessionId.value ?: return
        repo.addAssistantMessage(sid, text)
        (messages as MutableStateFlow).value = repo.messages(sid)
    }
}

class UsageViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val usage: StateFlow<UsageCacheEntity?> = MutableStateFlow(null)
    init { refresh() }
    fun refresh() = runGuarded(
        block = { repo.refreshUsage().getOrThrow() },
        onOk = { (usage as MutableStateFlow).value = it }
    ).also {
        viewModelScope.launch { (usage as MutableStateFlow).value = repo.cachedUsage() }
    }
}

class BotsViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val bots: StateFlow<List<BotEntity>> = MutableStateFlow(emptyList())
    init { refresh() }
    fun refresh() {
        viewModelScope.launch { (bots as MutableStateFlow).value = repo.bots() }
        repo.refreshBots { result ->
            result.onFailure { error.value = it as? SelenaError ?: SelenaError.Gateway() }
            viewModelScope.launch { (bots as MutableStateFlow).value = repo.bots() }
        }
    }
}

class SessionsViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val sessions: StateFlow<List<SessionEntity>> = MutableStateFlow(emptyList())
    init { refresh() }
    fun refresh() = runGuarded(block = { repo.sessions() }, onOk = { (sessions as MutableStateFlow).value = it })
    fun newSession(onCreated: (String) -> Unit) {
        viewModelScope.launch {
            val s = repo.newSession()
            (sessions as MutableStateFlow).value = repo.sessions()
            onCreated(s.id)
        }
    }
}

class AlarmsViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val alarms: StateFlow<List<AlarmEntity>> = MutableStateFlow(emptyList())
    init { refresh() }
    fun refresh() = runGuarded(block = { repo.alarms() }, onOk = { (alarms as MutableStateFlow).value = it })
    fun add(title: String, triggerAtMs: Long, sessionId: String?) {
        viewModelScope.launch {
            repo.addAlarm(title, triggerAtMs, sessionId)
            (alarms as MutableStateFlow).value = repo.alarms()
        }
    }
    fun setEnabled(id: Int, enabled: Boolean) {
        viewModelScope.launch {
            repo.setAlarmEnabled(id, enabled)
            (alarms as MutableStateFlow).value = repo.alarms()
        }
    }
}

class LoginViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val signedIn = MutableStateFlow(false)
    fun attemptLogin(username: String, password: String, onDone: (Boolean, String?) -> Unit) {
        viewModelScope.launch {
            loading.value = true
            val result = repo.login(username, password)
            loading.value = false
            result.onSuccess {
                signedIn.value = true
                onDone(true, null)
            }.onFailure { e ->
                // BG-AUTH-01: the endpoint may not exist — report honestly.
                error.value = SelenaError.Auth()
                onDone(false, e.message)
            }
        }
    }
    fun continueOffline(onDone: () -> Unit) { onDone() }
}

/** Generic sub-destination ViewModel: every (b) row has a real route + data source. */
class DestinationViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val destination: StateFlow<Destination?> = MutableStateFlow(null)
    val gap = MutableStateFlow<BridgeGaps.Gap?>(null)
    fun open(dest: Destination) {
        (destination as MutableStateFlow).value = dest
        gap.value = when (dest.ref) {
            "R-20" -> BridgeGaps.forRef("R-20")
            "R-22", "K-01", "K-02" -> BridgeGaps.forRef("R-22 / K-01 / K-02")
            "S-52", "S-53", "S-54" -> BridgeGaps.forRef("S-52 / S-53 / S-54")
            "S-71" -> BridgeGaps.forRef("S-71")
            "C-09" -> BridgeGaps.forRef("C-09")
            else -> null
        }
        if (dest.ref == "R-21" || dest.ref.startsWith("G-")) {
            viewModelScope.launch {
                if (!repo.isSuperAdmin()) {
                    gap.value = BridgeGaps.forRef("R-21 / G-01..G-05")
                }
            }
        }
    }
}

class SettingsViewModel(repo: HermesRepository) : BaseViewModel(repo) {
    val sections = MutableStateFlow(
        listOf(
            "النموذج" to listOf("S-27", "S-28", "S-29", "S-30", "S-31"),
            "المحادثة" to listOf("S-32", "S-33"),
            "المظهر" to listOf("S-21", "S-22", "S-23", "S-24", "S-25", "S-26"),
            "مساحة العمل" to listOf("S-34", "S-35", "S-36"),
            "الأمان" to listOf("S-37", "S-38", "S-39"),
            "المتصفح" to listOf("S-40", "S-41"),
            "الذاكرة والسياق" to listOf("S-42", "S-43"),
            "الصوت" to listOf("S-44", "S-45", "S-46"),
            "متقدم" to listOf("S-47", "S-48", "S-49", "S-50", "S-51"),
            "الإشعارات" to listOf("S-58", "S-59"),
            "الفوترة" to listOf("S-66", "S-67"),
            "المزودون" to listOf("S-68", "S-69", "S-70", "S-71"),
            "البوابة" to listOf("S-52", "S-53", "S-54"),
            "الوصول عبر الويب" to listOf("S-20"),
            "اختصارات لوحة المفاتيح" to listOf("S-13", "S-55", "S-56", "S-57"),
            "الأدوات والمفاتيح" to listOf("S-72", "S-73"),
            "الجلسات" to listOf("S-60", "S-61"),
            // FIX ROUND 2026-11-14 (F3): the vault family was missing from Settings —
            // S-19 is the view (section title) and S-62/S-63 are its sub-pages.
            "الخزنة" to listOf("S-19", "S-62", "S-63"),
            "الإضافات" to listOf("S-74"),
            "حول" to listOf("S-64", "S-65")
        )
    )
}
