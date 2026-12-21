package com.selena.app.ui.screens

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.selena.app.data.P2Result
import com.selena.app.data.P2Settings
import com.selena.app.data.P2SettingsRepository
import com.selena.app.data.SelenaError
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * P2 settings ViewModels — one per settings group (GAP-INVENTORY.md P2 slice).
 * Pattern (same as the app's other ViewModels, without touching them):
 * load from the local DataStore cache first, then refresh from the gateway WS;
 * writes persist locally first, then send only when the key is
 * normal-user-settable AND a runtime session id is available
 * (P2SettingsRepository.writeConfigValue enforces both fail-closed).
 *
 * The runtime session id is supplied by the caller (the open chat session's
 * binding) at set-time — a ViewModel never invents one, and a local UUID is
 * never sent as `session_id` (TurnProtocol rule).
 */

data class P2SectionState(
    val loading: Boolean = false,
    /** Display values by config key (cached first, refreshed from WS). */
    val values: Map<String, String> = emptyMap(),
    /** Keys whose value is local-only (outbox / gated write). */
    val localOnlyKeys: Set<String> = emptySet(),
    /** Keys the server refuses for a normal user (4031) — honest gated rows. */
    val gatedKeys: Set<String> = emptySet(),
    val error: SelenaError? = null,
    val noteAr: String? = null
)

/** Factory — the coordinator adds this to RepoFactory at integration time (NavGraph is read-only here). */
@Suppress("UNCHECKED_CAST")
class P2SettingsVmFactory(private val repo: P2SettingsRepository) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T = when (modelClass) {
        ModelSettingsViewModel::class.java -> ModelSettingsViewModel(repo)
        ChatSettingsViewModel::class.java -> ChatSettingsViewModel(repo)
        AppearanceSettingsViewModel::class.java -> AppearanceSettingsViewModel(repo)
        WorkspaceSettingsViewModel::class.java -> WorkspaceSettingsViewModel(repo)
        SecuritySettingsViewModel::class.java -> SecuritySettingsViewModel(repo)
        BrowserSettingsViewModel::class.java -> BrowserSettingsViewModel(repo)
        MemorySettingsViewModel::class.java -> MemorySettingsViewModel(repo)
        VoiceSettingsViewModel::class.java -> VoiceSettingsViewModel(repo)
        AdvancedSettingsViewModel::class.java -> AdvancedSettingsViewModel(repo)
        NotificationsSettingsViewModel::class.java -> NotificationsSettingsViewModel(repo)
        SessionsSettingsViewModel::class.java -> SessionsSettingsViewModel(repo)
        VaultSettingsViewModel::class.java -> VaultSettingsViewModel(repo)
        KeysSettingsViewModel::class.java -> KeysSettingsViewModel(repo)
        PluginsSettingsViewModel::class.java -> PluginsSettingsViewModel(repo)
        AboutSettingsViewModel::class.java -> AboutSettingsViewModel(repo)
        GatewaySettingsViewModel::class.java -> GatewaySettingsViewModel(repo)
        WebAccessSettingsViewModel::class.java -> WebAccessSettingsViewModel(repo)
        else -> throw IllegalArgumentException("Unknown P2 ViewModel ${modelClass.name}")
    } as T
}

/**
 * Base for the config-section ViewModels. `refs` are the inventory refs this
 * VM serves (e.g. S-01 + its children); their traced fields come from
 * [P2Settings.FIELDS_BY_REF] — never invented.
 */
open class P2SectionViewModel(
    protected val repo: P2SettingsRepository,
    private val refs: List<String>
) : ViewModel() {
    private val _state = MutableStateFlow(P2SectionState(loading = true))
    val state: StateFlow<P2SectionState> = _state.asStateFlow()

    /** All traced field keys for these refs (prefix keys included as-is). */
    val fieldKeys: List<String>
        get() = refs.flatMap { P2Settings.FIELDS_BY_REF[it] ?: emptyList() }.map { it.key }.distinct()

    /** Keys readable over the WS for a normal user (have a gateway getter, not blocked). */
    private val wsReadableKeys: List<String>
        get() = refs.flatMap { P2Settings.FIELDS_BY_REF[it] ?: emptyList() }
            .filter { it.wsReadable && !P2Settings.isPrefixKey(it.key) }.map { it.key }.distinct()

    init { refresh() }

    fun refresh() {
        viewModelScope.launch {
            _state.value = _state.value.copy(loading = true, error = null)
            // 1. Local cache first — the screen never blanks while offline.
            val cached = repo.cachedValues(fieldKeys.filterNot { P2Settings.isPrefixKey(it) })
            val gated = refs.flatMap { P2Settings.FIELDS_BY_REF[it] ?: emptyList() }
                .filter { !it.wsWritable && !P2Settings.isPrefixKey(it.key) }.map { it.key }.toSet()
            _state.value = P2SectionState(loading = true, values = cached, gatedKeys = gated)
            // 2. Refresh the WS-readable keys from the gateway.
            val fresh = cached.toMutableMap()
            var firstError: SelenaError? = null
            for (key in wsReadableKeys) {
                when (val res = repo.readConfigValue(key)) {
                    is P2Result.Ok -> res.value?.let { fresh[key] = it }
                    is P2Result.Gated -> { /* keep cached; row already marked gated if unwritable */ }
                    is P2Result.Failed -> if (firstError == null) firstError = res.error
                    is P2Result.LocalOnly -> { /* nothing to refresh */ }
                }
            }
            _state.value = P2SectionState(values = fresh, gatedKeys = gated, error = firstError)
        }
    }

    /**
     * Write one key. `runtimeSessionId` is the open chat session's runtime id
     * (or null when no session is open — then the write stays local-only).
     */
    fun setValue(key: String, value: String, runtimeSessionId: String? = null) {
        viewModelScope.launch {
            val current = _state.value
            _state.value = current.copy(values = current.values + (key to value))
            when (val res = repo.writeConfigValue(key, value, runtimeSessionId)) {
                is P2Result.Ok -> {
                    _state.value = _state.value.copy(
                        localOnlyKeys = _state.value.localOnlyKeys - key, noteAr = null
                    )
                }
                is P2Result.LocalOnly -> {
                    _state.value = _state.value.copy(
                        localOnlyKeys = _state.value.localOnlyKeys + key, noteAr = res.noteAr
                    )
                }
                is P2Result.Gated -> {
                    _state.value = _state.value.copy(
                        localOnlyKeys = _state.value.localOnlyKeys + key,
                        gatedKeys = _state.value.gatedKeys + key, noteAr = res.reasonAr
                    )
                }
                is P2Result.Failed -> {
                    _state.value = _state.value.copy(error = res.error)
                }
            }
        }
    }
}

// ── One ViewModel per settings group ───────────────────────────────────────

class ModelSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-01"))
class ChatSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-02", "S-32", "S-33"))
class AppearanceSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-03")) {
    // S-03 is local-only (P3 rows S-21..S-26 + read-only gateway theme/density).
    private val _theme = MutableStateFlow<String?>(null)
    val theme: StateFlow<String?> = _theme.asStateFlow()
    private val _density = MutableStateFlow<String?>(null)
    val density: StateFlow<String?> = _density.asStateFlow()

    init {
        viewModelScope.launch {
            _theme.value = repo.localText("appearance.theme")
            _density.value = repo.localText("appearance.density")
            // Read-only gateway values (config.get theme/density are allowlisted reads).
            when (val t = repo.readConfigValue("theme")) {
                is P2Result.Ok -> t.value?.let { if (_theme.value == null) _theme.value = it }
                else -> { /* keep local */ }
            }
            when (val d = repo.readConfigValue("density")) {
                is P2Result.Ok -> d.value?.let { if (_density.value == null) _density.value = it }
                else -> { /* keep local */ }
            }
        }
    }

    fun setTheme(value: String) {
        viewModelScope.launch { repo.setLocalText("appearance.theme", value); _theme.value = value }
    }

    fun setDensity(value: String) {
        viewModelScope.launch { repo.setLocalText("appearance.density", value); _density.value = value }
    }
}
class WorkspaceSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-04", "S-34", "S-35", "S-36"))
class SecuritySettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-05", "S-37", "S-38", "S-39")) {
    private val _pending = MutableStateFlow<List<P2Settings.ApprovalRow>>(emptyList())
    val pendingApprovals: StateFlow<List<P2Settings.ApprovalRow>> = _pending.asStateFlow()
    private val _approvalsError = MutableStateFlow<SelenaError?>(null)
    val approvalsError: StateFlow<SelenaError?> = _approvalsError.asStateFlow()

    fun refreshApprovals(runtimeSessionId: String) {
        viewModelScope.launch {
            when (val res = repo.pendingApprovals(runtimeSessionId)) {
                is P2Result.Ok -> { _pending.value = res.value; _approvalsError.value = null }
                is P2Result.Gated -> _approvalsError.value = SelenaError.Gateway(res.reasonAr)
                is P2Result.Failed -> _approvalsError.value = res.error
                is P2Result.LocalOnly -> { /* no live data; keep cached empty */ }
            }
        }
    }

    fun respond(runtimeSessionId: String, requestId: String, choice: String, onDone: () -> Unit = {}) {
        viewModelScope.launch {
            when (repo.respondApproval(runtimeSessionId, requestId, choice)) {
                is P2Result.Ok -> {
                    _pending.value = _pending.value.filterNot { it.requestId == requestId }
                    onDone()
                }
                is P2Result.Gated -> _approvalsError.value = SelenaError.Gateway("الخادم يرفض هذا الرد (4031).")
                is P2Result.Failed -> { /* error shown by refresh */ }
                is P2Result.LocalOnly -> { /* not sent */ }
            }
        }
    }
}
class BrowserSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-06", "S-40", "S-41"))
class MemorySettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-07", "S-42", "S-43"))
class VoiceSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-08", "S-44", "S-45", "S-46"))
class AdvancedSettingsViewModel(repo: P2SettingsRepository) : P2SectionViewModel(repo, listOf("S-09", "S-47", "S-48", "S-49", "S-50", "S-51")) {
    private val _toolsets = MutableStateFlow<List<P2Settings.ToolsetRow>>(emptyList())
    val toolsets: StateFlow<List<P2Settings.ToolsetRow>> = _toolsets.asStateFlow()

    fun refreshTools() {
        viewModelScope.launch {
            when (val res = repo.listToolsets()) {
                is P2Result.Ok -> _toolsets.value = res.value
                is P2Result.Failed -> { /* error surfaces via section state */ }
                else -> { /* gated/local-only: keep empty with honest state */ }
            }
        }
    }
}
class NotificationsSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    // S-15/S-58/S-59: webapp client-local stores only — local toggles, no WS.
    private val _alerts = MutableStateFlow<Boolean?>(null)
    val alertsEnabled: StateFlow<Boolean?> = _alerts.asStateFlow()
    private val _sounds = MutableStateFlow<Boolean?>(null)
    val soundsEnabled: StateFlow<Boolean?> = _sounds.asStateFlow()
    private val _hapticsMuted = MutableStateFlow<Boolean?>(null)
    val hapticsMuted: StateFlow<Boolean?> = _hapticsMuted.asStateFlow()

    init {
        viewModelScope.launch {
            _alerts.value = repo.localToggle("notifications.alerts")
            _sounds.value = repo.localToggle("notifications.sounds")
            _hapticsMuted.value = repo.localToggle("notifications.haptics_muted")
        }
    }

    fun setAlerts(enabled: Boolean) {
        viewModelScope.launch { repo.setLocalToggle("notifications.alerts", enabled); _alerts.value = enabled }
    }

    fun setSounds(enabled: Boolean) {
        viewModelScope.launch { repo.setLocalToggle("notifications.sounds", enabled); _sounds.value = enabled }
    }

    fun setHapticsMuted(muted: Boolean) {
        viewModelScope.launch { repo.setLocalToggle("notifications.haptics_muted", muted); _hapticsMuted.value = muted }
    }
}
class SessionsSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    private val _sessions = MutableStateFlow<List<P2Settings.SessionRow>>(emptyList())
    val sessions: StateFlow<List<P2Settings.SessionRow>> = _sessions.asStateFlow()
    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading.asStateFlow()
    private val _error = MutableStateFlow<SelenaError?>(null)
    val error: StateFlow<SelenaError?> = _error.asStateFlow()
    private val _defaultFolder = MutableStateFlow<String?>(null)
    val defaultFolder: StateFlow<String?> = _defaultFolder.asStateFlow()

    init {
        viewModelScope.launch { _defaultFolder.value = repo.localText("sessions.default_folder") }
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            _loading.value = true
            _error.value = null
            when (val res = repo.listSessions()) {
                is P2Result.Ok -> _sessions.value = res.value
                is P2Result.Gated -> _error.value = SelenaError.Gateway(res.reasonAr)
                is P2Result.Failed -> _error.value = res.error
                is P2Result.LocalOnly -> { /* keep empty; honest state */ }
            }
            _loading.value = false
        }
    }

    /** S-61 default folder: a host path on desktop — on Android it is a local value only. */
    fun setDefaultFolder(value: String) {
        viewModelScope.launch { repo.setLocalText("sessions.default_folder", value); _defaultFolder.value = value }
    }
}
class VaultSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    private val _items = MutableStateFlow<List<P2Settings.VaultItem>>(emptyList())
    val items: StateFlow<List<P2Settings.VaultItem>> = _items.asStateFlow()
    private val _sources = MutableStateFlow<List<P2Settings.VaultSource>>(emptyList())
    val sources: StateFlow<List<P2Settings.VaultSource>> = _sources.asStateFlow()
    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading.asStateFlow()
    private val _error = MutableStateFlow<SelenaError?>(null)
    val error: StateFlow<SelenaError?> = _error.asStateFlow()

    init { refresh() }

    fun refresh() {
        viewModelScope.launch {
            _loading.value = true
            _error.value = null
            when (val res = repo.listVaultItems()) {
                is P2Result.Ok -> _items.value = res.value
                is P2Result.Gated -> _error.value = SelenaError.Gateway(res.reasonAr)
                is P2Result.Failed -> _error.value = res.error
                is P2Result.LocalOnly -> { /* keep empty */ }
            }
            when (val res = repo.listVaultSources()) {
                is P2Result.Ok -> _sources.value = res.value
                is P2Result.Gated -> if (_error.value == null) _error.value = SelenaError.Gateway(res.reasonAr)
                is P2Result.Failed -> if (_error.value == null) _error.value = res.error
                is P2Result.LocalOnly -> { /* keep empty */ }
            }
            _loading.value = false
        }
    }

    fun setSourceEnabled(name: String, enabled: Boolean) {
        viewModelScope.launch {
            repo.setVaultSource(name, enabled)
            refresh()
        }
    }
}
class KeysSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    // S-14/S-72/S-73: env vars live behind REST GET /api/env (webapp/api/config.ts:205,
    // desktop hermesDesktop.api) — NO gateway WS method exists. The WS slice
    // therefore shows no key rows and never reveals a value; edits are local
    // notes only until a real env endpoint exists for native clients.
    val gatedNoteAr: String =
        "مفاتيح الأدوات والإعدادات تُقرأ من مخزن متغيرات البيئة عبر GET /api/env — ولا توجد طريقة WS مقابلة على البوابة، فلا تُعرض هنا أي قيمة ولا يُكشف أي سر."
    private val _localNote = MutableStateFlow<String?>(null)
    val localNote: StateFlow<String?> = _localNote.asStateFlow()

    init {
        viewModelScope.launch { _localNote.value = repo.localText("keys.local_note") }
    }

    fun saveLocalNote(note: String) {
        viewModelScope.launch { repo.setLocalText("keys.local_note", note); _localNote.value = note }
    }
}
class PluginsSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    private val _plugins = MutableStateFlow<List<P2Settings.PluginRow>>(emptyList())
    val plugins: StateFlow<List<P2Settings.PluginRow>> = _plugins.asStateFlow()
    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading.asStateFlow()
    private val _error = MutableStateFlow<SelenaError?>(null)
    val error: StateFlow<SelenaError?> = _error.asStateFlow()
    private val _selected = MutableStateFlow<P2Settings.PluginRow?>(null)
    val selectedPlugin: StateFlow<P2Settings.PluginRow?> = _selected.asStateFlow()

    init { refresh() }

    fun refresh() {
        viewModelScope.launch {
            _loading.value = true
            _error.value = null
            when (val res = repo.listPlugins()) {
                is P2Result.Ok -> _plugins.value = res.value
                is P2Result.Gated -> _error.value = SelenaError.Gateway(res.reasonAr)
                is P2Result.Failed -> _error.value = res.error
                is P2Result.LocalOnly -> { /* keep empty */ }
            }
            _loading.value = false
        }
    }

    /** S-74: per-plugin settings page — list data only; the `settings` action
     * of `plugins.manage` is admin-only, so the page renders read-only rows
     * + the honest gated state, never a fake edit form. */
    fun selectPlugin(plugin: P2Settings.PluginRow) { _selected.value = plugin }
    fun clearSelection() { _selected.value = null }
}
class AboutSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    // S-10: webapp About reads the client `$desktopVersion` store — local-only.
    val aboutNoteAr: String = "نسخة التطبيق المحلية فقط — لا توجد طريقة WS لقراءة نسخة الخادم من هذه الصفحة."
    private val _localVersion = MutableStateFlow<String?>(null)
    val localVersion: StateFlow<String?> = _localVersion.asStateFlow()

    init {
        viewModelScope.launch { _localVersion.value = repo.localText("about.local_version") }
    }
}
class GatewaySettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    // S-12: webapp gateway settings read the config record (GET /api/config,
    // admin-gated: remoteUrl/remoteAuthMode). The Android slice shows the live
    // WS connection state (local) + the honest gated state for the rest.
    private val _connected = MutableStateFlow<Boolean?>(null)
    val connected: StateFlow<Boolean?> = _connected.asStateFlow()

    fun setConnected(connected: Boolean) { _connected.value = connected }
}
class WebAccessSettingsViewModel(private val repo: P2SettingsRepository) : ViewModel() {
    // S-20: webapp.* keys live in the config record (GET /api/config,
    // admin-gated) + restart actions the gateway restarts behind the pane.
    // No WS method for a normal user — honest gated state only.
    val gatedNoteAr: String =
        "الوصول عبر الويب يُضبط من مفاتيح webapp.* في سجل الإعدادات (GET /api/config، للمشرف فقط) — لا توجد طريقة WS له لحساب عادي."
}
