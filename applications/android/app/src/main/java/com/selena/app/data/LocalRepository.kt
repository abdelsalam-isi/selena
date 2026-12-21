package com.selena.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.selena.app.data.local.FileMetaEntity
import com.selena.app.data.local.SelenaDatabase
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

/**
 * P3-local + P4-blocked slice (Phase B full-route wiring, 2026-11-14).
 *
 * Owns ONLY these 26 refs — never touch the P1/P2/chat slices:
 * P3 (17): S-13, S-21..S-26, S-55..S-57, S-64, S-65, C-06, C-07, A-01..A-03.
 * P4 (9): R-20, R-22, K-01, K-02, S-52..S-54, S-71, C-09.
 *
 * Split in two on purpose:
 * - [LocalLogic] is pure Kotlin (JVM-testable, no Android): palette index,
 *   artifact filters, appearance mapping, pet mood table, shortcut defaults,
 *   hidden-ref rules. Unit tests live in LocalRepositoryTest.
 * - [LocalRepository] is the thin suspend/Flow layer over a private DataStore
 *   ("selena_local" — SettingsStore.kt is shared and NOT edited) + Room
 *   (files_meta for artifact filters, sessions for the palette's session group).
 *
 * No fake data anywhere: local data is real local data; blocked rows expose
 * honest states, never invented content. No network calls in this file.
 *
 * Webapp sources verified read-only 2026-11-14 (merged tree /opt/selena-web/src):
 * - Appearance subpages: app/settings/appearance-subpages.ts (general / theme /
 *   typography / window-layout / chat-display / pet); theme grid + VS Code
 *   Marketplace search in appearance-settings.tsx (marketplace install is
 *   desktop-only — Android shows the bundled theme only, honestly).
 * - Shortcuts: store/keybinds.ts + lib/keybinds/actions.ts (defaults below);
 *   HUD gesture = window.hermesDesktop?.hudModifier (Electron-only);
 *   screenshot = window.hermesDesktop screenshot API with an enabled toggle.
 * - About: app/settings/about-settings.tsx — UpdateStatusCard (client +
 *   backend), UpdateChannelRow, VersionHero/Details, UninstallSection
 *   (DesktopUninstallMode — desktop-only; Android uninstalls via the system).
 * - Artifacts: app/artifacts/index.tsx — `tab` route param over
 *   ARTIFACT_FILTERS (all/image/file/link), client-side kind filter.
 * - Palette: app/command-palette/index.tsx — grouped search over screens +
 *   settings catalog + sessions.
 * - Pet: components/pet/ (floating sprite, roam, egg-hatch) + the 13 mood mp4s
 *   in public/mascot/ (see PET_MOODS — eating-cake.mp4 is NOT bundled).
 * - Calls (R-20): C19 code EXISTS in the tree (app/calls/index.tsx +
 *   src/lib/selena/calls-store.ts + src/app/api/calls/… , 2026-11-09) but the
 *   page is UNMOUNTED — zero imports anywhere, no view mapping — and live
 *   serving of /api/calls was NOT probed. The honest user-facing state stays
 *   "not built"; wiring it is P1 REST work for the P1 slice, not this one.
 * - Kanban (R-22/K-01/K-02): hidden for all users until per-user kanban is
 *   built + re-proven. The router file claimed by the inventory was NOT found
 *   in the live tree (BridgeGaps R-22).
 * - Gateway S-52/S-53/S-54: nativeHostOnly in other-subpages.ts:7 —
 *   available = hostHas('gatewayManagement'); no webapp backend method.
 * - S-71: gated on the desktop --local flag / LocalModelsOwner; C-09: no
 *   onboarding content exists in the webapp (only a routes.ts mention).
 */

/** Private DataStore for this slice — SettingsStore.kt is shared, never edited. */
private val Context.localDataStore: DataStore<Preferences> by preferencesDataStore(name = "selena_local")

object LocalLogic {

    // ── Kanban hide rule (R-22 / K-01 / K-02) ──────────────────────────────
    // HIDDEN everywhere: no sidebar entry (there is no drawer — MainActivity
    // has a 4-item bottom nav + palette), no palette entry, no navigation path.
    // VERIFIED 2026-11-14 — the hide did NOT fully hold before this slice:
    // PaletteSheet indexed ALL_DESTINATIONS (incl. R-22/K-01/K-02) and its
    // placeholder even suggested "كانبان"; NavGraph.routeForRef("R-22") still
    // resolves to the "kanban" composable, whose KanbanScreen renders the
    // honest hidden card as a dead-end. This object is the single source of
    // truth for the exclusion; PaletteSheet must filter through it (one-line
    // integration, see LocalScreens.kt header — PaletteSheet.kt is shared).
    val HIDDEN_REFS: Set<String> = setOf("R-22", "K-01", "K-02")

    fun isHiddenRef(ref: String): Boolean = ref in HIDDEN_REFS

    /** A destination may appear in the palette / navigation lists. */
    fun isPaletteVisible(ref: String): Boolean = !isHiddenRef(ref)

    /**
     * Command palette search (C-07) — same matching as RouteInventory
     * searchDestinations (Arabic name + aliases + ref) but with hidden refs
     * excluded. Blank query returns every visible destination. Works offline:
     * the index is the saved inventory, nothing is fetched.
     */
    fun paletteSearch(query: String): List<Destination> {
        val visible = ALL_DESTINATIONS.filter { isPaletteVisible(it.ref) }
        val q = query.trim()
        if (q.isEmpty()) return visible
        return visible.filter {
            it.ar.contains(q) || it.aliases.contains(q) || it.ref.contains(q, ignoreCase = true)
        }
    }

    // ── Artifact filters (A-01 / A-02 / A-03) ──────────────────────────────
    // Client-side filter over local files_meta rows (webapp: `tab` route param
    // + kind filter in app/artifacts/index.tsx). Nothing is fetched: rows only
    // exist once a sibling slice populates files_meta; until then the list is
    // honestly empty.
    enum class ArtifactKind { IMAGE, FILE, LINK }

    fun artifactFilterForRef(ref: String): ArtifactKind? = when (ref) {
        "A-01" -> ArtifactKind.IMAGE
        "A-02" -> ArtifactKind.FILE
        "A-03" -> ArtifactKind.LINK
        else -> null
    }

    private val IMAGE_EXTS = setOf(
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "avif"
    )

    /** Kind of one local row: stored kind wins; otherwise inferred from the name. */
    fun artifactKindOf(kind: String?, name: String): ArtifactKind {
        val k = (kind ?: "").trim().lowercase()
        if (k == "image" || k == "img" || k == "photo") return ArtifactKind.IMAGE
        if (k == "link" || k == "url") return ArtifactKind.LINK
        val lower = name.trim().lowercase()
        if (lower.startsWith("http://") || lower.startsWith("https://")) return ArtifactKind.LINK
        val ext = lower.substringAfterLast('.', "")
        if (ext in IMAGE_EXTS) return ArtifactKind.IMAGE
        return ArtifactKind.FILE
    }

    fun filterArtifacts(items: List<FileMetaEntity>, filter: ArtifactKind?): List<FileMetaEntity> {
        if (filter == null) return items
        return items.filter { artifactKindOf(it.kind, it.name) == filter }
    }

    // ── Appearance (S-21..S-26) ─────────────────────────────────────────────
    // Local Room/DataStore only (inventory: "Local Room only"). Stored values
    // are real user choices; applying theme/font scale to the running UI is
    // the coordinator's integration step (SelenaTheme is shared) — the screens
    // say so rather than pretending the change applied.
    enum class ThemeMode { SYSTEM, DARK, LIGHT }

    fun parseThemeMode(raw: String?): ThemeMode = when ((raw ?: "").trim().lowercase()) {
        "dark" -> ThemeMode.DARK
        "light" -> ThemeMode.LIGHT
        else -> ThemeMode.SYSTEM
    }

    enum class FontScale(val factor: Float, val labelAr: String) {
        SMALL(0.9f, "صغير"),
        MEDIUM(1.0f, "متوسط"),
        LARGE(1.15f, "كبير")
    }

    fun parseFontScale(raw: String?): FontScale = when ((raw ?: "").trim().lowercase()) {
        "small" -> FontScale.SMALL
        "large" -> FontScale.LARGE
        else -> FontScale.MEDIUM
    }

    data class AppearanceSettings(
        val themeName: String = "سيلينا",
        val themeMode: ThemeMode = ThemeMode.DARK,
        val chatFontScale: FontScale = FontScale.MEDIUM,
        val terminalFontScale: FontScale = FontScale.MEDIUM,
        val petEnabled: Boolean = true,
        val petMoodId: String = "IDLE"
    )

    val DEFAULT_APPEARANCE = AppearanceSettings()

    /** The only theme bundled in the APK. Marketplace install (webapp
     * appearance-settings.tsx) is desktop-only — never offered here. */
    const val BUNDLED_THEME_NAME = "سيلينا"

    // ── Pet (C-06 / S-26) ───────────────────────────────────────────────────
    // The 13 mood mp4s, verified on the HOST 2026-11-14 in both
    // /srv/selena-data/selena-android/project/app/src/main/assets/mascot/ and
    // /opt/selena-web/public/mascot/. Mirror of ui.components.RobotMood
    // (data must not import ui — the UI maps id -> RobotMood.valueOf(id)).
    // NOTE: the local workspace copy's assets/mascot/ is EMPTY — a copy gap,
    // not a missing-asset gap; the coordinator must sync assets from the host
    // before the build (LocalRepository.verifyPetAssets proves it at runtime).
    data class PetMood(val id: String, val assetFile: String, val statusAr: String)

    val PET_MOODS: List<PetMood> = listOf(
        PetMood("THINKING", "thinking.mp4", "سيلينا بتفكر…"),
        PetMood("WORKING", "working.mp4", "سيلينا شغالة…"),
        PetMood("WAITING", "listening.mp4", "سيلينا بتسمع…"),
        PetMood("SPEAKING", "working.mp4", "سيلينا بتتكلم…"),
        PetMood("HAPPY", "happy.mp4", "سيلينا مبسوطة"),
        PetMood("ERROR", "sad.mp4", "حصلت مشكلة"),
        PetMood("IDLE", "idle.mp4", "سيلينا جاهزة"),
        PetMood("ANGRY", "angry.mp4", "سيلينا زعلانة"),
        PetMood("DRINKING_COFFEE", "drinking-coffee.mp4", "سيلينا بتشرب قهوة"),
        PetMood("TONGUE_OUT", "tongue-out.mp4", "سيلينا بتلعب"),
        PetMood("LAUGHING", "laughing.mp4", "سيلينا بتضحك"),
        PetMood("PROUD", "proud.mp4", "سيلينا فخورة"),
        PetMood("WORRIED", "worried.mp4", "سيلينا قلقانة"),
        PetMood("WAVING", "waving.mp4", "أهلاً بيك")
    )

    /** The 13 distinct bundled files (SPEAKING reuses working.mp4). */
    val PET_MOOD_FILES: List<String> = PET_MOODS.map { it.assetFile }.distinct().sorted()

    /** Named in the build brief but NOT present on the host and NOT in the mood map. */
    const val PET_MISSING_ASSET = "eating-cake.mp4"

    fun petMoodById(id: String?): PetMood? = PET_MOODS.firstOrNull { it.id == id }

    // ── Shortcuts (S-13 / S-55 / S-56 / S-57) ──────────────────────────────
    // Defaults copied verbatim from webapp lib/keybinds/actions.ts
    // (mod = Ctrl on Android/Windows, Cmd on macOS). `androidApplies` is
    // honest per action: desktop-only surfaces (HUD overlay, terminal,
    // sidebar drawer — the app has bottom nav instead) are shown read-only
    // with the real Android alternative, never as working bindings.
    data class ShortcutBinding(
        val id: String,
        val labelAr: String,
        val defaults: List<String>,
        val categoryAr: String,
        val androidApplies: Boolean,
        val androidNoteAr: String? = null
    )

    val DEFAULT_SHORTCUTS: List<ShortcutBinding> = listOf(
        ShortcutBinding("nav.commandPalette", "لوحة الأوامر", listOf("mod+k", "mod+p"), "التنقل", true),
        ShortcutBinding("nav.commandCenter", "مركز الأوامر", listOf("mod+."), "التنقل", true),
        ShortcutBinding("nav.settings", "الإعدادات", listOf("mod+,"), "التنقل", true),
        ShortcutBinding("composer.focus", "التركيز على صندوق الكتابة", listOf("/", "enter"), "الكتابة", true),
        ShortcutBinding("composer.modelPicker", "مُختار النموذج", listOf("mod+shift+m"), "الكتابة", true),
        ShortcutBinding("view.findInPage", "بحث في الصفحة", listOf("mod+f"), "العرض", true),
        ShortcutBinding("session.focusSearch", "بحث الجلسات", listOf("mod+shift+f"), "الجلسات", true),
        ShortcutBinding("workspace.openFolder", "فتح مجلد", listOf("mod+o"), "مساحة العمل", false, "لا مجلدات عمل على الهاتف — الملفات المحلية في شاشة الملفات."),
        ShortcutBinding("appearance.toggleMode", "تبديل فاتح / داكن", listOf("shift+x"), "العرض", true),
        ShortcutBinding("keybinds.openPanel", "فتح لوحة الاختصارات", listOf("mod+/"), "العرض", true),
        ShortcutBinding("profile.default", "الملف الافتراضي", listOf("mod+d"), "الملفات الشخصية", false, "ملفات البوتات تُدار من شاشة البوتات."),
        ShortcutBinding("view.toggleStatusbar", "شريط الحالة", listOf("mod+shift+s"), "العرض", false, "لا شريط حالة لسطح المكتب في التطبيق."),
        ShortcutBinding("view.toggleReview", "المراجعة", listOf("mod+g"), "العرض", false, "عرض المراجعة لسطح المكتب فقط."),
        ShortcutBinding("view.toggleTabStrip", "شريط التبويبات", listOf("mod+alt+t"), "العرض", false, "لا شريط تبويبات في التطبيق — التنقل السفلي بديله."),
        ShortcutBinding("view.toggleSidebar", "الشريط الجانبي", listOf("mod+b"), "العرض", false, "لا شريط جانبي في التطبيق — التنقل السفلي بديله."),
        ShortcutBinding("view.toggleRightSidebar", "لوحة الملفات", listOf("mod+j"), "العرض", false, "لوحة ملفات الجلسة داخل المحادثة (C-08) — تُفتح باللمس."),
        ShortcutBinding("view.toggleHud", "واجهة HUD", listOf("mod+shift+h"), "العرض", false, "HUD طبقة سطح مكتب (Electron) — البديل على الهاتف: الودجت والبلاطة."),
        ShortcutBinding("view.showTerminal", "الطرفية", listOf("ctrl+`"), "العرض", false, "الطرفية غير مفتوحة للمستخدمين."),
        ShortcutBinding("view.showBrowser", "المتصفح", listOf("mod+shift+l"), "العرض", false, "متصفح الوكيل يعمل على الخادم؛ العرض الحي في شاشة «الشاشة»."),
        ShortcutBinding("view.toggleSimpleMode", "الوضع البسيط", emptyList(), "العرض", false, "بلا اختصار افتراضي حتى في نسخة الويب.")
    )

    private val gson = Gson()
    private val overridesType = object : TypeToken<Map<String, List<String>>>() {}.type

    /** User overrides only (empty map = all defaults). Corrupt JSON -> empty, never a crash. */
    fun decodeShortcutOverrides(raw: String?): Map<String, List<String>> {
        if (raw.isNullOrBlank()) return emptyMap()
        return runCatching {
            gson.fromJson<Map<String, List<String>>>(raw, overridesType) ?: emptyMap()
        }.getOrDefault(emptyMap())
    }

    fun encodeShortcutOverrides(overrides: Map<String, List<String>>): String =
        gson.toJson(overrides)

    /** Effective binding for one action: override wins, else the shipped default. */
    fun effectiveBinding(actionId: String, overrides: Map<String, List<String>>): List<String> {
        if (overrides.containsKey(actionId)) return overrides[actionId] ?: emptyList()
        return DEFAULT_SHORTCUTS.firstOrNull { it.id == actionId }?.defaults ?: emptyList()
    }

    // ── About — updates (S-64) / uninstall (S-65) ──────────────────────────
    // Updater is host-side; no per-route API (inventory). The app reports its
    // own real version + when it last "checked" (a local timestamp, never a
    // claim that a server was consulted). Uninstall on Android is always the
    // system uninstall — the app cannot silently remove itself.
    data class LocalUpdateState(
        val versionName: String?,
        val versionCode: Long,
        val channel: String,
        val checkedAtMs: Long?,
        val noteAr: String = "لا توجد واجهة برمجية لهذه الصفحة — المحدّث على المضيف؛ التطبيق يعرض إصداره فقط، ولا يدّعي أنه تحقق من وجود تحديث على الخادم."
    )

    const val UPDATE_CHANNEL_DEFAULT = "stable"

    // ── Gateway nativeHostOnly (S-52 / S-53 / S-54) ─────────────────────────
    // other-subpages.ts:7 — available only where hostHas('gatewayManagement').
    // No webapp backend method exists; on Android the meaning is a Phase B
    // question, not a missing endpoint. Each row names the alternative that
    // actually exists (or says honestly that none does).
    data class GatewayHostOnly(
        val ref: String,
        val titleAr: String,
        val bodyAr: String,
        val alternativeRef: String?,
        val alternativeAr: String?
    )

    val GATEWAY_HOST_ONLY: List<GatewayHostOnly> = listOf(
        GatewayHostOnly(
            "S-52", "البوابة — الاتصال",
            "هذه الصفحة للمضيف الأصلي فقط في نسخة الويب (nativeHostOnly) — لا توجد طريقة خلفية لها في الويب، ومعناها على أندرويد سؤال في المرحلة ب، لا نقطة نهاية مفقودة.",
            "S-12", "البديل المتاح: حالة اتصال البوابة في الإعدادات ← البوابة"
        ),
        GatewayHostOnly(
            "S-53", "البوابة — الأجهزة",
            "هذه الصفحة للمضيف الأصلي فقط في نسخة الويب (nativeHostOnly) — أجهزة البوابة تُدار على المضيف نفسه، ولا توجد طريقة خلفية لها في الويب.",
            null, "لا بديل داخل التطبيق — الأجهزة تُدار على المضيف، والتطبيق يعرض اتصاله فقط."
        ),
        GatewayHostOnly(
            "S-54", "البوابة — التحديثات المدارة",
            "هذه الصفحة للمضيف الأصلي فقط في نسخة الويب (nativeHostOnly) — التحديثات المُدارة تُدار على المضيف، ولا توجد طريقة خلفية لها في الويب.",
            "S-64", "البديل المتاح: حول ← التحديثات — المحدّث على المضيف"
        )
    )

    fun gatewayHostOnlyForRef(ref: String): GatewayHostOnly? =
        GATEWAY_HOST_ONLY.firstOrNull { it.ref == ref }

    // ── Owner-decision gates (S-71 / C-09) ──────────────────────────────────
    // Disposition (e): no invented content. Detail text is BridgeGaps' own.
    data class OwnerGate(val ref: String, val titleAr: String, val bodyAr: String)

    fun ownerGateForRef(ref: String): OwnerGate? = when (ref) {
        // User-facing body is Arabic (BridgeGaps.detail is the English
        // source note for the record, not UI text). The body must say the
        // page awaits the owner's decision — the test pins the word "قرار".
        "S-71" -> OwnerGate(
            "S-71", "المزودون — النماذج المحلية",
            "موقوف على قرار المالك — لا محتوى ولا واجهة برمجية مخترعة."
        )
        "C-09" -> OwnerGate(
            "C-09", "تدفق الانضمام الأول",
            "موقوف على قرار المالك — لا محتوى مخترع."
        )
        else -> null
    }
}

/**
 * Suspend/Flow layer over the private "selena_local" DataStore + Room.
 * Construct with the application context and the shared database:
 * `LocalRepository(context, repo.db)` — the coordinator wires it (RepoFactory
 * is shared). No network, no server calls.
 */
class LocalRepository(
    private val context: Context,
    private val db: SelenaDatabase
) {
    companion object {
        private val KEY_THEME_NAME = stringPreferencesKey("appearance_theme_name")
        private val KEY_THEME_MODE = stringPreferencesKey("appearance_theme_mode")
        private val KEY_CHAT_FONT = stringPreferencesKey("appearance_chat_font")
        private val KEY_TERMINAL_FONT = stringPreferencesKey("appearance_terminal_font")
        private val KEY_PET_ENABLED = booleanPreferencesKey("appearance_pet_enabled")
        private val KEY_PET_MOOD = stringPreferencesKey("appearance_pet_mood")
        private val KEY_SHORTCUT_OVERRIDES = stringPreferencesKey("shortcut_overrides_json")
        private val KEY_UPDATE_CHANNEL = stringPreferencesKey("update_channel")
        private val KEY_UPDATE_CHECKED_AT = longPreferencesKey("update_checked_at_ms")
    }

    // ── Appearance ──────────────────────────────────────────────────────────
    val appearance: Flow<LocalLogic.AppearanceSettings> =
        context.localDataStore.data.map { prefs ->
            LocalLogic.AppearanceSettings(
                themeName = prefs[KEY_THEME_NAME] ?: LocalLogic.BUNDLED_THEME_NAME,
                themeMode = LocalLogic.parseThemeMode(prefs[KEY_THEME_MODE]),
                chatFontScale = LocalLogic.parseFontScale(prefs[KEY_CHAT_FONT]),
                terminalFontScale = LocalLogic.parseFontScale(prefs[KEY_TERMINAL_FONT]),
                petEnabled = prefs[KEY_PET_ENABLED] ?: true,
                petMoodId = prefs[KEY_PET_MOOD] ?: "IDLE"
            )
        }

    suspend fun saveThemeMode(mode: LocalLogic.ThemeMode) {
        context.localDataStore.edit { it[KEY_THEME_MODE] = mode.name.lowercase() }
    }

    suspend fun saveChatFontScale(scale: LocalLogic.FontScale) {
        context.localDataStore.edit { it[KEY_CHAT_FONT] = scale.name.lowercase() }
    }

    suspend fun saveTerminalFontScale(scale: LocalLogic.FontScale) {
        context.localDataStore.edit { it[KEY_TERMINAL_FONT] = scale.name.lowercase() }
    }

    suspend fun savePetEnabled(enabled: Boolean) {
        context.localDataStore.edit { it[KEY_PET_ENABLED] = enabled }
    }

    suspend fun savePetMood(moodId: String) {
        if (LocalLogic.petMoodById(moodId) != null) {
            context.localDataStore.edit { it[KEY_PET_MOOD] = moodId }
        }
    }

    // ── Shortcuts ───────────────────────────────────────────────────────────
    val shortcutOverrides: Flow<Map<String, List<String>>> =
        context.localDataStore.data.map { LocalLogic.decodeShortcutOverrides(it[KEY_SHORTCUT_OVERRIDES]) }

    suspend fun saveShortcutOverride(actionId: String, combos: List<String>) {
        val current = LocalLogic.decodeShortcutOverrides(
            context.localDataStore.data.first()[KEY_SHORTCUT_OVERRIDES]
        ).toMutableMap()
        if (combos.isEmpty()) current[actionId] = emptyList() else current[actionId] = combos
        context.localDataStore.edit { it[KEY_SHORTCUT_OVERRIDES] = LocalLogic.encodeShortcutOverrides(current) }
    }

    suspend fun resetShortcutOverride(actionId: String) {
        val current = LocalLogic.decodeShortcutOverrides(
            context.localDataStore.data.first()[KEY_SHORTCUT_OVERRIDES]
        ).toMutableMap()
        current.remove(actionId)
        context.localDataStore.edit { it[KEY_SHORTCUT_OVERRIDES] = LocalLogic.encodeShortcutOverrides(current) }
    }

    // ── About / updates ─────────────────────────────────────────────────────
    fun appVersion(): Pair<String?, Long> {
        val info = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    android.content.pm.PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        }.getOrNull() ?: return null to 0L
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
        else @Suppress("DEPRECATION") info.versionCode.toLong()
        return info.versionName to code
    }

    val updateState: Flow<LocalLogic.LocalUpdateState> =
        context.localDataStore.data.map { prefs ->
            val (name, code) = appVersion()
            LocalLogic.LocalUpdateState(
                versionName = name,
                versionCode = code,
                channel = prefs[KEY_UPDATE_CHANNEL] ?: LocalLogic.UPDATE_CHANNEL_DEFAULT,
                checkedAtMs = prefs[KEY_UPDATE_CHECKED_AT]
            )
        }

    suspend fun saveUpdateChannel(channel: String) {
        context.localDataStore.edit { it[KEY_UPDATE_CHANNEL] = channel }
    }

    /** Records a local check time only — it never claims a server was consulted. */
    suspend fun recordUpdateCheck() {
        context.localDataStore.edit { it[KEY_UPDATE_CHECKED_AT] = System.currentTimeMillis() }
    }

    /** System uninstall — the only real uninstall path on Android. */
    fun uninstallIntent(): Intent =
        Intent(Intent.ACTION_DELETE, Uri.parse("package:${context.packageName}"))

    // ── Pet assets (runtime proof) ──────────────────────────────────────────
    data class PetAssetReport(val present: List<String>, val missing: List<String>) {
        val allPresent: Boolean get() = missing.isEmpty()
    }

    /** Lists the bundled mascot dir; a missing file is reported, never faked. */
    fun verifyPetAssets(): PetAssetReport {
        val listed = runCatching { context.assets.list("mascot")?.toList() ?: emptyList() }
            .getOrDefault(emptyList())
        val present = LocalLogic.PET_MOOD_FILES.filter { it in listed }
        return PetAssetReport(present, LocalLogic.PET_MOOD_FILES - present.toSet())
    }

    // ── Palette (C-07) + artifact filters (A-01..A-03) over Room ───────────
    suspend fun paletteSessions() = db.sessionDao().all()

    suspend fun artifacts(filter: LocalLogic.ArtifactKind?): List<FileMetaEntity> =
        LocalLogic.filterArtifacts(db.fileMetaDao().all(), filter)
}
