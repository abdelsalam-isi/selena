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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.viewmodel.compose.viewModel
import com.selena.app.data.P2Settings
import com.selena.app.data.P2SettingsRepository
import com.selena.app.theme.Gold
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.ui.components.EmptyState
import com.selena.app.ui.components.ErrorCard
import com.selena.app.ui.components.GatedCard
import com.selena.app.ui.components.LoadingRow
import com.selena.app.ui.components.NavRow
import com.selena.app.ui.components.SimpleTextField

/**
 * P2 settings screens — literal-copy style of the webapp settings pages:
 * same structure (section header + field rows), Arabic UI text, gold-on-dark.
 * No invented rows or values: a row shows either a traced field key
 * (config-subpages.ts) with its cached/server value, or its honest
 * loading / empty / gated / denied state.
 *
 * Every screen takes its own ViewModel (the app's standard pattern).
 * [P2SettingsDestinationScreen] is the ref dispatcher the coordinator wires
 * into NavGraph at integration time (NavGraph is read-only for this slice).
 */

// ── Generic config-section screen ──────────────────────────────────────────

@Composable
private fun P2FieldRow(
    key: String,
    value: String?,
    editable: Boolean,
    gated: Boolean,
    localOnly: Boolean,
    onSave: (String) -> Unit
) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3)) {
        Text(key, style = MaterialTheme.typography.bodyLarge)
        val display = when {
            value == null -> "— لا توجد قيمة محفوظة بعد"
            P2Settings.isSecretKey(key) -> P2Settings.maskSecret(value)
            else -> value
        }
        Text(
            display,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        when {
            P2Settings.isPrefixKey(key) -> Text(
                "حقول تحت هذه البادئة تُعرض كما ترد من السجل المحفوظ — لا تُخترع أسماء حقول.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            gated -> Text(
                "يُحفظ محليًا فقط — الخادم يسمح لحساب عادي بكتابة model / fast / reasoning / yolo فقط.",
                style = MaterialTheme.typography.bodySmall,
                color = GoldLight
            )
            localOnly -> Text(
                "محفوظ محليًا — سيُرسل عند عودة الاتصال وفتح جلسة.",
                style = MaterialTheme.typography.bodySmall,
                color = GoldLight
            )
        }
        if (editable && !P2Settings.isPrefixKey(key)) {
            var draft by remember(key, value) { mutableStateOf(value ?: "") }
            Row(verticalAlignment = Alignment.CenterVertically) {
                SimpleTextField(value = draft, onValueChange = { draft = it }, labelAr = key, modifier = Modifier.weight(1f))
                Button(
                    onClick = { onSave(draft) },
                    colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
                    modifier = Modifier.padding(start = Sp3)
                ) { Text("حفظ") }
            }
        }
    }
}

@Composable
fun P2SectionScreen(
    titleAr: String,
    subtitleAr: String?,
    vm: P2SectionViewModel,
    runtimeSessionId: String? = null,
    children: List<Pair<String, String>> = emptyList(),
    onOpenRef: (String) -> Unit = {},
    extra: (@Composable () -> Unit)? = null
) {
    val state by vm.state.collectAsState()
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader(titleAr, subtitleAr) }
        if (state.loading && state.values.isEmpty()) item { LoadingRow() }
        state.error?.let { item { ErrorCard(it, onRetry = { vm.refresh() }) } }
        state.noteAr?.let {
            item {
                Text(it, style = MaterialTheme.typography.bodySmall, color = GoldLight, modifier = Modifier.padding(Sp4))
            }
        }
        // Child sub-pages first (same as the webapp sidebar subnav).
        items(children) { (ref, label) ->
            NavRow(titleAr = label, subtitleAr = null, onClick = { onOpenRef(ref) })
        }
        // One row per traced field — never an invented row.
        items(vm.fieldKeys) { key ->
            val field = P2Settings.FIELDS_BY_REF.values.flatten().firstOrNull { it.key == key }
            P2FieldRow(
                key = key,
                value = state.values[key],
                editable = field?.wsWritable == true,
                gated = key in state.gatedKeys,
                localOnly = key in state.localOnlyKeys,
                onSave = { vm.setValue(key, it, runtimeSessionId) }
            )
        }
        if (vm.fieldKeys.isEmpty() && children.isEmpty()) {
            item { EmptyState("لا توجد حقول متتبَّعة في هذه الصفحة بعد.", null) }
        }
        if (extra != null) item { extra() }
        item { Spacer(Modifier.height(Sp4)) }
    }
}

// ── Section screens (one per group) ────────────────────────────────────────

@Composable
fun P2ModelScreen(vm: ModelSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    // S-01: model (WS-writable, session-scoped) + reasoning/fast (WS-writable);
    // model_context_length / agent.reasoning_effort / agent.service_tier / model.*
    // are schema fields (GET /api/config, admin) — gated rows, local persistence.
    P2SectionScreen("النموذج", "النموذج الرئيسي والجهد الاستدلالي — الكتابة المسموحة لحساب عادي: model و reasoning و fast فقط.", vm, runtimeSessionId, onOpenRef = onOpenRef)
}

@Composable
fun P2ChatSectionScreen(vm: ChatSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "المحادثة", "سلوك المحادثة والمرفقات.",
        vm, runtimeSessionId,
        children = listOf("S-32" to "السلوك", "S-33" to "المرفقات"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2ChatBehaviourScreen(vm: ChatSettingsViewModel, runtimeSessionId: String? = null) {
    // S-32: display.personality (read via config.get personality — allowlisted
    // read; set denied for normal users), timezone, display.show_reasoning.
    P2SectionScreen("المحادثة — السلوك", "الشخصية والمنطقة الزمنية وإظهار التفكير.", vm, runtimeSessionId)
}

@Composable
fun P2ChatAttachmentsScreen(vm: ChatSettingsViewModel, runtimeSessionId: String? = null) {
    // S-33: agent.image_input_mode — schema field, gated.
    P2SectionScreen("المحادثة — المرفقات", "وضع إدخال الصور.", vm, runtimeSessionId)
}

@Composable
fun P2AppearanceScreen(vm: AppearanceSettingsViewModel) {
    // S-03: local-only (P3 rows S-21..S-26). Gateway theme/density are
    // allowlisted READS; writes are local (the webapp keeps them client-side).
    val theme by vm.theme.collectAsState()
    val density by vm.density.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المظهر", "السمة والكثافة — محلية على هذا الجهاز.")
        P2LocalToggleRow("السمة", theme ?: "لم تُختر بعد", listOf("dark", "light", "auto")) { vm.setTheme(it) }
        P2LocalToggleRow("الكثافة", density ?: "لم تُختر بعد", listOf("on", "off")) { vm.setDensity(it) }
        GatedCard(
            titleAr = "محلي فقط",
            bodyAr = "إعدادات المظهر محفوظة على هذا الجهاز ولا تُرسل إلى الخادم. قراءة السمة والكثافة من البوابة مسموحة؛ كتابتهما من حساب عادي مرفوضة (4031).",
            actionAr = null
        )
    }
}

@Composable
private fun P2LocalToggleRow(labelAr: String, current: String, options: List<String>, onPick: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(Sp4)) {
        Text(labelAr, style = MaterialTheme.typography.bodyLarge)
        Text("الحالية: $current", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row {
            options.forEach { opt ->
                Button(
                    onClick = { onPick(opt) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (opt == current) Gold else MaterialTheme.colorScheme.surface,
                        contentColor = if (opt == current) Color.Black else MaterialTheme.colorScheme.onSurface
                    ),
                    modifier = Modifier.padding(end = Sp3)
                ) { Text(opt) }
            }
        }
    }
}

@Composable
fun P2WorkspaceScreen(vm: WorkspaceSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "مساحة العمل", "المشاريع والطرفية والملفات.",
        vm, runtimeSessionId,
        children = listOf("S-34" to "المشاريع", "S-35" to "الطرفية", "S-36" to "الملفات"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2WorkspaceProjectsScreen(vm: WorkspaceSettingsViewModel, runtimeSessionId: String? = null) {
    // S-34: terminal.cwd (setter exists, set denied for normal users; read via
    // config.get project) + desktop.repo_scan_* prefix.
    P2SectionScreen("مساحة العمل — المشاريع", "مجلد العمل الافتراضي ومسح المستودعات.", vm, runtimeSessionId)
}

@Composable
fun P2WorkspaceFilesScreen(vm: WorkspaceSettingsViewModel, runtimeSessionId: String? = null) {
    // S-36: code_execution.mode, file_read_max_chars — schema fields, gated.
    P2SectionScreen("مساحة العمل — الملفات", "وضع تنفيذ الشيفرة والحد الأقصى لقراءة الملفات.", vm, runtimeSessionId)
}

@Composable
fun P2TerminalScreen() {
    // S-35 / S-50: the terminal is NOT opened to users — honest state, no surface.
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الطرفية", "الطرفية غير مفتوحة للمستخدمين.")
        GatedCard(
            titleAr = "الطرفية غير متاحة",
            bodyAr = "الطرفية ليست مفتوحة للمستخدمين في هذا التطبيق — لا سطح طرفية ولا أوامر. الإعدادات المرتبطة بها (terminal.*) تُحفظ محليًا فقط.",
            actionAr = null
        )
    }
}

@Composable
fun P2SecurityScreen(vm: SecuritySettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "الأمان", "الموافقات والخصوصية ونقاط الحفظ.",
        vm, runtimeSessionId,
        children = listOf("S-37" to "الموافقات", "S-38" to "الخصوصية", "S-39" to "نقاط الحفظ"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2ApprovalsScreen(vm: SecuritySettingsViewModel, runtimeSessionId: String?) {
    // S-37: approvals.mode read (config.get approvals.mode — allowlisted) +
    // approval.pending / approval.respond (session-scoped, allowlisted).
    val state by vm.state.collectAsState()
    val pending by vm.pendingApprovals.collectAsState()
    val approvalsError by vm.approvalsError.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الأمان — الموافقات", "طلبات الموافقة المعلّقة لهذه الجلسة.")
        if (state.loading) LoadingRow()
        approvalsError?.let { ErrorCard(it, onRetry = { runtimeSessionId?.let { vm.refreshApprovals(it) } }) }
        if (runtimeSessionId == null) {
            GatedCard(
                titleAr = "لا توجد جلسة حية",
                bodyAr = "الموافقات المعلّقة مرتبطة بجلسة حية — افتح محادثة أولًا لعرضها والرد عليها.",
                actionAr = null
            )
        } else if (pending.isEmpty() && approvalsError == null) {
            EmptyState("لا توجد موافقات معلّقة.", "تحديث", onAction = { vm.refreshApprovals(runtimeSessionId) })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(pending) { approval ->
                Column(Modifier.fillMaxWidth().padding(Sp4)) {
                    Text(approval.summary ?: approval.kind ?: approval.requestId ?: "", style = MaterialTheme.typography.bodyLarge)
                    Text(approval.requestId ?: "—", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row {
                        Button(
                            onClick = { vm.respond(runtimeSessionId ?: "", approval.requestId, "approve") },
                            colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
                            modifier = Modifier.padding(end = Sp3)
                        ) { Text("موافقة") }
                        Button(onClick = { vm.respond(runtimeSessionId ?: "", approval.requestId, "deny") }) { Text("رفض") }
                    }
                }
            }
        }
    }
}

@Composable
fun P2PrivacyScreen(vm: SecuritySettingsViewModel, runtimeSessionId: String? = null) {
    // S-38: security.* prefix — schema fields, gated.
    P2SectionScreen("الأمان — الخصوصية", "إعدادات الخصوصية.", vm, runtimeSessionId)
}

@Composable
fun P2CheckpointsScreen(vm: SecuritySettingsViewModel, runtimeSessionId: String? = null) {
    // S-39: checkpoints.* prefix — schema fields, gated.
    P2SectionScreen("الأمان — نقاط الحفظ", "نقاط حفظ الجلسة.", vm, runtimeSessionId)
}

@Composable
fun P2BrowserScreen(vm: BrowserSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "المتصفح", "الملف والشبكة.",
        vm, runtimeSessionId,
        children = listOf("S-40" to "الملف", "S-41" to "الشبكة"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2BrowserProfileScreen(vm: BrowserSettingsViewModel, runtimeSessionId: String? = null) {
    // S-40: browser.use_real_profile — schema field, gated.
    P2SectionScreen("المتصفح — الملف", "استخدام ملف المتصفح الحقيقي.", vm, runtimeSessionId)
}

@Composable
fun P2BrowserNetworkScreen(vm: BrowserSettingsViewModel, runtimeSessionId: String? = null) {
    // S-41: browser.allow_private_urls, browser.auto_local_for_private_urls — gated.
    P2SectionScreen("المتصفح — الشبكة", "الروابط الخاصة والشبكة المحلية.", vm, runtimeSessionId)
}

@Composable
fun P2MemoryScreen(vm: MemorySettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "الذاكرة", "الدائمة والسياق.",
        vm, runtimeSessionId,
        children = listOf("S-42" to "الدائمة", "S-43" to "السياق"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2MemoryPersistentScreen(vm: MemorySettingsViewModel, runtimeSessionId: String? = null) {
    // S-42: memory.* prefix — schema fields, gated.
    P2SectionScreen("الذاكرة — الدائمة", "الذاكرة الدائمة.", vm, runtimeSessionId)
}

@Composable
fun P2MemoryContextScreen(vm: MemorySettingsViewModel, runtimeSessionId: String? = null) {
    // S-43: context.*, compression.*, auxiliary.compression.* — gated.
    P2SectionScreen("الذاكرة — السياق", "السياق والضغط.", vm, runtimeSessionId)
}

@Composable
fun P2VoiceScreen(vm: VoiceSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "الصوت", "المحادثة الصوتية والنسخ والنطق.",
        vm, runtimeSessionId,
        children = listOf("S-44" to "المحادثة الصوتية", "S-45" to "النسخ الصوتي", "S-46" to "النطق"),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2VoiceConversationScreen(vm: VoiceSettingsViewModel, runtimeSessionId: String? = null) {
    // S-44: voice.voice_chat_mode (setter exists, set denied for normal users),
    // voice.max_recording_seconds, voice.client_direct, voice.gpt_live.* — gated.
    P2SectionScreen("الصوت — المحادثة الصوتية", "وضع المحادثة الصوتية. الوضع الحي مسار Gemini منفصل.", vm, runtimeSessionId)
}

@Composable
fun P2VoiceTranscriptionScreen(vm: VoiceSettingsViewModel, runtimeSessionId: String? = null) {
    // S-45: stt.* prefix — gated.
    P2SectionScreen("الصوت — النسخ الصوتي", "إعدادات تحويل الكلام إلى نص.", vm, runtimeSessionId)
}

@Composable
fun P2VoiceSpeechScreen(vm: VoiceSettingsViewModel, runtimeSessionId: String? = null) {
    // S-46: voice.auto_tts, tts.* — gated.
    P2SectionScreen("الصوت — النطق", "النطق التلقائي وتحويل النص إلى كلام.", vm, runtimeSessionId)
}

@Composable
fun P2AdvancedScreen(vm: AdvancedSettingsViewModel, runtimeSessionId: String? = null, onOpenRef: (String) -> Unit = {}) {
    P2SectionScreen(
        "متقدم", "سطح المكتب والتشغيل والأدوات والطرفية والمخرجات.",
        vm, runtimeSessionId,
        children = listOf(
            "S-47" to "سطح المكتب", "S-48" to "التشغيل", "S-49" to "الأدوات",
            "S-50" to "الطرفية", "S-51" to "المخرجات"
        ),
        onOpenRef = onOpenRef
    )
}

@Composable
fun P2AdvancedDesktopScreen(vm: AdvancedSettingsViewModel, runtimeSessionId: String? = null) {
    // S-47: updates.* prefix — gated.
    P2SectionScreen("متقدم — سطح المكتب", "التحديثات وسطح المكتب.", vm, runtimeSessionId)
}

@Composable
fun P2AdvancedRuntimeScreen(vm: AdvancedSettingsViewModel, runtimeSessionId: String? = null) {
    // S-48: agent.max_turns, agent.api_max_retries, agent.service_tier — gated.
    P2SectionScreen("متقدم — التشغيل", "حدود الأدوار وإعادة المحاولة.", vm, runtimeSessionId)
}

@Composable
fun P2AdvancedToolsScreen(vm: AdvancedSettingsViewModel, runtimeSessionId: String? = null) {
    // S-49: toolsets + agent.tool_use_enforcement (gated rows) + tools.list (wired).
    val toolsets by vm.toolsets.collectAsState()
    val state by vm.state.collectAsState()
    androidx.compose.runtime.LaunchedEffect(Unit) { vm.refreshTools() }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("متقدم — الأدوات", "مجموعات الأدوات — القائمة من البوابة (tools.list).")
        Text(
            "toolsets و agent.tool_use_enforcement حقلان في سجل الإعدادات (GET /api/config، للمشرف فقط) — يُحفظان محليًا فقط لحساب عادي.",
            style = MaterialTheme.typography.bodySmall,
            color = GoldLight,
            modifier = Modifier.padding(Sp4)
        )
        if (state.loading && toolsets.isEmpty()) LoadingRow()
        if (toolsets.isEmpty() && !state.loading) {
            EmptyState("لا توجد مجموعات أدوات بعد — تحقّق من الاتصال ثم أعد المحاولة.", "تحديث", onAction = { vm.refreshTools() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(toolsets) { toolset ->
                Column(Modifier.fillMaxWidth().padding(Sp4)) {
                    Text(toolset.name, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        if (toolset.toolNames.isEmpty()) "لا توجد أدوات ظاهرة" else toolset.toolNames.joinToString("، "),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
fun P2AdvancedOutputsScreen(vm: AdvancedSettingsViewModel, runtimeSessionId: String? = null) {
    // S-51: tool_output.*, checkpoints.* — gated.
    P2SectionScreen("متقدم — المخرجات", "مخرجات الأدوات ونقاط الحفظ.", vm, runtimeSessionId)
}

// ── Views: About / Gateway / Keys / Notifications / Plugins / Sessions / Vault / Web-access ──

@Composable
fun P2AboutScreen(vm: AboutSettingsViewModel) {
    val localVersion by vm.localVersion.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("حول", "عن سيلينا.")
        Text(
            "نسخة التطبيق: ${localVersion ?: "— غير مسجلة بعد"}",
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier.padding(Sp4)
        )
        GatedCard(titleAr = "نسخة محلية فقط", bodyAr = vm.aboutNoteAr, actionAr = null)
    }
}

@Composable
fun P2GatewayScreen(vm: GatewaySettingsViewModel) {
    val connected by vm.connected.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("البوابة", "حالة الاتصال بالبوابة.")
        Text(
            "الاتصال: ${when (connected) { true -> "متصل"; false -> "غير متصل"; null -> "غير معروف بعد" }}",
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier.padding(Sp4)
        )
        GatedCard(
            titleAr = "إعدادات البوابة للمشرف فقط",
            bodyAr = "عنوان البوابة ووضع المصادقة يُقرآن من سجل الإعدادات (GET /api/config، للمشرف فقط) — لا توجد طريقة WS لهما لحساب عادي.",
            actionAr = null
        )
    }
}

@Composable
fun P2KeysScreen(vm: KeysSettingsViewModel, viewAr: String) {
    // S-14 (hub) / S-72 (مفاتيح الأدوات) / S-73 (مفاتيح الإعدادات).
    val localNote by vm.localNote.collectAsState()
    var draft by remember { mutableStateOf(localNote ?: "") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المفاتيح — $viewAr", "مفاتيح الأدوات والإعدادات.")
        GatedCard(titleAr = "لا تُعرض أي قيمة هنا", bodyAr = vm.gatedNoteAr, actionAr = null)
        Text(
            "ملاحظة محلية (لا تُرسل إلى الخادم):",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
        SimpleTextField(value = draft, onValueChange = { draft = it }, labelAr = "ملاحظة")
        Button(
            onClick = { vm.saveLocalNote(draft) },
            colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
            modifier = Modifier.padding(Sp4)
        ) { Text("حفظ الملاحظة محليًا") }
    }
}

@Composable
fun P2NotificationsScreen(vm: NotificationsSettingsViewModel) {
    // S-15/S-58/S-59: webapp client-local stores only — local toggles.
    val alerts by vm.alertsEnabled.collectAsState()
    val sounds by vm.soundsEnabled.collectAsState()
    val hapticsMuted by vm.hapticsMuted.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الإشعارات", "التنبيهات والأصوات — محلية على هذا الجهاز.")
        P2SwitchRow("التنبيهات", alerts ?: true) { vm.setAlerts(it) }
        P2SwitchRow("الأصوات", sounds ?: true) { vm.setSounds(it) }
        P2SwitchRow("كتم الاهتزاز", hapticsMuted ?: false) { vm.setHapticsMuted(it) }
        GatedCard(
            titleAr = "محلية فقط",
            bodyAr = "التنبيهات والأصوات والاهتزاز إعدادات جهاز في نسخة الويب أيضًا (مخازن محلية) — لا توجد طريقة WS لها.",
            actionAr = null
        )
    }
}

@Composable
private fun P2SwitchRow(labelAr: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(labelAr, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

@Composable
fun P2PluginsScreen(vm: PluginsSettingsViewModel, onOpenRef: (String) -> Unit = {}) {
    // S-16: plugins.manage list (list-only carve-out) / plugins.list fallback.
    val plugins by vm.plugins.collectAsState()
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الإضافات", "الإضافات المثبّتة — عرض فقط. التبديل والتثبيت للمشرف فقط.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (plugins.isEmpty() && !loading && error == null) {
            EmptyState("لا توجد إضافات مثبّتة.", "تحديث", onAction = { vm.refresh() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(plugins) { plugin ->
                NavRow(
                    titleAr = plugin.name,
                    subtitleAr = listOfNotNull(plugin.version, if (plugin.enabled) "مفعّلة" else "متوقفة", plugin.status).joinToString(" · "),
                    onClick = { vm.selectPlugin(plugin); onOpenRef("S-74") }
                )
            }
        }
    }
}

@Composable
fun P2PluginSettingsScreen(vm: PluginsSettingsViewModel) {
    // S-74: per-plugin settings page — read-only rows + honest gated state
    // (plugins.manage `settings` action is admin-only).
    val plugin by vm.selectedPlugin.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("إعدادات الإضافة", plugin?.name ?: "لم تُختر إضافة بعد.")
        if (plugin == null) {
            EmptyState("اختر إضافة من قائمة الإضافات أولًا.", null)
            return
        }
        Text("المفتاح: ${plugin!!.key}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Sp4))
        Text("النسخة: ${plugin!!.version ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
        Text("الحالة: ${plugin!!.status ?: if (plugin!!.enabled) "مفعّلة" else "متوقفة"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Sp4))
        plugin!!.description?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
        }
        GatedCard(
            titleAr = "التعديل للمشرف فقط",
            bodyAr = "حفظ إعدادات الإضافة يتم عبر plugins.manage settings — وهو إجراء للمشرف فقط (selena_isolation.py:616-640). تُعرض هنا بيانات القائمة فقط.",
            actionAr = null
        )
    }
}

@Composable
fun P2SessionsScreen(vm: SessionsSettingsViewModel, onOpenRef: (String) -> Unit = {}) {
    // S-18: session.list — claims-filtered server-side.
    val sessions by vm.sessions.collectAsState()
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الجلسات", "جلساتك فقط — الخادم يصفّي القائمة لمالكها.")
        NavRow(titleAr = "المؤرشفة", subtitleAr = "S-60 — الجلسات المؤرشفة", onClick = { onOpenRef("S-60") })
        NavRow(titleAr = "المجلد الافتراضي", subtitleAr = "S-61 — مجلد محلي فقط على أندرويد", onClick = { onOpenRef("S-61") })
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (sessions.isEmpty() && !loading && error == null) {
            EmptyState("لا توجد جلسات بعد.", "تحديث", onAction = { vm.refresh() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(sessions) { session ->
                NavRow(
                    titleAr = session.title ?: session.id,
                    subtitleAr = if (session.archived) "مؤرشفة" else null,
                    onClick = {}
                )
            }
        }
    }
}

@Composable
fun P2ArchivedSessionsScreen(vm: SessionsSettingsViewModel) {
    // S-60: archived subset of session.list (client-side filter on the
    // `archived` flag when the server sends it; otherwise the honest empty state).
    val sessions by vm.sessions.collectAsState()
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    val archived = sessions.filter { it.archived }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الجلسات — المؤرشفة", "الجلسات المؤرشفة من قائمة session.list.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (archived.isEmpty() && !loading && error == null) {
            EmptyState("لا توجد جلسات مؤرشفة — أو أن الخادم لم يرسل علامة الأرشفة في هذه القائمة.", "تحديث", onAction = { vm.refresh() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(archived) { session ->
                NavRow(titleAr = session.title ?: session.id, subtitleAr = "مؤرشفة", onClick = {})
            }
        }
    }
}

@Composable
fun P2DefaultFolderScreen(vm: SessionsSettingsViewModel) {
    // S-61: DefaultProjectDirSetting is a desktop host path — on Android a
    // local value only, never a server path.
    val folder by vm.defaultFolder.collectAsState()
    var draft by remember(folder) { mutableStateOf(folder ?: "") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الجلسات — المجلد الافتراضي", "مجلد المشاريع الافتراضي — قيمة محلية على أندرويد.")
        GatedCard(
            titleAr = "قيمة محلية فقط",
            bodyAr = "في نسخة الويب هذا مسار مضيف (سطح المكتب). على أندرويد لا يوجد مسار خادم مقابل — تُحفظ القيمة على الجهاز فقط ولا تُرسل.",
            actionAr = null
        )
        SimpleTextField(value = draft, onValueChange = { draft = it }, labelAr = "المجلد الافتراضي")
        Button(
            onClick = { vm.setDefaultFolder(draft) },
            colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
            modifier = Modifier.padding(Sp4)
        ) { Text("حفظ محليًا") }
    }
}

@Composable
fun P2VaultScreen(vm: VaultSettingsViewModel, onOpenRef: (String) -> Unit = {}) {
    // S-19: vault.list (metadata only) + vault.sources.
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الخزنة", "بيانات الدخول والمصادر — بيانات وصفية فقط، ولا تظهر أي قيمة سرية أبدًا.")
        NavRow(titleAr = "بيانات الدخول", subtitleAr = "S-62 — من vault.list", onClick = { onOpenRef("S-62") })
        NavRow(titleAr = "المصادر", subtitleAr = "S-63 — من vault.sources", onClick = { onOpenRef("S-63") })
        GatedCard(
            titleAr = "لا أسرار هنا أبدًا",
            bodyAr = "الخادم يرد ببيانات وصفية فقط (المعرّف والنوع والمصدر) — كلمات المرور لا تظهر في أي رد (methods_vault.py:45)، وهذا التطبيق يسقط أي حقل قيمة إن وصل.",
            actionAr = null
        )
    }
}

@Composable
fun P2VaultCredentialsScreen(vm: VaultSettingsViewModel) {
    // S-62: vault.list items — label/identifier shown, secret shown as mask.
    val items by vm.items.collectAsState()
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الخزنة — بيانات الدخول", "من vault.list — بيانات وصفية فقط.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (items.isEmpty() && !loading && error == null) {
            EmptyState("لا توجد بيانات دخول محفوظة.", "تحديث", onAction = { vm.refresh() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(items) { item ->
                Column(Modifier.fillMaxWidth().padding(Sp4)) {
                    Text(item.label ?: item.id, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        listOfNotNull(item.kind, item.identifier, item.origin, item.backend).joinToString(" · "),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text("القيمة: ${P2Settings.MASK}", style = MaterialTheme.typography.bodySmall, color = GoldLight)
                }
            }
        }
    }
}

@Composable
fun P2VaultSourcesScreen(vm: VaultSettingsViewModel) {
    // S-63: vault.sources — status rows + enable toggle (vault.source.set).
    val sources by vm.sources.collectAsState()
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الخزنة — المصادر", "مدراء كلمات المرور الخارجية وحالتها.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (sources.isEmpty() && !loading && error == null) {
            EmptyState("لا توجد مصادر — الخزنة المحلية فقط.", "تحديث", onAction = { vm.refresh() })
        }
        LazyColumn(Modifier.weight(1f)) {
            items(sources) { source ->
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(source.displayName ?: source.name, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            listOfNotNull(
                                if (source.enabled) "مفعّل" else "متوقف",
                                if (source.needsUnlock) "يحتاج فتح" else null,
                                if (source.unlocked) "مفتوح" else null,
                                if (!source.installed) "غير مثبّت" else null
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Switch(
                        checked = source.enabled,
                        onCheckedChange = { vm.setSourceEnabled(source.name, it) },
                        enabled = source.name != "local"
                    )
                }
            }
        }
    }
}

@Composable
fun P2WebAccessScreen(vm: WebAccessSettingsViewModel) {
    // S-20: webapp.* keys via GET /api/config (admin) — gated for normal users.
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوصول عبر الويب", "الوصول إلى سيلينا من المتصفح.")
        GatedCard(titleAr = "للمشرف فقط", bodyAr = vm.gatedNoteAr, actionAr = null)
    }
}

// ── Ref dispatcher (coordinator wires this into NavGraph) ──────────────────

@Composable
fun P2SettingsDestinationScreen(
    ref: String,
    repo: P2SettingsRepository,
    runtimeSessionId: String? = null,
    onOpenRef: (String) -> Unit = {}
) {
    val factory = remember(repo) { P2SettingsVmFactory(repo) }
    when (ref) {
        "S-01" -> { val vm: ModelSettingsViewModel = viewModel(factory = factory); P2ModelScreen(vm, runtimeSessionId, onOpenRef) }
        "S-02" -> { val vm: ChatSettingsViewModel = viewModel(factory = factory); P2ChatSectionScreen(vm, runtimeSessionId, onOpenRef) }
        "S-32" -> { val vm: ChatSettingsViewModel = viewModel(factory = factory); P2ChatBehaviourScreen(vm, runtimeSessionId) }
        "S-33" -> { val vm: ChatSettingsViewModel = viewModel(factory = factory); P2ChatAttachmentsScreen(vm, runtimeSessionId) }
        "S-03" -> { val vm: AppearanceSettingsViewModel = viewModel(factory = factory); P2AppearanceScreen(vm) }
        "S-04" -> { val vm: WorkspaceSettingsViewModel = viewModel(factory = factory); P2WorkspaceScreen(vm, runtimeSessionId, onOpenRef) }
        "S-34" -> { val vm: WorkspaceSettingsViewModel = viewModel(factory = factory); P2WorkspaceProjectsScreen(vm, runtimeSessionId) }
        "S-35", "S-50" -> P2TerminalScreen()
        "S-36" -> { val vm: WorkspaceSettingsViewModel = viewModel(factory = factory); P2WorkspaceFilesScreen(vm, runtimeSessionId) }
        "S-05" -> { val vm: SecuritySettingsViewModel = viewModel(factory = factory); P2SecurityScreen(vm, runtimeSessionId, onOpenRef) }
        "S-37" -> { val vm: SecuritySettingsViewModel = viewModel(factory = factory); P2ApprovalsScreen(vm, runtimeSessionId) }
        "S-38" -> { val vm: SecuritySettingsViewModel = viewModel(factory = factory); P2PrivacyScreen(vm, runtimeSessionId) }
        "S-39" -> { val vm: SecuritySettingsViewModel = viewModel(factory = factory); P2CheckpointsScreen(vm, runtimeSessionId) }
        "S-06" -> { val vm: BrowserSettingsViewModel = viewModel(factory = factory); P2BrowserScreen(vm, runtimeSessionId, onOpenRef) }
        "S-40" -> { val vm: BrowserSettingsViewModel = viewModel(factory = factory); P2BrowserProfileScreen(vm, runtimeSessionId) }
        "S-41" -> { val vm: BrowserSettingsViewModel = viewModel(factory = factory); P2BrowserNetworkScreen(vm, runtimeSessionId) }
        "S-07" -> { val vm: MemorySettingsViewModel = viewModel(factory = factory); P2MemoryScreen(vm, runtimeSessionId, onOpenRef) }
        "S-42" -> { val vm: MemorySettingsViewModel = viewModel(factory = factory); P2MemoryPersistentScreen(vm, runtimeSessionId) }
        "S-43" -> { val vm: MemorySettingsViewModel = viewModel(factory = factory); P2MemoryContextScreen(vm, runtimeSessionId) }
        "S-08" -> { val vm: VoiceSettingsViewModel = viewModel(factory = factory); P2VoiceScreen(vm, runtimeSessionId, onOpenRef) }
        "S-44" -> { val vm: VoiceSettingsViewModel = viewModel(factory = factory); P2VoiceConversationScreen(vm, runtimeSessionId) }
        "S-45" -> { val vm: VoiceSettingsViewModel = viewModel(factory = factory); P2VoiceTranscriptionScreen(vm, runtimeSessionId) }
        "S-46" -> { val vm: VoiceSettingsViewModel = viewModel(factory = factory); P2VoiceSpeechScreen(vm, runtimeSessionId) }
        "S-09" -> { val vm: AdvancedSettingsViewModel = viewModel(factory = factory); P2AdvancedScreen(vm, runtimeSessionId, onOpenRef) }
        "S-47" -> { val vm: AdvancedSettingsViewModel = viewModel(factory = factory); P2AdvancedDesktopScreen(vm, runtimeSessionId) }
        "S-48" -> { val vm: AdvancedSettingsViewModel = viewModel(factory = factory); P2AdvancedRuntimeScreen(vm, runtimeSessionId) }
        "S-49" -> { val vm: AdvancedSettingsViewModel = viewModel(factory = factory); P2AdvancedToolsScreen(vm, runtimeSessionId) }
        "S-51" -> { val vm: AdvancedSettingsViewModel = viewModel(factory = factory); P2AdvancedOutputsScreen(vm, runtimeSessionId) }
        "S-10" -> { val vm: AboutSettingsViewModel = viewModel(factory = factory); P2AboutScreen(vm) }
        "S-12" -> { val vm: GatewaySettingsViewModel = viewModel(factory = factory); P2GatewayScreen(vm) }
        "S-14" -> { val vm: KeysSettingsViewModel = viewModel(factory = factory); P2KeysScreen(vm, "المفاتيح") }
        "S-72" -> { val vm: KeysSettingsViewModel = viewModel(factory = factory); P2KeysScreen(vm, "مفاتيح الأدوات") }
        "S-73" -> { val vm: KeysSettingsViewModel = viewModel(factory = factory); P2KeysScreen(vm, "مفاتيح الإعدادات") }
        "S-15", "S-58", "S-59" -> { val vm: NotificationsSettingsViewModel = viewModel(factory = factory); P2NotificationsScreen(vm) }
        "S-16" -> { val vm: PluginsSettingsViewModel = viewModel(factory = factory); P2PluginsScreen(vm, onOpenRef) }
        "S-74" -> { val vm: PluginsSettingsViewModel = viewModel(factory = factory); P2PluginSettingsScreen(vm) }
        "S-18" -> { val vm: SessionsSettingsViewModel = viewModel(factory = factory); P2SessionsScreen(vm, onOpenRef) }
        "S-60" -> { val vm: SessionsSettingsViewModel = viewModel(factory = factory); P2ArchivedSessionsScreen(vm) }
        "S-61" -> { val vm: SessionsSettingsViewModel = viewModel(factory = factory); P2DefaultFolderScreen(vm) }
        "S-19" -> { val vm: VaultSettingsViewModel = viewModel(factory = factory); P2VaultScreen(vm, onOpenRef) }
        "S-62" -> { val vm: VaultSettingsViewModel = viewModel(factory = factory); P2VaultCredentialsScreen(vm) }
        "S-63" -> { val vm: VaultSettingsViewModel = viewModel(factory = factory); P2VaultSourcesScreen(vm) }
        "S-20" -> { val vm: WebAccessSettingsViewModel = viewModel(factory = factory); P2WebAccessScreen(vm) }
        "R-03" -> {
            // The settings index itself stays the existing SettingsScreen
            // (owned by the coordinator); this dispatcher covers the 46 P2 sub-pages.
            Column(Modifier.fillMaxSize()) {
                ScreenHeader("الإعدادات", "أقسام الإعدادات — افتح قسمًا من القائمة الرئيسية.")
                listOf(
                    "S-01" to "النموذج", "S-02" to "المحادثة", "S-03" to "المظهر",
                    "S-04" to "مساحة العمل", "S-05" to "الأمان", "S-06" to "المتصفح",
                    "S-07" to "الذاكرة", "S-08" to "الصوت", "S-09" to "متقدم",
                    "S-10" to "حول", "S-12" to "البوابة", "S-14" to "المفاتيح",
                    "S-15" to "الإشعارات", "S-16" to "الإضافات", "S-18" to "الجلسات",
                    "S-19" to "الخزنة", "S-20" to "الوصول عبر الويب"
                ).forEach { (r, label) -> NavRow(titleAr = label, subtitleAr = null, onClick = { onOpenRef(r) }) }
            }
        }
        else -> EmptyState("هذه الصفحة ليست ضمن شريحة إعدادات P2.", null)
    }
}
