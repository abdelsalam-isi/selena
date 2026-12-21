package com.selena.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
 * P2-directory screens — the WS-only slice (GAP-INVENTORY.md P2 rows).
 * Literal-copy style of the webapp as established by Screens.kt: the same
 * ScreenHeader / NavRow / GatedCard / EmptyState / ErrorCard / LoadingRow,
 * gold-on-dark, Arabic text, same layout/sizes/positions — no re-invention.
 * Every screen renders loading / empty / denied / error honestly; no row
 * or value is ever invented. Wiring into NavGraph is the coordinator's job
 * (NavGraph.kt is read-only for this slice).
 */

/** Shared renderer for a P2State: loading / data / empty / denied / failed. */
@Composable
private fun <T> P2StateContent(
    state: P2State<T>,
    emptyAr: String,
    onRetry: () -> Unit,
    content: @Composable (T) -> Unit
) {
    when (state) {
        is P2State.Loading -> LoadingRow()
        is P2State.Data -> {
            if (state.stale) {
                Text(
                    "نسخة محفوظة — التحديث فشل، تُعرض آخر قراءة.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = Sp4)
                )
            }
            content(state.items)
        }
        is P2State.Empty -> EmptyState(emptyAr, null)
        is P2State.Denied -> GatedCard(
            titleAr = "غير متاح لحسابك",
            bodyAr = "رفضت البوابة ${state.denial.method}: ${state.denial.reasonAr} — لا بيانات وهمية أبدًا.",
            actionAr = null
        )
        is P2State.Failed -> ErrorCard(state.error, onRetry = onRetry)
    }
}

// ------------------------------------------------------------ Capabilities (R-05, CAP-01..07)

@Composable
fun P2CapabilitiesScreen(vm: P2CapabilitiesViewModel, onOpenRef: (String) -> Unit) {
    val skills by vm.skills.collectAsState()
    val plugins by vm.plugins.collectAsState()
    val connectors by vm.connectors.collectAsState()
    val toolsets by vm.toolsets.collectAsState()
    val mcp by vm.mcpServers.collectAsState()
    val catalog by vm.catalog.collectAsState()
    val detail by vm.skillDetail.collectAsState()
    var tab by remember { mutableStateOf("skills") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("القدرات", "المهارات · الإضافات · الموصلات · مجموعات الأدوات — من البوابة مباشرة.")
        listOf("skills" to "المهارات", "plugins" to "الإضافات", "connectors" to "الموصلات", "toolsets" to "مجموعات الأدوات").forEach { (key, label) ->
            NavRow(titleAr = label, subtitleAr = if (tab == key) "التبويب الحالي" else null, onClick = { tab = key })
        }
        LazyColumn(Modifier.weight(1f)) {
            when (tab) {
                "skills" -> {
                    item {
                        P2StateContent(skills, "لا توجد مهارات مثبتة بعد.", onRetry = { vm.refreshSkills() }) { rows ->
                            Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.description, onClick = { vm.openSkillDetail(row.name) }) } }
                        }
                        NavRow(titleAr = "متصفح كتالوج المهارات", subtitleAr = "CAP-05 — تصفح الكتالوج كاملًا", onClick = { vm.browseCatalog(1) })
                    }
                    item {
                        P2StateContent(catalog, "الكتالوج فارغ.", onRetry = { vm.browseCatalog(1) }) { rows ->
                            Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.description, onClick = { vm.openSkillDetail(row.name) }) } }
                        }
                    }
                }
                "plugins" -> item {
                    P2StateContent(plugins, "لا توجد إضافات مثبتة.", onRetry = { vm.refreshPlugins() }) { rows ->
                        Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.description, onClick = {}) } }
                    }
                }
                "connectors" -> item {
                    P2StateContent(connectors, "لا توجد موصلات متصلة.", onRetry = { vm.refreshConnectors() }) { rows ->
                        Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.status ?: row.description, onClick = {}) } }
                    }
                    // CAP-07 — MCP servers live under mcp.servers.list, not connectors.list.
                    P2StateContent(mcp, "لا توجد خوادم MCP.", onRetry = { vm.refreshMcpServers() }) { rows ->
                        Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.transport, onClick = {}) } }
                    }
                }
                "toolsets" -> item {
                    P2StateContent(toolsets, "لا توجد مجموعات أدوات.", onRetry = { vm.refreshToolsets() }) { rows ->
                        Column { rows.forEach { row -> NavRow(titleAr = row.name, subtitleAr = row.description, onClick = {}) } }
                    }
                }
            }
        }
    }
    // CAP-06 skill detail dialog.
    detail?.let { info ->
        AlertDialog(
            onDismissRequest = { vm.closeSkillDetail() },
            title = { Text("تفاصيل المهارة", color = GoldLight) },
            text = {
                Text(
                    (info["description"] as? String) ?: (info["name"] as? String) ?: "لا توجد تفاصيل متاحة لهذه المهارة.",
                    style = MaterialTheme.typography.bodyMedium
                )
            },
            confirmButton = { TextButton(onClick = { vm.closeSkillDetail() }) { Text("فهمت", color = Gold) } }
        )
    }
}

// ------------------------------------------------------------ Agents (R-13, R-16, CC-05)

@Composable
fun P2AgentsScreen(vm: P2AgentsViewModel, sessionId: String, onOpenRef: (String) -> Unit) {
    val agents by vm.agents.collectAsState()
    val subagents by vm.subagents.collectAsState()
    val tree by vm.tree.collectAsState()
    val log by vm.agentLog.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوكلاء", "وكلاؤك الفرعيون فقط — شجرة التوليد وسجل الوكيل.")
        LazyColumn(Modifier.weight(1f)) {
            item { NavRow(titleAr = "شجرة التوليد", subtitleAr = "R-16 — من وكلاء هذه الجلسة", onClick = {}) }
            item {
                P2StateContent(subagents, "لا يوجد وكلاء فرعيون في هذه الجلسة.", onRetry = { vm.refreshSubagents(sessionId) }) { list ->
                    Column {
                        list.subagents.forEach { row ->
                            NavRow(titleAr = (row["name"] as? String) ?: (row["id"] as? String) ?: "وكيل فرعي", subtitleAr = row["status"] as? String, onClick = {})
                        }
                        if (tree.isNotEmpty()) {
                            Text("الشجرة: ${tree.size} جذر توليد.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = Sp4))
                        }
                    }
                }
            }
            item { NavRow(titleAr = "سجل الوكيل", subtitleAr = "CC-05 — أحداث هذه الجلسة", onClick = { vm.refreshAgentLog(sessionId) }) }
            item {
                P2StateContent(log, "لا توجد أحداث مسجلة بعد.", onRetry = { vm.refreshAgentLog(sessionId) }) { rows ->
                    Column { rows.forEach { row -> Text((row["type"] as? String) ?: "حدث", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4, vertical = Sp3)) } }
                }
            }
            item {
                P2StateContent(agents, "لا توجد عمليات وكيل جارية.", onRetry = { vm.refreshAgents() }) { rows ->
                    Column { rows.forEach { row -> NavRow(titleAr = row.label ?: row.id, subtitleAr = row.status, onClick = {}) } }
                }
            }
        }
    }
}

// ------------------------------------------------------------ Sessions (C-01, C-05, CC-01)

@Composable
fun P2SessionsScreen(vm: P2SessionsViewModel, onOpenChat: (String) -> Unit) {
    val sessions by vm.sessions.collectAsState()
    val detail by vm.detail.collectAsState()
    val selectedId by vm.selectedId.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("جلساتي", "جلساتك أنت فقط — القائمة مفلترة بحسابك على الخادم.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P2StateContent(sessions, "لا توجد جلسات بعد — ابدأ جلسة جديدة من المحادثة.", onRetry = { vm.refresh() }) { rows ->
                    Column {
                        rows.forEach { row ->
                            NavRow(titleAr = row.title ?: "جلسة", subtitleAr = row.id, onClick = { vm.openSession(row.id) })
                        }
                    }
                }
            }
            if (selectedId != null) {
                item {
                    Text("تفاصيل الجلسة", style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(start = Sp4, top = Sp4))
                    P2StateContent(detail, "هذه الجلسة بلا رسائل بعد.", onRetry = { vm.openSession(selectedId!!) }) { rows ->
                        Column { rows.forEach { row -> Text((row["text"] as? String) ?: (row["type"] as? String) ?: "", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4, vertical = Sp3)) } }
                    }
                    Spacer(Modifier.height(Sp3))
                    Button(onClick = { onOpenChat(selectedId!!) }, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black), modifier = Modifier.fillMaxWidth().padding(horizontal = Sp4)) {
                        Text("فتح في المحادثة")
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------ Session import (R-02, SI-01)

@Composable
fun P2SessionImportScreen(vm: P2SessionImportViewModel) {
    val foreign by vm.foreign.collectAsState()
    val isSuperAdmin by vm.isSuperAdmin.collectAsState()
    val progress by vm.importProgress.collectAsState()
    val result by vm.importResult.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("استيراد جلسة", "جلب بيانات جلسة من الخادم — لهذا المستخدم فقط.")
        if (!isSuperAdmin) {
            GatedCard(
                titleAr = "الاستيراد للمشرف فقط",
                bodyAr = "استيراد الجلسات الأجنبية (session.foreign.*) مقصور على المشرف — القائمة لا تُعرض لحسابك.",
                actionAr = null
            )
        } else {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    P2StateContent(foreign, "لا توجد جلسات أجنبية متاحة للاستيراد.", onRetry = { vm.refresh() }) { rows ->
                        Column {
                            rows.forEach { row ->
                                val id = (row["id"] as? String) ?: return@forEach
                                NavRow(titleAr = (row["title"] as? String) ?: id, subtitleAr = row["source"] as? String, onClick = { vm.import(id) })
                            }
                        }
                    }
                }
                if (progress != null) item { LoadingRow() }
                if (result != null) item {
                    Text("تم الاستيراد بنجاح.", style = MaterialTheme.typography.bodyMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
                }
            }
        }
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
    }
}

// ------------------------------------------------------------ Groups (R-21, G-01..G-05)

@Composable
fun P2GroupsScreen(vm: P2GroupsViewModel) {
    val groups by vm.groups.collectAsState()
    val isSuperAdmin by vm.isSuperAdmin.collectAsState()
    val selectedId by vm.selectedId.collectAsState()
    val detail by vm.groupDetail.collectAsState()
    var newGroupName by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المجموعات", "مجموعات البوتات.")
        if (!isSuperAdmin) {
            GatedCard(
                titleAr = "المجموعات مش متاحة لحسابك",
                bodyAr = "بوابة Hermes ترفض groups.list للمستخدم العادي. لا بيانات وهمية أبدًا.",
                actionAr = null
            )
        } else {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    P2StateContent(groups, "لا توجد مجموعات بعد.", onRetry = { vm.refresh() }) { rows ->
                        Column { rows.forEach { row -> NavRow(titleAr = row.name ?: row.id, subtitleAr = row.memberCount?.let { "$it عضو" }, onClick = { vm.openGroup(row.id) }) } }
                    }
                }
                if (selectedId != null) {
                    // G-02 detail · G-03 members · G-04 attachments · G-05 room settings — admin data only.
                    item {
                        Text("تفاصيل المجموعة", style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(start = Sp4, top = Sp4))
                        Text(
                            (detail?.get("name") as? String) ?: selectedId!!,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.padding(horizontal = Sp4)
                        )
                        NavRow(titleAr = "الأعضاء", subtitleAr = "G-03", onClick = {})
                        NavRow(titleAr = "المرفقات", subtitleAr = "G-04 — groups.attachment.*", onClick = {})
                        NavRow(titleAr = "إعدادات الغرفة", subtitleAr = "G-05", onClick = {})
                    }
                }
                item {
                    SimpleTextField(value = newGroupName, onValueChange = { newGroupName = it }, labelAr = "اسم المجموعة الجديدة", modifier = Modifier.padding(Sp4))
                    Button(
                        onClick = { if (newGroupName.isNotBlank()) { vm.createGroup(newGroupName); newGroupName = "" } },
                        colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
                        modifier = Modifier.fillMaxWidth().padding(horizontal = Sp4)
                    ) { Text("إنشاء مجموعة") }
                }
            }
        }
    }
}

// ------------------------------------------------------------ Bots directory (B-01..B-23)

@Composable
fun P2BotsScreen(vm: P2BotsViewModel, onOpenRef: (String) -> Unit) {
    val roster by vm.roster.collectAsState()
    val sections by vm.sections.collectAsState()
    val routines by vm.routines.collectAsState()
    val error by vm.error.collectAsState()
    var menuBot by remember { mutableStateOf<String?>(null) }
    var newBotName by remember { mutableStateOf("") }
    var showNewBot by remember { mutableStateOf(false) }
    var deleteBot by remember { mutableStateOf<String?>(null) }
    var mentionText by remember { mutableStateOf("") }
    val mentions by vm.mentions.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("البوتات", "محادثة واحدة لكل وكيل — قائمة البوتات مع مهام كل بوت المجدولة.")
        // B-23 "New…" toolbar menu — local menu into B-06 / B-07.
        NavRow(titleAr = "جديد…", subtitleAr = "بوت جديد · محادثة جماعية جديدة", onClick = { showNewBot = true })
        LazyColumn(Modifier.weight(1f)) {
            item {
                P2StateContent(roster, "مفيش بوتات بعد — أنشئ أول بوت", onRetry = { vm.refresh() }) { rows ->
                    Column {
                        // Sections are LOCAL-ONLY (no section RPC exists) — B-05/B-11/B-12.
                        sections.forEach { (section, sectionRows) ->
                            Text(section, style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(start = Sp4, top = Sp4))
                            sectionRows.forEach { bot ->
                                NavRow(titleAr = bot.displayName ?: bot.name, subtitleAr = bot.description ?: bot.model ?: "بوت", onClick = { menuBot = bot.name })
                            }
                        }
                        if (sections.isEmpty()) rows.forEach { bot ->
                            NavRow(titleAr = bot.displayName ?: bot.name, subtitleAr = bot.description ?: bot.model ?: "بوت", onClick = { menuBot = bot.name })
                        }
                    }
                }
            }
            // B-15 routine board (cron.manage) · B-16 Screen tab (read-only) · B-19 palette command.
            item { NavRow(titleAr = "مهام البوت المجدولة", subtitleAr = "B-15 — Routines عبر cron.manage", onClick = { vm.refreshRoutines() }) }
            item {
                P2StateContent(routines, "لا توجد مهام مجدولة.", onRetry = { vm.refreshRoutines() }) { _ ->
                    Text("تم تحميل مهام البوت المجدولة.", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                }
            }
            item { NavRow(titleAr = "تبويب الشاشة", subtitleAr = "B-16 — عرض فقط، بلا تحكم", onClick = { onOpenRef("C-02") }) }
            item { NavRow(titleAr = "محادثة جماعية جديدة", subtitleAr = "B-07 — للمشرف فقط", onClick = { onOpenRef("B-07") }) }
            item { NavRow(titleAr = "إدارة المجموعات", subtitleAr = "B-08 — للمشرف فقط", onClick = { onOpenRef("B-08") }) }
            // B-20 @ completions over the cached roster.
            item {
                SimpleTextField(value = mentionText, onValueChange = { mentionText = it; vm.updateMentions(it) }, labelAr = "اكتب @ لذكر بوت…", modifier = Modifier.padding(Sp4))
                mentions.forEach { bot -> NavRow(titleAr = "@${bot.displayName ?: bot.name}", subtitleAr = null, onClick = {}) }
            }
        }
        error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
    }
    // B-03/B-04 row menu (tap = right-click menu, long-press = same menu on touch).
    menuBot?.let { name ->
        AlertDialog(
            onDismissRequest = { menuBot = null },
            title = { Text(name, color = GoldLight) },
            text = { Text("قائمة البوت: تعديل الملف · نقل إلى قسم · حذف.", style = MaterialTheme.typography.bodyMedium) },
            confirmButton = {
                TextButton(onClick = { menuBot = null; deleteBot = name }) { Text("حذف…", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { menuBot = null }) { Text("إغلاق", color = Gold) } }
        )
    }
    // B-06 new bot dialog — profiles.create.
    if (showNewBot) {
        AlertDialog(
            onDismissRequest = { showNewBot = false },
            title = { Text("بوت جديد", color = GoldLight) },
            text = {
                Column {
                    SimpleTextField(value = newBotName, onValueChange = { newBotName = it }, labelAr = "اسم البوت")
                    Text("يُنشأ عبر profiles.create — بلا رموز ولا قنوات منسوخة افتراضيًا.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            confirmButton = {
                TextButton(onClick = { if (newBotName.isNotBlank()) { vm.createBot(newBotName, null); newBotName = ""; showNewBot = false } }) { Text("إنشاء", color = Gold) }
            },
            dismissButton = { TextButton(onClick = { showNewBot = false }) { Text("إلغاء", color = Gold) } }
        )
    }
    // B-10 confirm delete — NO profiles.delete RPC exists: honest state, never a fake delete.
    deleteBot?.let { name ->
        AlertDialog(
            onDismissRequest = { deleteBot = null },
            title = { Text("حذف $name؟", color = GoldLight) },
            text = { Text(vm.deleteBotError().hintAr, style = MaterialTheme.typography.bodyMedium) },
            confirmButton = { TextButton(onClick = { deleteBot = null }) { Text("فهمت", color = Gold) } },
            dismissButton = null
        )
    }
}

// ------------------------------------------------------------ Artifacts attach (R-08)

@Composable
fun P2ArtifactsAttachScreen(vm: P2ArtifactsViewModel, sessionId: String, onRequestPick: (String) -> Unit) {
    val result by vm.attachResult.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الأعمال", "إرفاق ملف أو صورة أو PDF — بايتات فقط، لا مسار مضيف.")
        Text(
            "الإرفاق يرسل بايتات الملف عبر file.attach / image.attach / pdf.attach. اختيار الملف يتم من منتقي النظام.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
        listOf("file" to "إرفاق ملف", "image" to "إرفاق صورة", "pdf" to "إرفاق PDF").forEach { (kind, label) ->
            NavRow(titleAr = label, subtitleAr = kind, onClick = { onRequestPick(kind) })
        }
        result?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = GoldLight, modifier = Modifier.padding(Sp4)) }
        error?.let { ErrorCard(it) }
        Spacer(Modifier.height(Sp3))
        Text(
            "ملاحظة: مسار المضيف مرفوض من الخادم — لا يُرسل إلا محتوى الملف نفسه.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = Sp4)
        )
    }
}

// ------------------------------------------------------------ Screen (C-02, B-16, B-17 — read-only)

@Composable
fun P2ScreenDisplayScreen(vm: P2ScreenViewModel) {
    val status by vm.status.collectAsState()
    val observe by vm.observe.collectAsState()
    val error by vm.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الشاشة", "شاهد شاشتك — الشاشة للجميع، ولا أحد يتحكم فيها.")
        GatedCard(
            titleAr = "عرض فقط — بلا تحكم",
            bodyAr = "التحكم في الشاشة مرفوض للجميع بما فيهم المشرف الأعلى (4031). القراءة فقط متاحة إن كان لحسابك شاشة مخصصة؛ وإلا تظهر هذه الحالة الصادقة.",
            actionAr = null
        )
        P2StateContent(status, "لا توجد حالة شاشة.", onRetry = { vm.refreshStatus() }) { _ ->
            Text("حالة الشاشة محمّلة من display.status.", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
        }
        NavRow(titleAr = "مشاهدة (تذكرة 30 ثانية)", subtitleAr = "display.observe — /api/display/ws", onClick = { vm.observe() })
        observe?.let {
            Text("تم إصدار تذكرة مشاهدة — تُفتح في عارض الشاشة.", style = MaterialTheme.typography.bodyMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
        }
        // B-17 pin Screen card — same binding gap: no fake pinned screen.
        GatedCard(
            titleAr = "تثبيت بطاقة الشاشة",
            bodyAr = "التثبيت ينتظر ربط الجلسة بالملف الشخصي؛ حتى ذلك الحين لا تُعرض بطاقة شاشة مثبّتة وهمية.",
            actionAr = null
        )
        error?.let { ErrorCard(it, onRetry = { vm.refreshStatus() }) }
    }
}

// ------------------------------------------------------------ Live Mode (C-03 — gated Gemini Live)

@Composable
fun P2LiveModeScreen(vm: P2LiveModeViewModel) {
    val freeLeft by vm.freeMinutesLeft.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوضع الحي", "صوت مباشر مع سيلينا — نفس الروبوت في المحادثة وفي الوضع الحي.")
        Text(
            "دقيقة مجانية واحدة لكل مستخدم ($freeLeft متبقية)، ثم يتوقف — وبعدها الاشتراك.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
        GatedCard(
            titleAr = "يحتاج اتصال",
            bodyAr = "الوضع الحي يعمل على الخادم (Gemini Live) ويحتاج اتصالاً بالإنترنت. لا توجد مكالمة وهمية هنا أبدًا — الزر يبدأ المكالمة الحقيقية فقط عند توفر الاتصال والرصيد.",
            actionAr = null
        )
    }
}

// ------------------------------------------------------------ Messaging pairing (M-02 — UNTRACED on WS)

@Composable
fun P2MessagingPairingScreen(vm: P2MessagingPairingViewModel) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("إقران المنصة", "ربط تيليجرام أو واتساب برمز QR.")
        GatedCard(
            titleAr = "الإقران بلا طريقة WS متتبَّعة",
            bodyAr = "لا توجد طريقة إقران في عقد البوابة (262 طريقة) — يوجد فقط حدث pairing.changed. تدفق QR في نسخة سطح المكتب REST فقط (/api/pairing و /api/messaging/telegram/onboarding/*). حتى يُتتبَّع المسار، لا يُعرض رمز QR وهمي.",
            actionAr = null
        )
    }
}
