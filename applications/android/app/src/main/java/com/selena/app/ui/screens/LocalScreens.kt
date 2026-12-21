package com.selena.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.selena.app.data.LocalLogic
import com.selena.app.data.LocalRepository
import com.selena.app.data.local.FileMetaEntity
import com.selena.app.data.local.SessionEntity
import com.selena.app.theme.Gold
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.ui.components.EmptyState
import com.selena.app.ui.components.GatedCard
import com.selena.app.ui.components.MascotVideo
import com.selena.app.ui.components.NavRow
import com.selena.app.ui.components.RobotMood
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * P3-local + P4-blocked screens (Phase B full-route wiring, 2026-11-14).
 *
 * Owns ONLY these 26 refs: S-13, S-21..S-26, S-55..S-57, S-64, S-65, C-06,
 * C-07, A-01..A-03, R-20, R-22, K-01, K-02, S-52..S-54, S-71, C-09.
 * Never touches ChatScreen / TurnProtocol / NavGraph / Screens.kt / ViewModels.kt.
 *
 * INTEGRATION (coordinator — this file is new, the targets are shared):
 * 1. Route each ref here from the generic "dest/{ref}" branch: in NavGraph's
 *    DEST composable, when ref is one of the 26 below, render
 *    LocalDestinationScreen(ref, LocalRepository(context, repo.db), onOpenRef)
 *    instead of DestinationScreen. (DestinationScreen already renders honest
 *    gated/empty states for these refs; this file gives them real local UI.)
 * 2. Kanban palette leak — PaletteSheet.kt (shared) still indexes
 *    ALL_DESTINATIONS, so searching "كانبان" finds R-22/K-01/K-02. One line:
 *    replace its `results` computation with LocalLogic.paletteSearch(query)
 *    (blank query -> every visible destination, hidden refs excluded) and drop
 *    "كانبان" from the placeholder example. Until then the hide is NOT complete.
 * 3. Settings row gap — SettingsViewModel.sections has no "S-13" row (the
 *    shortcuts VIEW), so S-13 is reachable only via palette / dest/S-13.
 *    Add "S-13" to the "اختصارات لوحة المفاتيح" section list (one line).
 * 4. Applying theme mode / font scale to the running UI needs SelenaTheme
 *    support (shared Theme.kt) — this slice STORES the real user choice in
 *    DataStore and shows it; it does not claim the live UI already follows it.
 * 5. LocalSettingsViewModel needs a factory entry: RepoFactory must be able
 *    to build it from a LocalRepository (or construct it here via LocalFactory).
 * 6. Assets: the local workspace copy's assets/mascot/ is EMPTY; sync the 13
 *    mp4s from the host tree before building (see LocalLogic.PET_MOOD_FILES).
 *    PetScreen reports the runtime verification instead of assuming them.
 *
 * Literal-copy basis (webapp, read-only SSH 2026-11-14): appearance subpages
 * (general/theme/typography/window-layout/chat-display/pet), keybind defaults
 * (lib/keybinds/actions.ts), HUD/screenshot desktop-only APIs, About update +
 * uninstall sections, artifacts `tab` filter, palette grouped search.
 * Arabic UI text throughout. No fake data: every list is real local data or
 * an honest empty/gated state.
 */

/** Factory for the local ViewModel (RepoFactory is shared — use this until it gains a branch). */
@Suppress("UNCHECKED_CAST")
class LocalFactory(private val repo: LocalRepository) : ViewModelProvider.Factory {
    override fun <T : ViewModel> create(modelClass: Class<T>): T =
        LocalSettingsViewModel(repo) as T
}

class LocalSettingsViewModel(private val repo: LocalRepository) : ViewModel() {
    val appearance: StateFlow<LocalLogic.AppearanceSettings> =
        MutableStateFlow(LocalLogic.DEFAULT_APPEARANCE)
    val overrides: StateFlow<Map<String, List<String>>> =
        MutableStateFlow(emptyMap())
    val artifacts: StateFlow<List<FileMetaEntity>> =
        MutableStateFlow(emptyList())
    val sessions: StateFlow<List<SessionEntity>> =
        MutableStateFlow(emptyList())
    val updateState: StateFlow<LocalLogic.LocalUpdateState?> =
        MutableStateFlow(null)
    val petAssets: StateFlow<LocalRepository.PetAssetReport?> =
        MutableStateFlow(null)

    init {
        viewModelScope.launch { repo.appearance.collect { (appearance as MutableStateFlow).value = it } }
        viewModelScope.launch { repo.shortcutOverrides.collect { (overrides as MutableStateFlow).value = it } }
        viewModelScope.launch { repo.updateState.collect { (updateState as MutableStateFlow).value = it } }
        viewModelScope.launch { (sessions as MutableStateFlow).value = repo.paletteSessions() }
        (petAssets as MutableStateFlow).value = repo.verifyPetAssets()
    }

    fun cycleThemeMode() {
        val next = when (appearance.value.themeMode) {
            LocalLogic.ThemeMode.DARK -> LocalLogic.ThemeMode.LIGHT
            LocalLogic.ThemeMode.LIGHT -> LocalLogic.ThemeMode.SYSTEM
            LocalLogic.ThemeMode.SYSTEM -> LocalLogic.ThemeMode.DARK
        }
        viewModelScope.launch { repo.saveThemeMode(next) }
    }

    fun cycleChatFont() {
        val next = when (appearance.value.chatFontScale) {
            LocalLogic.FontScale.SMALL -> LocalLogic.FontScale.MEDIUM
            LocalLogic.FontScale.MEDIUM -> LocalLogic.FontScale.LARGE
            LocalLogic.FontScale.LARGE -> LocalLogic.FontScale.SMALL
        }
        viewModelScope.launch { repo.saveChatFontScale(next) }
    }

    fun cycleTerminalFont() {
        val next = when (appearance.value.terminalFontScale) {
            LocalLogic.FontScale.SMALL -> LocalLogic.FontScale.MEDIUM
            LocalLogic.FontScale.MEDIUM -> LocalLogic.FontScale.LARGE
            LocalLogic.FontScale.LARGE -> LocalLogic.FontScale.SMALL
        }
        viewModelScope.launch { repo.saveTerminalFontScale(next) }
    }

    fun togglePetEnabled() {
        viewModelScope.launch { repo.savePetEnabled(!appearance.value.petEnabled) }
    }

    fun selectPetMood(moodId: String) {
        viewModelScope.launch { repo.savePetMood(moodId) }
    }

    fun resetShortcut(actionId: String) {
        viewModelScope.launch { repo.resetShortcutOverride(actionId) }
    }

    fun clearShortcut(actionId: String) {
        viewModelScope.launch { repo.saveShortcutOverride(actionId, emptyList()) }
    }

    fun loadArtifacts(filter: LocalLogic.ArtifactKind?) {
        viewModelScope.launch { (artifacts as MutableStateFlow).value = repo.artifacts(filter) }
    }

    fun recordUpdateCheck() {
        viewModelScope.launch { repo.recordUpdateCheck() }
    }

    fun saveUpdateChannel(channel: String) {
        viewModelScope.launch { repo.saveUpdateChannel(channel) }
    }
}

/** The 26 refs this slice owns. Anything else is another slice's — never render it here. */
val LOCAL_REFS: Set<String> = setOf(
    "S-13", "S-21", "S-22", "S-23", "S-24", "S-25", "S-26",
    "S-55", "S-56", "S-57", "S-64", "S-65",
    "C-06", "C-07", "A-01", "A-02", "A-03",
    "R-20", "R-22", "K-01", "K-02", "S-52", "S-53", "S-54", "S-71", "C-09"
)

/**
 * Dispatcher for the 26 owned refs. Kanban (R-22/K-01/K-02) and Calls (R-20)
 * deliberately reuse the existing honest screens from Screens.kt (same
 * package) — one honest implementation, no duplication. Unknown refs render
 * an honest "not mine" empty state instead of guessing.
 */
@Composable
fun LocalDestinationScreen(ref: String, repo: LocalRepository, onOpenRef: (String) -> Unit) {
    val vm: LocalSettingsViewModel = viewModel(factory = LocalFactory(repo))
    when (ref) {
        "S-13" -> KeyboardShortcutsScreen(vm)
        "S-21" -> AppearanceGeneralScreen(onOpenRef)
        "S-22" -> AppearanceThemeScreen(vm)
        "S-23" -> AppearanceFontScreen(vm)
        "S-24" -> AppearanceWindowLayoutScreen()
        "S-25" -> AppearanceChatDisplayScreen(vm)
        "S-26", "C-06" -> PetScreen(vm)
        "S-55" -> ShortcutsScreen(vm)
        "S-56" -> HudGestureScreen(onOpenRef)
        "S-57" -> ScreenshotScreen()
        "S-64" -> AboutUpdatesScreen(vm)
        "S-65" -> AboutUninstallScreen(repo)
        "C-07" -> LocalPaletteScreen(vm, onOpenRef)
        "A-01" -> ArtifactFilterScreen(vm, LocalLogic.ArtifactKind.IMAGE, onOpenRef)
        "A-02" -> ArtifactFilterScreen(vm, LocalLogic.ArtifactKind.FILE, onOpenRef)
        "A-03" -> ArtifactFilterScreen(vm, LocalLogic.ArtifactKind.LINK, onOpenRef)
        "R-20" -> CallsScreen(onNotify = {})
        "R-22", "K-01", "K-02" -> KanbanScreen()
        "S-52", "S-53", "S-54" -> GatewayHostOnlyScreen(ref, onOpenRef)
        "S-71", "C-09" -> OwnerGateScreen(ref)
        else -> Column(Modifier.fillMaxSize()) {
            ScreenHeader("وجهة غير معروفة", null)
            EmptyState("هذه الوجهة ليست من الصفحات المحلية (P3/P4) — لا تُعرض هنا.", null)
        }
    }
}

// ── Shortcuts (S-13 view / S-55 editable) ───────────────────────────────────

@Composable
private fun ShortcutRows(
    vm: LocalSettingsViewModel,
    editable: Boolean
) {
    val overrides by vm.overrides.collectAsState()
    val grouped = LocalLogic.DEFAULT_SHORTCUTS.groupBy { it.categoryAr }
    LazyColumn(Modifier.fillMaxSize()) {
        grouped.forEach { (category, bindings) ->
            item {
                Text(
                    category,
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
                )
            }
            items(bindings) { binding ->
                val effective = LocalLogic.effectiveBinding(binding.id, overrides)
                val comboText = if (effective.isEmpty()) "بلا اختصار"
                else effective.joinToString(" · ") { it.replace("mod", "Ctrl") }
                Column(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3)) {
                    Row(Modifier.fillMaxWidth()) {
                        Column(Modifier.weight(1f)) {
                            Text(binding.labelAr, style = MaterialTheme.typography.bodyLarge)
                            Text(
                                comboText,
                                style = MaterialTheme.typography.bodyMedium,
                                color = GoldLight
                            )
                            if (!binding.androidApplies) {
                                Text(
                                    binding.androidNoteAr ?: "سطح المكتب فقط.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                        if (editable && binding.androidApplies) {
                            Column {
                                if (overrides.containsKey(binding.id)) {
                                    Button(
                                        onClick = { vm.resetShortcut(binding.id) },
                                        colors = ButtonDefaults.buttonColors(
                                            containerColor = Gold, contentColor = Color.Black
                                        )
                                    ) { Text("إعادة تعيين") }
                                } else {
                                    Button(
                                        onClick = { vm.clearShortcut(binding.id) },
                                        colors = ButtonDefaults.buttonColors(
                                            containerColor = Gold, contentColor = Color.Black
                                        )
                                    ) { Text("مسح") }
                                }
                            }
                        }
                    }
                }
            }
        }
        item {
            Text(
                "الاختصارات أعلاه من نسخة الويب حرفيًا (mod = Ctrl على أندرويد)؛ ما يعمل منها على الهاتف يحتاج لوحة مفاتيح فعلية. التعديلات تُحفظ على هذا الجهاز فقط.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(Sp4)
            )
        }
    }
}

@Composable
fun KeyboardShortcutsScreen(vm: LocalSettingsViewModel) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("اختصارات لوحة المفاتيح", "كل اختصارات نسخة الويب — وما يعمل منها على الهاتف.")
        ShortcutRows(vm, editable = false)
    }
}

@Composable
fun ShortcutsScreen(vm: LocalSettingsViewModel) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الاختصارات", "امسح اختصارًا أو أعد تعيينه لافتراضي الويب — يُحفظ على هذا الجهاز.")
        ShortcutRows(vm, editable = true)
    }
}

@Composable
fun HudGestureScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("إيماءة الواجهة", "إيماءة HUD — طبقة سطح المكتب.")
        GatedCard(
            titleAr = "سطح المكتب فقط",
            bodyAr = "إيماءة HUD تعمل عبر window.hermesDesktop في نسخة سطح المكتب (Electron) — لا وجود لها على أندرويد، ولا اختصار مخترع لها هنا.",
            actionAr = null
        )
        NavRow(
            titleAr = "الودجت والبلاطة",
            subtitleAr = "البديل على الهاتف: ودجت الشاشة الرئيسية وبلاطة الإعدادات السريعة",
            onClick = { onOpenRef("N-WIDGETS") }
        )
    }
}

@Composable
fun ScreenshotScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("لقطة الشاشة", "التقاط الشاشة — نسخة الويب والهاتف.")
        GatedCard(
            titleAr = "سطح المكتب فقط داخل التطبيق",
            bodyAr = "إعداد لقطة الشاشة في نسخة الويب يتحكم في واجهة التقاط لسطح المكتب (window.hermesDesktop) مع زر تفعيل — لا وجود لتلك الواجهة على أندرويد.",
            actionAr = null
        )
        Text(
            "على الهاتف: لقطة الشاشة من النظام نفسه (زر الطاقة + خفض الصوت). لا زر مخترع داخل التطبيق يفعل شيئًا لا يفعله.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
    }
}

// ── Appearance (S-21..S-26) ─────────────────────────────────────────────────

@Composable
fun AppearanceGeneralScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر — عام", "كل إعدادات المظهر محلية على هذا الجهاز — بلا خادم.")
        listOf(
            "S-22" to "السمة",
            "S-23" to "الخط",
            "S-24" to "تخطيط النافذة",
            "S-25" to "عرض المحادثة",
            "S-26" to "الحيوان الأليف"
        ).forEach { (ref, label) ->
            NavRow(titleAr = label, subtitleAr = null, onClick = { onOpenRef(ref) })
        }
    }
}

@Composable
fun AppearanceThemeScreen(vm: LocalSettingsViewModel) {
    val appearance by vm.appearance.collectAsState()
    val modeAr = when (appearance.themeMode) {
        LocalLogic.ThemeMode.DARK -> "داكن"
        LocalLogic.ThemeMode.LIGHT -> "فاتح"
        LocalLogic.ThemeMode.SYSTEM -> "تلقائي (النظام)"
    }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر — السمة", "السمة المضمّنة في التطبيق فقط.")
        NavRow(
            titleAr = "سيلينا",
            subtitleAr = "السمة الذهبية الداكنة المضمّنة — السمة الوحيدة في التطبيق",
            onClick = {}
        )
        NavRow(
            titleAr = "الوضع: $modeAr",
            subtitleAr = "اضغط للتبديل: داكن ← فاتح ← تلقائي — يُحفظ على هذا الجهاز",
            onClick = { vm.cycleThemeMode() }
        )
        Text(
            "تثبيت سمات من سوق VS Code موجود في نسخة الويب فقط (سطح المكتب) — غير معروض هنا، ولا سمة مخترعة.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(Sp4)
        )
    }
}

@Composable
fun AppearanceFontScreen(vm: LocalSettingsViewModel) {
    val appearance by vm.appearance.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر — الخط", "حجم خط المحادثة والطرفية — يُحفظ على هذا الجهاز.")
        NavRow(
            titleAr = "خط المحادثة: ${appearance.chatFontScale.labelAr}",
            subtitleAr = "اضغط للتبديل: صغير ← متوسط ← كبير",
            onClick = { vm.cycleChatFont() }
        )
        Text(
            "معاينة: سيلينا بترد عليك هنا بنفس حجم الخط المختار.",
            style = MaterialTheme.typography.bodyLarge.copy(
                fontSize = MaterialTheme.typography.bodyLarge.fontSize * appearance.chatFontScale.factor
            ),
            modifier = Modifier.padding(Sp4)
        )
        NavRow(
            titleAr = "خط الطرفية: ${appearance.terminalFontScale.labelAr}",
            subtitleAr = "اضغط للتبديل: صغير ← متوسط ← كبير — الطرفية غير مفتوحة للمستخدمين",
            onClick = { vm.cycleTerminalFont() }
        )
    }
}

@Composable
fun AppearanceWindowLayoutScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر — تخطيط النافذة", "تخطيط النوافذ — سطح المكتب.")
        GatedCard(
            titleAr = "لوحة واحدة على الهاتف",
            bodyAr = "تخطيط النافذة (ألواح متعددة) إعداد لسطح المكتب. التطبيق على الهاتف لوحة واحدة: المحادثة في الأعلى والتنقل السفلي — لا تخطيط آخر مخترع هنا.",
            actionAr = null
        )
    }
}

@Composable
fun AppearanceChatDisplayScreen(vm: LocalSettingsViewModel) {
    val appearance by vm.appearance.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر — عرض المحادثة", "كيف تظهر المحادثة على هذا الجهاز.")
        NavRow(
            titleAr = "الحيوان الأليف في المحادثة: ${if (appearance.petEnabled) "ظاهر" else "مخفي"}",
            subtitleAr = "اضغط للتبديل — الروبوت الظاهر طوال الرد",
            onClick = { vm.togglePetEnabled() }
        )
        NavRow(
            titleAr = "حجم خط المحادثة: ${appearance.chatFontScale.labelAr}",
            subtitleAr = "يُضبط من المظهر ← الخط",
            onClick = {}
        )
        Text(
            "كثافة الرسائل وخيارات العرض الأخرى تعيش في نسخة الويب؛ ما يُعرض هنا فقط ما يملكه التطبيق فعلًا.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(Sp4)
        )
    }
}

// ── Pet (C-06 / S-26) ───────────────────────────────────────────────────────

@Composable
fun PetScreen(vm: LocalSettingsViewModel) {
    val appearance by vm.appearance.collectAsState()
    val assets by vm.petAssets.collectAsState()
    val selected = LocalLogic.petMoodById(appearance.petMoodId) ?: LocalLogic.petMoodById("IDLE")!!
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الحيوان الأليف", "روبوت سيلينا — فيديوهات مزاج مضمّنة في التطبيق.")
        Column(Modifier.fillMaxWidth().padding(Sp4), horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally) {
            if (appearance.petEnabled) {
                MascotVideo(
                    mood = runCatching { RobotMood.valueOf(selected.id) }.getOrDefault(RobotMood.IDLE),
                    sizeDp = 192
                )
                Spacer(Modifier.height(Sp3))
                Text(selected.statusAr, style = MaterialTheme.typography.bodyLarge, color = GoldLight)
            } else {
                Text("الحيوان الأليف مخفي — فعّله من هنا.", style = MaterialTheme.typography.bodyLarge)
            }
        }
        NavRow(
            titleAr = "إظهار الحيوان الأليف: ${if (appearance.petEnabled) "مفعّل" else "متوقف"}",
            subtitleAr = "اضغط للتبديل",
            onClick = { vm.togglePetEnabled() }
        )
        assets?.let {
            Text(
                if (it.allPresent) "فيديوهات المزاج: ${it.present.size} من 13 موجودة في التطبيق."
                else "فيديوهات المزاج: ${it.present.size} من 13 موجودة — المفقود: ${it.missing.joinToString("، ")} (تُزامَن من المضيف قبل البناء).",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = Sp4)
            )
        }
        Spacer(Modifier.height(Sp3))
        LazyColumn(Modifier.weight(1f)) {
            items(LocalLogic.PET_MOODS) { mood ->
                NavRow(
                    titleAr = mood.statusAr,
                    subtitleAr = mood.assetFile + if (mood.id == selected.id) " · المختار" else "",
                    onClick = { vm.selectPetMood(mood.id) }
                )
            }
            item {
                Text(
                    "«توليد الحيوان» في نسخة الويب هو الروبوت العائم نفسه — هنا تختار من فيديوهات المزاج المضمّنة؛ لا توليد على الخادم ولا ملف مخترع (eating-cake.mp4 غير مضمّن أصلًا).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(Sp4)
                )
            }
        }
    }
}

// ── Command palette (C-07) — local index ────────────────────────────────────

@Composable
fun LocalPaletteScreen(vm: LocalSettingsViewModel, onOpenRef: (String) -> Unit) {
    var query by remember { mutableStateOf("") }
    val sessions by vm.sessions.collectAsState()
    // The filtered index: hidden refs (R-22/K-01/K-02) can never appear here.
    val results = remember(query) { LocalLogic.paletteSearch(query) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("لوحة الأوامر", "ابحث عن أي شاشة أو صفحة فرعية — تعمل دون اتصال.")
        TextField(
            value = query,
            onValueChange = { query = it },
            placeholder = { Text("اكتب اسم الشاشة… (جرّب: ستارماب، بوت جديد)") },
            modifier = Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3),
            singleLine = true
        )
        LazyColumn(Modifier.weight(1f)) {
            if (query.isBlank() && sessions.isNotEmpty()) {
                item {
                    Text(
                        "جلساتي",
                        style = MaterialTheme.typography.titleMedium,
                        color = GoldLight,
                        modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
                    )
                }
                items(sessions) { session ->
                    NavRow(
                        titleAr = session.title,
                        subtitleAr = "جلسة محفوظة — تفتح المحادثة",
                        onClick = { onOpenRef("R-01") }
                    )
                }
            }
            items(results) { dest ->
                NavRow(
                    titleAr = dest.ar,
                    subtitleAr = dest.group + if (dest.aliases.isNotBlank()) " · ${dest.aliases}" else "",
                    onClick = { onOpenRef(dest.ref) }
                )
            }
            if (results.isEmpty()) {
                item { EmptyState("لا نتائج مطابقة — جرّب كلمة أخرى.", null) }
            }
        }
    }
}

// ── Artifact filters (A-01 / A-02 / A-03) ───────────────────────────────────

@Composable
fun ArtifactFilterScreen(
    vm: LocalSettingsViewModel,
    filter: LocalLogic.ArtifactKind,
    onOpenRef: (String) -> Unit
) {
    val items by vm.artifacts.collectAsState()
    val title = when (filter) {
        LocalLogic.ArtifactKind.IMAGE -> "الأعمال — الصور"
        LocalLogic.ArtifactKind.FILE -> "الأعمال — الملفات"
        LocalLogic.ArtifactKind.LINK -> "الأعمال — الروابط"
    }
    androidx.compose.runtime.LaunchedEffect(filter) { vm.loadArtifacts(filter) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(title, "تصفية على البيانات المحلية فقط — بلا جلب من الخادم.")
        Row(Modifier.fillMaxWidth().padding(horizontal = Sp4)) {
            listOf(
                LocalLogic.ArtifactKind.IMAGE to "الصور",
                LocalLogic.ArtifactKind.FILE to "الملفات",
                LocalLogic.ArtifactKind.LINK to "الروابط"
            ).forEach { (kind, label) ->
                val ref = when (kind) {
                    LocalLogic.ArtifactKind.IMAGE -> "A-01"
                    LocalLogic.ArtifactKind.FILE -> "A-02"
                    LocalLogic.ArtifactKind.LINK -> "A-03"
                }
                Button(
                    onClick = { onOpenRef(ref) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (kind == filter) Gold else Color.Transparent,
                        contentColor = if (kind == filter) Color.Black else GoldLight
                    ),
                    modifier = Modifier.padding(end = Sp3)
                ) { Text(label) }
            }
        }
        if (items.isEmpty()) {
            EmptyState("لا توجد أعمال بعد — اطلب من سيلينا أن تبني لك ملفًا.", null)
        }
        LazyColumn(Modifier.weight(1f)) {
            items(items) { item ->
                NavRow(
                    titleAr = item.name,
                    subtitleAr = item.kind,
                    onClick = {}
                )
            }
        }
    }
}

// ── About — updates (S-64) / uninstall (S-65) ──────────────────────────────

@Composable
fun AboutUpdatesScreen(vm: LocalSettingsViewModel) {
    val state by vm.updateState.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("حول — التحديثات", "إصدار هذا التطبيق وقناة التحديث.")
        val s = state
        if (s == null) {
            Text("جارٍ قراءة الإصدار…", modifier = Modifier.padding(Sp4))
        } else {
            NavRow(
                titleAr = "الإصدار: ${s.versionName ?: "غير معروف"} (${s.versionCode})",
                subtitleAr = "القناة: ${s.channel} — اضغط للتبديل بين stable و beta",
                onClick = {
                    vm.saveUpdateChannel(if (s.channel == "stable") "beta" else "stable")
                }
            )
            Text(
                "آخر تحقق محلي: ${s.checkedAtMs?.let { "منذ ${((System.currentTimeMillis() - it) / 60_000).coerceAtLeast(0)} د" } ?: "لم يتم بعد"}",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(horizontal = Sp4)
            )
            Text(
                s.noteAr,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(Sp4)
            )
            Button(
                onClick = { vm.recordUpdateCheck() },
                colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
                modifier = Modifier.padding(horizontal = Sp4)
            ) { Text("تسجيل تحقق محلي") }
        }
    }
}

@Composable
fun AboutUninstallScreen(repo: LocalRepository) {
    val context = LocalContext.current
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("حول — إلغاء التثبيت", "إزالة التطبيق من هذا الجهاز.")
        GatedCard(
            titleAr = "إلغاء التثبيت من النظام",
            bodyAr = "على أندرويد لا يستطيع التطبيق إزالة نفسه بصمت. الزر أدناه يفتح شاشة إلغاء التثبيت في النظام — أنت من يؤكد. تُحذف بيانات التطبيق المحلية (الجلسات والإعدادات المحفوظة) معه.",
            actionAr = "إلغاء تثبيت سيلينا",
            onAction = { context.startActivity(repo.uninstallIntent()) }
        )
        Text(
            "نسخة الويب تعرض خيارات إلغاء تثبيت لسطح المكتب (وضع إزالة الوكيل وغيره) — لا معنى لها على الهاتف، فلا تُعرض هنا.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(Sp4)
        )
    }
}

// ── P4 honest states ────────────────────────────────────────────────────────

@Composable
fun GatewayHostOnlyScreen(ref: String, onOpenRef: (String) -> Unit) {
    val row = LocalLogic.gatewayHostOnlyForRef(ref)
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(row?.titleAr ?: "البوابة", "صفحة مضيف أصلي فقط في نسخة الويب.")
        if (row != null) {
            GatedCard(titleAr = row.titleAr, bodyAr = row.bodyAr, actionAr = null)
            if (row.alternativeRef != null) {
                NavRow(
                    titleAr = row.alternativeAr ?: "البديل المتاح",
                    subtitleAr = row.alternativeRef,
                    onClick = { onOpenRef(row.alternativeRef) }
                )
            } else if (row.alternativeAr != null) {
                Text(
                    row.alternativeAr,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(Sp4)
                )
            }
        } else {
            EmptyState("هذه الصفحة غير معروفة.", null)
        }
    }
}

@Composable
fun OwnerGateScreen(ref: String) {
    val gate = LocalLogic.ownerGateForRef(ref)
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(gate?.titleAr ?: "بانتظار قرار", "موقوف على قرار المالك.")
        if (gate != null) {
            GatedCard(
                titleAr = "بانتظار قرار المالك",
                bodyAr = gate.bodyAr,
                actionAr = null
            )
        } else {
            EmptyState("هذه الصفحة غير معروفة.", null)
        }
    }
}
