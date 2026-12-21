package com.selena.app.ui

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import com.selena.app.data.HermesRepository
import com.selena.app.data.LocalRepository
import com.selena.app.data.P2DirectoryRepository
import com.selena.app.data.P2SettingsRepository
import com.selena.app.data.destinationByRef
import com.selena.app.ui.screens.AlarmsScreen
import com.selena.app.ui.screens.AlarmsViewModel
import com.selena.app.ui.screens.ArtifactsScreen
import com.selena.app.ui.screens.AssistantScreen
import com.selena.app.ui.screens.BotsViewModel
import com.selena.app.ui.screens.CallsScreen
import com.selena.app.ui.screens.ChatScreen
import com.selena.app.ui.screens.ChatViewModel
import com.selena.app.ui.screens.DestinationScreen
import com.selena.app.ui.screens.DestinationViewModel
import com.selena.app.ui.screens.KanbanScreen
import com.selena.app.ui.screens.LocalDestinationScreen
import com.selena.app.ui.screens.LocalSettingsViewModel
import com.selena.app.ui.screens.LoginViewModel
import com.selena.app.ui.screens.NotificationsScreen
import com.selena.app.ui.screens.P1BillingPlansScreen
import com.selena.app.ui.screens.P1BotChatScreen
import com.selena.app.ui.screens.P1BotChatViewModel
import com.selena.app.ui.screens.P1CommandCenterScreen
import com.selena.app.ui.screens.P1CommandCenterViewModel
import com.selena.app.ui.screens.P1CronDetailScreen
import com.selena.app.ui.screens.P1CronLeaderboardViewModel
import com.selena.app.ui.screens.P1CronScreen
import com.selena.app.ui.screens.P1FileSidebarScreen
import com.selena.app.ui.screens.P1FilesScreen
import com.selena.app.ui.screens.P1LeaderboardScreen
import com.selena.app.ui.screens.P1LogsScreen
import com.selena.app.ui.screens.P1MaintenanceScreen
import com.selena.app.ui.screens.P1MediaFilesViewModel
import com.selena.app.ui.screens.P1MediaScreen
import com.selena.app.ui.screens.P1MessagingPlatformScreen
import com.selena.app.ui.screens.P1MessagingScreen
import com.selena.app.ui.screens.P1MessagingWebhooksViewModel
import com.selena.app.ui.screens.P1ModelPickerScreen
import com.selena.app.ui.screens.P1ModelPickerViewModel
import com.selena.app.ui.screens.P1ModelSectionsScreen
import com.selena.app.ui.screens.P1ProfilesScreen
import com.selena.app.ui.screens.P1ProfilesStarmapProjectsViewModel
import com.selena.app.ui.screens.P1ProjectsScreen
import com.selena.app.ui.screens.P1ProvidersScreen
import com.selena.app.ui.screens.P1StarmapScreen
import com.selena.app.ui.screens.P1UsageBillingScreen
import com.selena.app.ui.screens.P1UsageBillingViewModel
import com.selena.app.ui.screens.P1WebhookDetailScreen
import com.selena.app.ui.screens.P1WebhooksScreen
import com.selena.app.ui.screens.P2AgentsScreen
import com.selena.app.ui.screens.P2AgentsViewModel
import com.selena.app.ui.screens.P2ArtifactsAttachScreen
import com.selena.app.ui.screens.P2ArtifactsViewModel
import com.selena.app.ui.screens.P2BotsScreen
import com.selena.app.ui.screens.P2BotsViewModel
import com.selena.app.ui.screens.P2CapabilitiesScreen
import com.selena.app.ui.screens.P2CapabilitiesViewModel
import com.selena.app.ui.screens.P2GroupsScreen
import com.selena.app.ui.screens.P2GroupsViewModel
import com.selena.app.ui.screens.P2LiveModeScreen
import com.selena.app.ui.screens.P2LiveModeViewModel
import com.selena.app.ui.screens.P2MessagingPairingScreen
import com.selena.app.ui.screens.P2MessagingPairingViewModel
import com.selena.app.ui.screens.P2ScreenDisplayScreen
import com.selena.app.ui.screens.P2ScreenViewModel
import com.selena.app.ui.screens.P2SessionImportScreen
import com.selena.app.ui.screens.P2SessionImportViewModel
import com.selena.app.ui.screens.P2SessionsScreen
import com.selena.app.ui.screens.P2SessionsViewModel
import com.selena.app.ui.screens.P2SettingsDestinationScreen
import com.selena.app.ui.screens.P2SettingsVmFactory
import com.selena.app.ui.screens.SettingsScreen
import com.selena.app.ui.screens.SettingsViewModel
import com.selena.app.ui.screens.UsageViewModel
import com.selena.app.ui.screens.WidgetsScreen
import java.io.File
import java.io.FileOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Navigation graph — 22 screens + 142 sub-destinations (DESIGN-v3 §7).
 * Anti-merge rule: each screen is a real Compose destination with its own
 * route, ViewModel, and data source. No WebView shell.
 *
 * Routes: every (a) screen has a top-level route; every (b) row resolves to
 * "dest/{ref}" (a real sub-destination with its own ViewModel) or to its
 * parent screen's tab/section when the parent renders it inline.
 * Deep links: selena://… + https://selena.example.com/… (App Link).
 *
 * FULL-ROUTE WIRING 2026-11-14: every inventory ref now resolves to a real
 * wired screen through [WiredDestination] — P1 (REST), P2-settings (WS
 * config), P2-directory (WS), P3/P4 (local / honest gated). Detail rows that
 * need an item id (CR-01 job, M-01 platform, W-01 webhook) additionally
 * resolve through "dest/{ref}/{id}"; without an id they show the parent list.
 */
object Routes {
    const val CHAT = "chat"
    const val LIVE = "live"
    const val SCREEN = "screen"
    const val FILES = "files"
    const val COMMAND_CENTER = "command-center"
    const val BOTS = "bots"
    const val SETTINGS = "settings"
    const val CAPABILITIES = "capabilities"
    const val MESSAGING = "messaging"
    const val WEBHOOKS = "webhooks"
    const val ARTIFACTS = "artifacts"
    const val MEDIA = "media"
    const val CRON = "cron"
    const val PROFILES = "profiles"
    const val AGENTS = "agents"
    const val STARMAP = "starmap"
    const val PROJECTS = "projects"
    const val LEADERBOARD = "leaderboard"
    const val USAGE = "usage"
    const val GROUPS = "groups"
    const val KANBAN = "kanban"
    const val CALLS = "calls"
    const val SESSION_IMPORT = "session-import"
    const val LOGIN = "login"
    const val ASSISTANT = "assistant"
    const val ALARMS = "alarms"
    const val WIDGETS = "widgets"
    const val NOTIFICATIONS = "notifications"
    const val DEST = "dest/{ref}"
    const val DEST_ID = "dest/{ref}/{id}"

    fun dest(ref: String) = "dest/$ref"
    fun destId(ref: String, id: String) = "dest/$ref/$id"

    /** Resolve any inventory ref to its nav route. */
    fun routeForRef(ref: String): String = when (ref) {
        "R-01", "C-01" -> CHAT
        // FULL-ROUTE WIRING 2026-11-14: the three live-driving chat menus are
        // menus INSIDE the chat screen, not pages — they open the chat itself.
        "LIVE §2.3", "LIVE §2.4", "LIVE §2.6" -> CHAT
        "C-02" -> SCREEN
        "C-03" -> LIVE
        "R-02" -> SESSION_IMPORT
        "R-03" -> SETTINGS
        "R-04" -> COMMAND_CENTER
        "R-05" -> CAPABILITIES
        "R-06" -> MESSAGING
        "R-07" -> WEBHOOKS
        "R-08" -> ARTIFACTS
        "R-09" -> MEDIA
        "R-10" -> FILES
        "R-11" -> CRON
        "R-12" -> PROFILES
        "R-13" -> AGENTS
        "R-14" -> STARMAP
        "R-17" -> PROJECTS
        "R-18" -> LEADERBOARD
        "R-19" -> USAGE
        "R-20" -> CALLS
        "R-21" -> GROUPS
        "R-22" -> KANBAN
        "§10" -> BOTS
        // FIX ROUND 2026-11-14 (F1): the five native screens, by unique ref and by slug.
        "N-LOGIN", "login" -> LOGIN
        "N-ASSISTANT", "assistant" -> ASSISTANT
        "N-ALARMS", "alarms" -> ALARMS
        "N-WIDGETS", "widgets" -> WIDGETS
        "N-NOTIFICATIONS", "notifications" -> NOTIFICATIONS
        else -> dest(ref)
    }
}

@Suppress("UNCHECKED_CAST")
class RepoFactory(private val repo: HermesRepository, private val appContext: Context) : ViewModelProvider.Factory {

    // Slice repositories — built lazily from the shared HermesRepository so the
    // WS socket, the admin flag and the Room database stay single-sourced.
    private val p2Directory: P2DirectoryRepository by lazy {
        P2DirectoryRepository(gateway = repo::gateway, isSuperAdminFlow = repo.isSuperAdminFlow)
    }
    private val p2Settings: P2SettingsRepository by lazy {
        P2SettingsRepository(appContext, repo::gateway)
    }
    private val local: LocalRepository by lazy { LocalRepository(appContext, repo.db) }

    fun p2SettingsRepo(): P2SettingsRepository = p2Settings
    fun localRepo(): LocalRepository = local

    /** Active gateway runtime session id, or "" when no turn has bound one yet. */
    fun sessionId(): String = repo.activeRuntimeSessionId() ?: ""

    override fun <T : ViewModel> create(modelClass: Class<T>): T = when (modelClass) {
        ChatViewModel::class.java -> ChatViewModel(repo)
        UsageViewModel::class.java -> UsageViewModel(repo)
        BotsViewModel::class.java -> BotsViewModel(repo)
        AlarmsViewModel::class.java -> AlarmsViewModel(repo)
        LoginViewModel::class.java -> LoginViewModel(repo)
        DestinationViewModel::class.java -> DestinationViewModel(repo)
        SettingsViewModel::class.java -> SettingsViewModel(repo)
        // P1 (REST) — one ViewModel per screen group, built on HermesRepository.
        P1UsageBillingViewModel::class.java -> P1UsageBillingViewModel(repo)
        P1MediaFilesViewModel::class.java -> P1MediaFilesViewModel(repo)
        P1CommandCenterViewModel::class.java -> P1CommandCenterViewModel(repo)
        P1CronLeaderboardViewModel::class.java -> P1CronLeaderboardViewModel(repo)
        P1MessagingWebhooksViewModel::class.java -> P1MessagingWebhooksViewModel(repo)
        P1ProfilesStarmapProjectsViewModel::class.java -> P1ProfilesStarmapProjectsViewModel(repo)
        P1ModelPickerViewModel::class.java -> P1ModelPickerViewModel(repo)
        P1BotChatViewModel::class.java -> P1BotChatViewModel(repo)
        // P2-directory (WS) — built on the shared P2DirectoryRepository.
        P2CapabilitiesViewModel::class.java -> P2CapabilitiesViewModel(p2Directory)
        P2AgentsViewModel::class.java -> P2AgentsViewModel(p2Directory)
        P2SessionsViewModel::class.java -> P2SessionsViewModel(p2Directory)
        P2SessionImportViewModel::class.java -> P2SessionImportViewModel(p2Directory)
        P2GroupsViewModel::class.java -> P2GroupsViewModel(p2Directory)
        P2BotsViewModel::class.java -> P2BotsViewModel(p2Directory)
        P2ArtifactsViewModel::class.java -> P2ArtifactsViewModel(p2Directory)
        P2ScreenViewModel::class.java -> P2ScreenViewModel(p2Directory)
        P2LiveModeViewModel::class.java -> P2LiveModeViewModel(p2Directory)
        P2MessagingPairingViewModel::class.java -> P2MessagingPairingViewModel(p2Directory)
        // Local (P3/P4).
        LocalSettingsViewModel::class.java -> LocalSettingsViewModel(local)
        // P2-settings (WS config) — delegated to its own factory.
        else -> try {
            P2SettingsVmFactory(p2Settings).create(modelClass)
        } catch (e: IllegalArgumentException) {
            throw IllegalArgumentException("Unknown ViewModel ${modelClass.name}")
        }
    } as T
}

/**
 * Real download: authenticated Retrofit call (the session cookie jar is
 * attached to the client) → bytes written to Downloads/Selena. Never a
 * no-op: failure is reported to the user with a toast, never swallowed.
 */
private suspend fun downloadToPublicDownloads(repo: HermesRepository, context: Context, path: String) {
    val name = path.substringAfterLast('/').takeIf { it.isNotBlank() } ?: "selena-file"
    val ok = runCatching {
        val response = repo.api().fileDownload(path)
        val body = response.takeIf { it.isSuccessful }?.body()
            ?: return@runCatching false
        withContext(Dispatchers.IO) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Selena")
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: return@withContext false
                context.contentResolver.openOutputStream(uri)?.use { out -> body.byteStream().copyTo(out) }
                    ?: return@withContext false
                true
            } else {
                @Suppress("DEPRECATION")
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Selena")
                dir.mkdirs()
                FileOutputStream(File(dir, name)).use { out -> body.byteStream().copyTo(out) }
                true
            }
        }
    }.getOrDefault(false)
    Toast.makeText(
        context,
        if (ok) "نُزّل: $name" else "تعذّر التنزيل — تحقق من الاتصال ثم أعد المحاولة.",
        Toast.LENGTH_LONG
    ).show()
}

/** Refs owned by the P2-settings dispatcher (WS config, 47 rows). */
private val P2_SETTINGS_REFS = setOf(
    "S-01", "S-02", "S-03", "S-04", "S-05", "S-06", "S-07", "S-08", "S-09",
    "S-10", "S-12", "S-14", "S-15", "S-16", "S-18", "S-19", "S-20",
    "S-32", "S-33", "S-34", "S-35", "S-36", "S-37", "S-38", "S-39",
    "S-40", "S-41", "S-42", "S-43", "S-44", "S-45", "S-46",
    "S-47", "S-48", "S-49", "S-50", "S-51",
    "S-58", "S-59", "S-60", "S-61", "S-62", "S-63",
    "S-72", "S-73", "S-74"
)

/** Refs owned by the local dispatcher (P3 local + P4 blocked, 26 rows). */
private val LOCAL_REFS = setOf(
    "S-13", "S-21", "S-22", "S-23", "S-24", "S-25", "S-26",
    "S-55", "S-56", "S-57", "S-64", "S-65",
    "C-06", "C-07", "A-01", "A-02", "A-03",
    "R-20", "R-22", "K-01", "K-02",
    "S-52", "S-53", "S-54", "S-71", "C-09"
)

/**
 * Every inventory ref resolves here (via dest/{ref}, or dest/{ref}/{id} for
 * detail rows). `id` is null on the plain dest route: detail refs then show
 * their parent list, from which the detail opens with its real id.
 */
@Composable
private fun WiredDestination(
    ref: String,
    id: String?,
    factory: RepoFactory,
    repo: HermesRepository,
    navController: NavHostController,
    openRef: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val onDownload: (String) -> Unit = { path ->
        scope.launch { downloadToPublicDownloads(repo, context, path) }
    }

    // Detail rows with a real item id — only on the dest/{ref}/{id} route.
    if (id != null) {
        when (ref) {
            "CR-01" -> {
                val vm: P1CronLeaderboardViewModel = viewModel(factory = factory)
                P1CronDetailScreen(vm, id)
                return
            }
            "M-01" -> {
                val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
                P1MessagingPlatformScreen(vm, id)
                return
            }
            "W-01" -> {
                val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
                P1WebhookDetailScreen(vm, id)
                return
            }
        }
    }

    when (ref) {
        // ── P1 (REST) ──────────────────────────────────────────────────
        "R-04", "CC-02" -> {
            val vm: P1CommandCenterViewModel = viewModel(factory = factory)
            P1CommandCenterScreen(vm, onOpenRef = openRef)
        }
        "CC-03", "R-19", "S-11", "S-66" -> {
            val vm: P1UsageBillingViewModel = viewModel(factory = factory)
            P1UsageBillingScreen(vm)
        }
        "S-67" -> {
            val vm: P1UsageBillingViewModel = viewModel(factory = factory)
            P1BillingPlansScreen(vm)
        }
        "CC-04" -> {
            val vm: P1CommandCenterViewModel = viewModel(factory = factory)
            P1MaintenanceScreen(vm)
        }
        "CC-06" -> {
            val vm: P1CommandCenterViewModel = viewModel(factory = factory)
            P1LogsScreen(vm, "errors")
        }
        "CC-07" -> {
            val vm: P1CommandCenterViewModel = viewModel(factory = factory)
            P1LogsScreen(vm, "gateway")
        }
        "CC-08" -> {
            val vm: P1CommandCenterViewModel = viewModel(factory = factory)
            P1LogsScreen(vm, "desktop")
        }
        "R-06", "M-01" -> {
            val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
            P1MessagingScreen(vm, onOpenPlatform = { pid -> navController.navigate(Routes.destId("M-01", pid)) })
        }
        "R-07", "W-01", "W-02" -> {
            val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
            P1WebhooksScreen(vm, onOpenWebhook = { name -> navController.navigate(Routes.destId("W-01", name)) })
        }
        "R-09", "MD-01" -> {
            val vm: P1MediaFilesViewModel = viewModel(factory = factory)
            P1MediaScreen(vm, onDownload)
        }
        "R-10" -> {
            val vm: P1MediaFilesViewModel = viewModel(factory = factory)
            P1FilesScreen(vm, onDownload)
        }
        "C-08" -> {
            val vm: P1MediaFilesViewModel = viewModel(factory = factory)
            P1FileSidebarScreen(vm, factory.sessionId(), onDownload)
        }
        "R-11", "CR-01", "R-15" -> {
            val vm: P1CronLeaderboardViewModel = viewModel(factory = factory)
            P1CronScreen(vm, onOpenJob = { jid -> navController.navigate(Routes.destId("CR-01", jid)) })
        }
        "R-12", "P-01", "P-02", "P-03" -> {
            val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
            P1ProfilesScreen(vm)
        }
        "R-14", "SM-01", "SM-02", "SM-03" -> {
            val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
            P1StarmapScreen(vm)
        }
        "R-17" -> {
            val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
            P1ProjectsScreen(vm)
        }
        "R-18" -> {
            val vm: P1CronLeaderboardViewModel = viewModel(factory = factory)
            P1LeaderboardScreen(vm)
        }
        "S-17", "S-68", "S-69", "S-70" -> {
            val vm: P1ModelPickerViewModel = viewModel(factory = factory)
            P1ProvidersScreen(vm)
        }
        "S-27", "S-28", "S-29", "S-30", "S-31" -> {
            val vm: P1ModelPickerViewModel = viewModel(factory = factory)
            P1ModelSectionsScreen(vm)
        }
        "C-04" -> {
            val vm: P1ModelPickerViewModel = viewModel(factory = factory)
            P1ModelPickerScreen(vm, onPicked = { navController.popBackStack() })
        }
        "B-02" -> {
            val vm: P1BotChatViewModel = viewModel(factory = factory)
            P1BotChatScreen(vm, destinationByRef(ref)?.ar ?: "بوت")
        }
        // ── P2-directory (WS) ──────────────────────────────────────────
        "R-02", "SI-01" -> {
            val vm: P2SessionImportViewModel = viewModel(factory = factory)
            P2SessionImportScreen(vm)
        }
        "R-05", "CAP-01", "CAP-02", "CAP-03", "CAP-04", "CAP-05", "CAP-06", "CAP-07" -> {
            val vm: P2CapabilitiesViewModel = viewModel(factory = factory)
            P2CapabilitiesScreen(vm, onOpenRef = openRef)
        }
        "R-13", "R-16", "CC-05" -> {
            val vm: P2AgentsViewModel = viewModel(factory = factory)
            P2AgentsScreen(vm, factory.sessionId(), onOpenRef = openRef)
        }
        "C-01", "C-05", "CC-01" -> {
            val vm: P2SessionsViewModel = viewModel(factory = factory)
            P2SessionsScreen(vm, onOpenChat = { navController.navigate(Routes.CHAT) })
        }
        "R-21", "G-01", "G-02", "G-03", "G-04", "G-05" -> {
            val vm: P2GroupsViewModel = viewModel(factory = factory)
            P2GroupsScreen(vm)
        }
        "§10", "B-01", "B-03", "B-04", "B-05", "B-06", "B-07", "B-08", "B-09",
        "B-10", "B-11", "B-12", "B-13", "B-14", "B-15", "B-18", "B-19", "B-20",
        "B-21", "B-22", "B-23" -> {
            val vm: P2BotsViewModel = viewModel(factory = factory)
            P2BotsScreen(vm, onOpenRef = openRef)
        }
        "C-02", "B-16", "B-17" -> {
            val vm: P2ScreenViewModel = viewModel(factory = factory)
            P2ScreenDisplayScreen(vm)
        }
        "C-03" -> {
            val vm: P2LiveModeViewModel = viewModel(factory = factory)
            P2LiveModeScreen(vm)
        }
        "M-02" -> {
            val vm: P2MessagingPairingViewModel = viewModel(factory = factory)
            P2MessagingPairingScreen(vm)
        }
        "R-08" -> {
            // Real system file picker: bytes only, base64 to file/image/pdf.attach.
            // A host path is never sent (the server denies it).
            val vm: P2ArtifactsViewModel = viewModel(factory = factory)
            var pendingKind by remember { mutableStateOf("file") }
            val pickLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
                if (uri != null) {
                    scope.launch {
                        val picked = withContext(Dispatchers.IO) {
                            runCatching {
                                val name = context.contentResolver.query(uri, null, null, null, null)?.use { c ->
                                    if (c.moveToFirst()) c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) else null
                                } ?: "file"
                                val data = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
                                name to Base64.encodeToString(data, Base64.NO_WRAP)
                            }.getOrNull()
                        }
                        picked?.let { (name, b64) -> vm.attach(pendingKind, factory.sessionId(), name, b64) }
                    }
                }
            }
            P2ArtifactsAttachScreen(vm, factory.sessionId()) { kind ->
                pendingKind = kind
                pickLauncher.launch(
                    when (kind) {
                        "image" -> "image/*"
                        "pdf" -> "application/pdf"
                        else -> "*/*"
                    }
                )
            }
        }
        // ── Settings index ─────────────────────────────────────────────
        "R-03" -> {
            val vm: SettingsViewModel = viewModel(factory = factory)
            SettingsScreen(vm, onOpenRef = openRef)
        }
        // ── P2-settings / P3-P4 dispatchers ────────────────────────────
        in P2_SETTINGS_REFS -> {
            P2SettingsDestinationScreen(ref, factory.p2SettingsRepo(), factory.sessionId().ifBlank { null }, openRef)
        }
        in LOCAL_REFS -> {
            LocalDestinationScreen(ref, factory.localRepo(), openRef)
        }
        // ── Fallback: the pre-wiring generic destination screen ────────
        else -> {
            val vm: DestinationViewModel = viewModel(factory = factory)
            val dest = destinationByRef(ref)
            if (dest != null) vm.open(dest)
            DestinationScreen(vm, ref, onOpenRef = openRef)
        }
    }
}

fun NavGraphBuilder.selenaGraph(navController: NavHostController, repo: HermesRepository, factory: RepoFactory) {
    val openRef: (String) -> Unit = { ref -> navController.navigate(Routes.routeForRef(ref)) }

    composable(Routes.CHAT) {
        val vm: ChatViewModel = viewModel(factory = factory)
        ChatScreen(vm, onOpenLive = { navController.navigate(Routes.LIVE) }, onOpenPalette = { navController.navigate(Routes.DEST.replace("{ref}", "C-07")) })
    }
    composable(Routes.LIVE) {
        val vm: P2LiveModeViewModel = viewModel(factory = factory)
        P2LiveModeScreen(vm)
    }
    composable(Routes.SCREEN) {
        val vm: P2ScreenViewModel = viewModel(factory = factory)
        P2ScreenDisplayScreen(vm)
    }
    composable(Routes.FILES) {
        val vm: P1MediaFilesViewModel = viewModel(factory = factory)
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        P1FilesScreen(vm) { path -> scope.launch { downloadToPublicDownloads(repo, context, path) } }
    }
    composable(Routes.COMMAND_CENTER) {
        val vm: P1CommandCenterViewModel = viewModel(factory = factory)
        P1CommandCenterScreen(vm, onOpenRef = openRef)
    }
    composable(Routes.BOTS) {
        val vm: P2BotsViewModel = viewModel(factory = factory)
        P2BotsScreen(vm, onOpenRef = openRef)
    }
    composable(Routes.SETTINGS) {
        val vm: SettingsViewModel = viewModel(factory = factory)
        // FIX ROUND 2026-11-14 (F1): explicit navigate() calls for all five native
        // screens (palette reaches them via Routes.routeForRef on their unique N-* refs).
        SettingsScreen(vm, onOpenRef = { ref ->
            when (ref) {
                "N-LOGIN" -> navController.navigate(Routes.LOGIN)
                "N-ASSISTANT" -> navController.navigate(Routes.ASSISTANT)
                "N-ALARMS" -> navController.navigate(Routes.ALARMS)
                "N-WIDGETS" -> navController.navigate(Routes.WIDGETS)
                "N-NOTIFICATIONS" -> navController.navigate(Routes.NOTIFICATIONS)
                else -> openRef(ref)
            }
        })
    }
    composable(Routes.CAPABILITIES) {
        val vm: P2CapabilitiesViewModel = viewModel(factory = factory)
        P2CapabilitiesScreen(vm, onOpenRef = openRef)
    }
    composable(Routes.MESSAGING) {
        val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
        P1MessagingScreen(vm, onOpenPlatform = { pid -> navController.navigate(Routes.destId("M-01", pid)) })
    }
    composable(Routes.WEBHOOKS) {
        val vm: P1MessagingWebhooksViewModel = viewModel(factory = factory)
        P1WebhooksScreen(vm, onOpenWebhook = { name -> navController.navigate(Routes.destId("W-01", name)) })
    }
    composable(Routes.ARTIFACTS) { ArtifactsScreen(onOpenRef = openRef) }
    composable(Routes.MEDIA) {
        val vm: P1MediaFilesViewModel = viewModel(factory = factory)
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        P1MediaScreen(vm) { path -> scope.launch { downloadToPublicDownloads(repo, context, path) } }
    }
    composable(Routes.CRON) {
        val vm: P1CronLeaderboardViewModel = viewModel(factory = factory)
        P1CronScreen(vm, onOpenJob = { jid -> navController.navigate(Routes.destId("CR-01", jid)) })
    }
    composable(Routes.PROFILES) {
        val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
        P1ProfilesScreen(vm)
    }
    composable(Routes.AGENTS) {
        val vm: P2AgentsViewModel = viewModel(factory = factory)
        P2AgentsScreen(vm, factory.sessionId(), onOpenRef = openRef)
    }
    composable(Routes.STARMAP) {
        val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
        P1StarmapScreen(vm)
    }
    composable(Routes.PROJECTS) {
        val vm: P1ProfilesStarmapProjectsViewModel = viewModel(factory = factory)
        P1ProjectsScreen(vm)
    }
    composable(Routes.LEADERBOARD) {
        val vm: P1CronLeaderboardViewModel = viewModel(factory = factory)
        P1LeaderboardScreen(vm)
    }
    composable(Routes.USAGE) {
        val vm: P1UsageBillingViewModel = viewModel(factory = factory)
        P1UsageBillingScreen(vm)
    }
    composable(Routes.GROUPS) {
        val vm: P2GroupsViewModel = viewModel(factory = factory)
        P2GroupsScreen(vm)
    }
    composable(Routes.KANBAN) { KanbanScreen() }
    composable(Routes.CALLS) { CallsScreen(onNotify = {}) }
    composable(Routes.SESSION_IMPORT) {
        val vm: P2SessionImportViewModel = viewModel(factory = factory)
        P2SessionImportScreen(vm)
    }
    composable(Routes.LOGIN) {
        LoginScreen(factory = factory, onDone = { navController.navigate(Routes.CHAT) })
    }
    composable(Routes.ASSISTANT) { AssistantScreen() }
    composable(Routes.ALARMS) {
        val vm: AlarmsViewModel = viewModel(factory = factory)
        AlarmsScreen(vm)
    }
    composable(Routes.WIDGETS) { WidgetsScreen() }
    composable(Routes.NOTIFICATIONS) { NotificationsScreen() }
    composable(
        Routes.DEST,
        arguments = listOf(navArgument("ref") { type = NavType.StringType })
    ) { backStackEntry ->
        val ref = backStackEntry.arguments?.getString("ref") ?: ""
        WiredDestination(ref, null, factory, repo, navController, openRef)
    }
    composable(
        Routes.DEST_ID,
        arguments = listOf(
            navArgument("ref") { type = NavType.StringType },
            navArgument("id") { type = NavType.StringType }
        )
    ) { backStackEntry ->
        val ref = backStackEntry.arguments?.getString("ref") ?: ""
        val id = backStackEntry.arguments?.getString("id")
        WiredDestination(ref, id, factory, repo, navController, openRef)
    }
}
