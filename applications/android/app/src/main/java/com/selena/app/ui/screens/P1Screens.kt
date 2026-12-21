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
import androidx.compose.ui.unit.dp
import com.selena.app.data.P1Parsing
import com.selena.app.data.SelenaError
import com.selena.app.network.CronJob
import com.selena.app.network.MediaEntry
import com.selena.app.network.ProfileItem
import com.selena.app.network.WebhookSubscription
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
 * P1 screens — the 44 REST-exists rows (GAP-INVENTORY.md), literal-copy
 * style of the webapp: same structure (header + list + detail rows), gold
 * on dark, Arabic text. Every screen renders loading / data / empty /
 * typed error / admin-denied — never fake rows. Navigation wiring lives
 * with the coordinator (NavGraph.kt is read-only for this slice).
 */

@Composable
fun <T> P1StateBlock(
    state: P1State<T>,
    emptyAr: String,
    onRetry: () -> Unit,
    content: @Composable (T) -> Unit
) {
    if (state.loading && state.data == null) LoadingRow()
    if (state.adminDenied) {
        GatedCard(
            titleAr = "للمشرف الأعلى فقط",
            bodyAr = "هذه الصفحة للمشرف الأعلى — حسابك لا يملك هذه الصلاحية. لا بيانات وهمية أبدًا.",
            actionAr = null
        )
    }
    state.error?.let { ErrorCard(it, onRetry = onRetry) }
    val data = state.data
    if (data != null) {
        if (data is Collection<*> && data.isEmpty() && !state.loading && state.error == null) {
            EmptyState(emptyAr, null)
        } else {
            content(data)
        }
    } else if (!state.loading && state.error == null && !state.adminDenied) {
        EmptyState(emptyAr, null)
    }
}

@Composable
private fun SectionTitle(textAr: String) {
    Text(
        textAr,
        style = MaterialTheme.typography.titleMedium,
        color = GoldLight,
        modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
    )
}

@Composable
private fun GoldButton(textAr: String, onClick: () -> Unit, enabled: Boolean = true) {
    Button(
        onClick = onClick,
        enabled = enabled,
        colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black),
        modifier = Modifier.padding(horizontal = Sp4)
    ) { Text(textAr) }
}

// ── Usage / billing (R-19, S-11, S-66, S-67, CC-03) ───────────────────────

@Composable
fun P1UsageBillingScreen(vm: P1UsageBillingViewModel) {
    val usage by vm.usage.collectAsState()
    val analytics by vm.analytics.collectAsState()
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader("الاستهلاك", "الحصة اليومية والبنك — العداد ظاهر دائمًا في شريط التطبيق أيضًا.") }
        item {
            P1StateBlock(usage, "لا توجد قراءة محفوظة بعد — اسحب للتحديث.", onRetry = { vm.refresh() }) { cached ->
                Column(Modifier.fillMaxWidth()) {
                    Text(
                        "${cached.used ?: "—"} / ${cached.dailyBudget ?: 300_000}",
                        style = MaterialTheme.typography.displaySmall,
                        color = GoldLight,
                        modifier = Modifier.padding(Sp4)
                    )
                    Text(
                        "البنك المتبقي: ${cached.bankRemaining ?: "—"} · الباقة: ${cached.planLabel ?: "—"}",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(horizontal = Sp4)
                    )
                    Text(
                        "آخر قراءة حية: ${cached.fetchedAt} — الهاتف لا يخترع حصة.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(Sp4)
                    )
                }
            }
        }
        item { SectionTitle("الاستخدام حسب النموذج (آخر 30 يومًا — صفوفك أنت فقط)") }
        item {
            P1StateBlock(analytics, "لا توجد بيانات استخدام بعد.", onRetry = { vm.refresh() }) { resp ->
                Column(Modifier.fillMaxWidth()) {
                    resp.totals?.let { t ->
                        Text(
                            "جلسات: ${t.totalSessions ?: "—"} · دخل: ${P1Parsing.formatTokens(t.totalInput)} · خرج: ${P1Parsing.formatTokens(t.totalOutput)}",
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.padding(horizontal = Sp4, vertical = Sp3)
                        )
                    }
                    (resp.models ?: emptyList()).forEach { row ->
                        NavRow(
                            titleAr = row.model ?: "نموذج",
                            subtitleAr = "${row.displayProvider() ?: ""} · ${P1Parsing.formatTokens(row.totalTokens())} رمز · ${row.sessions ?: 0} جلسة",
                            onClick = {}
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun P1BillingPlansScreen(vm: P1UsageBillingViewModel) {
    val usage by vm.usage.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الفوترة — الباقات", "خطتك الحالية من قراءة الاستهلاك الحية.")
        P1StateBlock(usage, "لا توجد قراءة محفوظة بعد.", onRetry = { vm.refresh() }) { cached ->
            Column(Modifier.fillMaxWidth()) {
                Text(
                    "الباقة الحالية: ${cached.planLabel ?: "—"}",
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(Sp4)
                )
                Text(
                    "الحصة اليومية: ${P1Parsing.formatTokens(cached.dailyBudget)} · البنك المتبقي: ${P1Parsing.formatTokens(cached.bankRemaining)}",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = Sp4)
                )
            }
        }
        GatedCard(
            titleAr = "تغيير الباقة من الاشتراك",
            bodyAr = "لا توجد واجهة REST لقائمة الباقات أو تغييرها — قراءة الخطة الحالية فقط هي المتاحة عبر الاستهلاك. الاشتراك يتم من صفحة الباقات في الويب.",
            actionAr = null
        )
    }
}

// ── Media / files (R-09, R-10, C-08, MD-01) ───────────────────────────────

@Composable
fun P1MediaScreen(vm: P1MediaFilesViewModel, onDownload: (String) -> Unit) {
    val media by vm.media.collectAsState()
    val selected by vm.selected.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوسائط", "وسائطك أنت فقط — ملفات الجلسات والملفات التي أرسلها الوكيل لك.")
        selected?.let { entry ->
            P1MediaPreview(entry, onClose = { vm.select(null) }, onDownload = onDownload)
        }
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(media, "لا توجد وسائط محفوظة بعد.", onRetry = { vm.refresh() }) { entries ->
                    Column(Modifier.fillMaxWidth()) {
                        entries.forEach { entry ->
                            NavRow(
                                titleAr = entry.displayName(),
                                subtitleAr = "${entry.kind ?: entry.mimeType ?: "ملف"} · ${P1Parsing.formatBytes(entry.size)} · ${entry.source ?: ""}",
                                onClick = { vm.select(entry) }
                            )
                        }
                    }
                }
            }
        }
    }
}

/** MD-01 — media preview overlay: metadata + download, never a fake image. */
@Composable
fun P1MediaPreview(entry: MediaEntry, onClose: () -> Unit, onDownload: (String) -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(Sp4)
    ) {
        Text(entry.displayName(), style = MaterialTheme.typography.titleMedium, color = GoldLight)
        Spacer(Modifier.height(Sp3))
        Text("النوع: ${entry.kind ?: entry.mimeType ?: "—"}", style = MaterialTheme.typography.bodyMedium)
        Text("الحجم: ${P1Parsing.formatBytes(entry.size)}", style = MaterialTheme.typography.bodyMedium)
        Text("المصدر: ${entry.source ?: "—"}", style = MaterialTheme.typography.bodyMedium)
        Text("المسار: ${entry.path ?: "—"}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(Sp3))
        Row {
            entry.path?.let { path ->
                GoldButton("تنزيل", onClick = { onDownload(path) })
            }
            TextButton(onClick = onClose) { Text("إغلاق", color = GoldLight) }
        }
    }
}

@Composable
fun P1FilesScreen(vm: P1MediaFilesViewModel, onDownload: (String) -> Unit) {
    val files by vm.files.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الملفات", "ملفات مساحة العمل — مقيّدة بمجلدك، والتنزيل مقيّد بمسارك.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(files, "لا توجد ملفات بعد.", onRetry = { vm.refresh() }) { entries ->
                    Column(Modifier.fillMaxWidth()) {
                        entries.forEach { entry ->
                            NavRow(
                                titleAr = entry.name ?: entry.path ?: "ملف",
                                subtitleAr = if (entry.isDirectory == true) "مجلد" else P1Parsing.formatBytes(entry.size),
                                onClick = {
                                    if (entry.isDirectory != true && entry.path != null) onDownload(entry.path)
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

/** C-08 — file sidebar / session files: only files delivered in this session. */
@Composable
fun P1FileSidebarScreen(vm: P1MediaFilesViewModel, sessionId: String, onDownload: (String) -> Unit) {
    val media by vm.media.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("ملفات الجلسة", "الملفات التي سلّمها الوكيل في هذه المحادثة فقط.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(media, "لا توجد ملفات في هذه الجلسة بعد.", onRetry = { vm.refreshSessionFiles(sessionId) }) { entries ->
                    Column(Modifier.fillMaxWidth()) {
                        entries.forEach { entry ->
                            NavRow(
                                titleAr = entry.displayName(),
                                subtitleAr = "${entry.kind ?: ""} · ${P1Parsing.formatBytes(entry.size)}",
                                onClick = { entry.path?.let { onDownload(it) } }
                            )
                        }
                    }
                }
            }
        }
    }
}

// ── Command Center (R-04, CC-02, CC-03, CC-04, CC-06, CC-07, CC-08) ──────

@Composable
fun P1CommandCenterScreen(vm: P1CommandCenterViewModel, onOpenRef: (String) -> Unit) {
    val status by vm.status.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("مركز الأوامر", "الجلسات · النظام · الاستخدام · الصيانة (مشرف أعلى فقط) · سجل الوكيل · سجل الأخطاء · سجل البوابة · سجل سطح المكتب.")
        P1StateBlock(status, "تعذّرت قراءة الحالة.", onRetry = { vm.refresh() }) { s ->
            Column(Modifier.fillMaxWidth()) {
                Text(
                    "البوابة: ${if (s.gatewayRunning == true) "تعمل" else "متوقفة"} · ${s.gatewayState ?: ""}",
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(Sp4)
                )
                Text(
                    "الإصدار: ${s.version ?: "—"} · الجلسات النشطة: ${s.activeSessions ?: "—"} · الوكلاء النشطون: ${s.activeAgents ?: "—"} · الحالة العامة: ${s.overall ?: "—"}",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = Sp4)
                )
            }
        }
        LazyColumn(Modifier.weight(1f)) {
            item {
                NavRow(titleAr = "النظام", subtitleAr = "CC-02 — حالة النظام", onClick = { onOpenRef("CC-02") })
                NavRow(titleAr = "الاستخدام", subtitleAr = "CC-03 — صفوفك أنت فقط", onClick = { onOpenRef("CC-03") })
                NavRow(titleAr = "الصيانة", subtitleAr = "CC-04 — مشرف أعلى فقط", onClick = { onOpenRef("CC-04") })
                NavRow(titleAr = "سجل الأخطاء", subtitleAr = "CC-06 — errors.log", onClick = { onOpenRef("CC-06") })
                NavRow(titleAr = "سجل البوابة", subtitleAr = "CC-07 — gateway.log", onClick = { onOpenRef("CC-07") })
                NavRow(titleAr = "سجل سطح المكتب", subtitleAr = "CC-08 — desktop.log", onClick = { onOpenRef("CC-08") })
            }
        }
    }
}

@Composable
fun P1LogsScreen(vm: P1CommandCenterViewModel, file: String) {
    val logs by vm.logs.collectAsState()
    var query by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(
            when (file) {
                "errors" -> "سجل الأخطاء"
                "gateway" -> "سجل البوابة"
                "desktop" -> "سجل سطح المكتب"
                else -> "السجل"
            },
            "آخر 100 سطر من $file.log — بحث نصي داخلها."
        )
        SimpleTextField(value = query, onValueChange = { query = it }, labelAr = "بحث داخل السجل")
        Spacer(Modifier.height(Sp3))
        GoldButton("بحث", onClick = { vm.loadLogs(file, query.ifBlank { null }) })
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(logs, "السجل فارغ.", onRetry = { vm.loadLogs(file) }) { resp ->
                    Column(Modifier.fillMaxWidth().padding(Sp4)) {
                        (resp.lines ?: emptyList()).forEach { line ->
                            Text(line, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

/** CC-04 — maintenance: superadmin-only; no dedicated maintenance READ
 *  endpoint exists, so the screen shows live status + that honest note
 *  instead of inventing maintenance rows. */
@Composable
fun P1MaintenanceScreen(vm: P1CommandCenterViewModel) {
    val isSuperAdmin by vm.isSuperAdmin.collectAsState(initial = false)
    val status by vm.status.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الصيانة", "عمليات الصيانة — مشرف أعلى فقط.")
        if (!isSuperAdmin) {
            GatedCard(
                titleAr = "للمشرف الأعلى فقط",
                bodyAr = "الصيانة للمشرف الأعلى — حسابك لا يملك هذه الصلاحية.",
                actionAr = null
            )
            return
        }
        P1StateBlock(status, "تعذّرت قراءة الحالة.", onRetry = { vm.refresh() }) { s ->
            Column(Modifier.fillMaxWidth()) {
                Text("البوابة: ${if (s.gatewayRunning == true) "تعمل" else "متوقفة"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Sp4))
                Text("نبض البوابة متأخر: ${s.gatewayHeartbeatStaleS?.let { "$it ث" } ?: "لا"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("قابلة للإيقاف الآمن: ${if (s.gatewayDrainable == true) "نعم" else "لا"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
            }
        }
        GatedCard(
            titleAr = "لا توجد صفحة صيانة للقراءة",
            bodyAr = "عمليات الصيانة (فحص/نسخ احتياطي/استيراد) إجراءات تُطلق من الويب، لا صفحة قراءة لها واجهة REST. لا تُعرض إجراءات مدمرة هنا.",
            actionAr = null
        )
    }
}

// ── Cron + Blueprints + Leaderboard (R-11, R-15, CR-01, R-18) ─────────────

@Composable
fun P1CronScreen(vm: P1CronLeaderboardViewModel, onOpenJob: (String) -> Unit) {
    val jobs by vm.jobs.collectAsState()
    val blueprints by vm.blueprints.collectAsState()
    var showCreate by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المهام المجدولة", "مهامك أنت فقط — مهام المشغّل لا تظهر لك.")
        GoldButton("مهمة جديدة", onClick = { showCreate = true })
        if (showCreate) P1CronCreateDialog(vm, onClose = { showCreate = false })
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(jobs, "مفيش مهام بعد — أنشئ واحدة.", onRetry = { vm.refresh() }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { job ->
                            NavRow(
                                titleAr = job.displayName(),
                                subtitleAr = "${job.scheduleDisplay ?: job.schedule ?: ""} · ${P1Parsing.cronStateAr(job.state, job.enabled)}",
                                onClick = { job.resolvedId()?.let { onOpenJob(it) } }
                            )
                        }
                    }
                }
            }
            item { SectionTitle("المخططات") }
            item {
                P1StateBlock(blueprints, "لا توجد مخططات.", onRetry = { vm.refresh() }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { bp ->
                            NavRow(
                                titleAr = bp.displayTitle(),
                                subtitleAr = bp.description ?: bp.resolvedKey(),
                                onClick = {}
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun P1CronCreateDialog(vm: P1CronLeaderboardViewModel, onClose: () -> Unit) {
    var prompt by remember { mutableStateOf("") }
    var schedule by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var done by remember { mutableStateOf<Boolean?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("مهمة جديدة") },
        text = {
            Column {
                SimpleTextField(value = prompt, onValueChange = { prompt = it }, labelAr = "ماذا تفعل المهمة؟")
                SimpleTextField(value = schedule, onValueChange = { schedule = it }, labelAr = "الجدولة (مثال: 0 9 * * *)")
                SimpleTextField(value = name, onValueChange = { name = it }, labelAr = "الاسم (اختياري)")
                Text("للمستخدم العادي: مهمة وكيل بالنص فقط، التسليم محلي، كل 60 دقيقة على الأقل، 10 مهام كحد أقصى — يفرضها الخادم.", style = MaterialTheme.typography.bodySmall)
                done?.let { ok ->
                    Text(if (ok) "أُنشئت المهمة." else "تعذّر الإنشاء — تحقق من الجدولة ثم أعد المحاولة.", style = MaterialTheme.typography.bodyMedium, color = GoldLight)
                }
            }
        },
        confirmButton = {
            Button(onClick = {
                vm.createJob(prompt, schedule, name.ifBlank { null }) { ok ->
                    done = ok
                    if (ok) onClose()
                }
            }, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)) { Text("إنشاء") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("إلغاء", color = GoldLight) } }
    )
}

@Composable
fun P1CronDetailScreen(vm: P1CronLeaderboardViewModel, jobId: String) {
    val detail by vm.jobDetail.collectAsState()
    val runs by vm.runs.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("تفاصيل تشغيل مهمة", "التحكم في التشغيل + سجل التشغيلات.")
        P1StateBlock(detail, "تعذّرت قراءة المهمة.", onRetry = { vm.openJob(jobId) }) { job: CronJob ->
            Column(Modifier.fillMaxWidth()) {
                Text(job.displayName(), style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
                Text("الجدولة: ${job.scheduleDisplay ?: job.schedule ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("الحالة: ${P1Parsing.cronStateAr(job.state, job.enabled)}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("التسليم: ${job.deliver ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                job.prompt?.let { Text("المهمة: $it", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Sp4)) }
                Row {
                    GoldButton("إيقاف مؤقت", onClick = { job.resolvedId()?.let { vm.pause(it) } })
                    GoldButton("استئناف", onClick = { job.resolvedId()?.let { vm.resume(it) } })
                }
                Row {
                    GoldButton("تشغيل الآن", onClick = { job.resolvedId()?.let { vm.trigger(it) } })
                    GoldButton("حذف", onClick = { job.resolvedId()?.let { vm.delete(it) {} } })
                }
            }
        }
        SectionTitle("التشغيلات")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(runs, "لا توجد تشغيلات بعد.", onRetry = { vm.openJob(jobId) }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { run ->
                            NavRow(
                                titleAr = run.title ?: run.status ?: "تشغيل",
                                subtitleAr = run.preview ?: run.error ?: "",
                                onClick = {}
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun P1LeaderboardScreen(vm: P1CronLeaderboardViewModel) {
    val board by vm.leaderboard.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المتصدرون", "ترتيب الاستخدام حسب النموذج — صفوفك أنت فقط.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(board, "لا توجد بيانات ترتيب بعد.", onRetry = { vm.refresh() }) { resp ->
                    Column(Modifier.fillMaxWidth()) {
                        (resp.models ?: emptyList()).forEachIndexed { i, row ->
                            NavRow(
                                titleAr = "${i + 1}. ${row.model ?: "نموذج"}",
                                subtitleAr = "${row.displayProvider() ?: ""} · ${P1Parsing.formatTokens(row.totalTokens())} رمز · ${row.sessions ?: 0} جلسة",
                                onClick = {}
                            )
                        }
                    }
                }
            }
        }
    }
}

// ── Messaging + Webhooks (R-06, M-01, R-07, W-01, W-02) ───────────────────

@Composable
fun P1MessagingScreen(vm: P1MessagingWebhooksViewModel, onOpenPlatform: (String) -> Unit) {
    val platforms by vm.platforms.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المراسلة", "قنوات المراسلة — المنصات والربط.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(platforms, "لا توجد منصات.", onRetry = { vm.refresh() }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { p ->
                            NavRow(
                                titleAr = p.name ?: p.id ?: "منصة",
                                subtitleAr = "${if (p.enabled == true) "مفعّلة" else "متوقفة"} · ${if (p.configured == true) "مربوطة" else "غير مربوطة"} · ${p.state ?: ""}",
                                onClick = { p.id?.let { onOpenPlatform(it) } }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun P1MessagingPlatformScreen(vm: P1MessagingWebhooksViewModel, platformId: String) {
    val detail by vm.platformDetail.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("تفاصيل المنصة", "حالة المنصة وقناتها الرئيسية.")
        P1StateBlock(detail, "تعذّرت قراءة المنصة.", onRetry = { vm.openPlatform(platformId) }) { p ->
            Column(Modifier.fillMaxWidth()) {
                Text(p.name ?: p.id ?: "منصة", style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
                Text(p.description ?: "", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("الحالة: ${p.state ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("مفعّلة: ${if (p.enabled == true) "نعم" else "لا"} · مربوطة: ${if (p.configured == true) "نعم" else "لا"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                p.errorMessage?.let { Text("خطأ: $it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(Sp4)) }
            }
        }
        GatedCard(
            titleAr = "الربط يتم من الخادم",
            bodyAr = "ربط منصة جديدة (QR/إقران) يحتاج تدفق الخادم — هذه الصفحة تعرض الحالة فقط، ولا تخترع ربطًا.",
            actionAr = null
        )
    }
}

@Composable
fun P1WebhooksScreen(vm: P1MessagingWebhooksViewModel, onOpenWebhook: (String) -> Unit) {
    val webhooks by vm.webhooks.collectAsState()
    var showCreate by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الويبهوك", "اشتراكات الويبهوك — للمشرف الأعلى فقط.")
        GoldButton("ويبهوك جديد", onClick = { showCreate = true })
        if (showCreate) P1WebhookCreateDialog(vm, onClose = { showCreate = false })
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(webhooks, "لا توجد ويبهوكات بعد.", onRetry = { vm.refresh() }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { wh ->
                            NavRow(
                                titleAr = wh.name ?: "ويبهوك",
                                subtitleAr = "${if (wh.enabled == true) "مفعّل" else "متوقف"} · ${wh.deliver ?: ""} · ${wh.url ?: ""}",
                                onClick = { wh.name?.let { onOpenWebhook(it) } }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun P1WebhookCreateDialog(vm: P1MessagingWebhooksViewModel, onClose: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var createdSecret by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("ويبهوك جديد") },
        text = {
            Column {
                SimpleTextField(value = name, onValueChange = { name = it }, labelAr = "الاسم (أحرف صغيرة وشرطات)")
                SimpleTextField(value = description, onValueChange = { description = it }, labelAr = "الوصف (اختياري)")
                Text("التسليم الافتراضي: log. التعديل غير مبني على الخادم — الإنشاء والحذف والتفعيل فقط.", style = MaterialTheme.typography.bodySmall)
                createdSecret?.let { Text("السر (يظهر مرة واحدة): $it", style = MaterialTheme.typography.bodyMedium, color = GoldLight) }
            }
        },
        confirmButton = {
            Button(onClick = {
                vm.createWebhook(
                    com.selena.app.network.WebhookCreate(name = name.trim().lowercase(), description = description.ifBlank { null })
                ) { sub ->
                    createdSecret = sub?.secret
                    if (sub != null) onClose()
                }
            }, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)) { Text("إنشاء") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("إلغاء", color = GoldLight) } }
    )
}

/** W-01 — detail is derived from the list (no GET /api/webhooks/{name} exists). */
@Composable
fun P1WebhookDetailScreen(vm: P1MessagingWebhooksViewModel, name: String) {
    val webhooks by vm.webhooks.collectAsState()
    val wh: WebhookSubscription? = webhooks.data?.firstOrNull { it.name == name }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("تفاصيل الويبهوك", name)
        if (webhooks.loading && wh == null) LoadingRow()
        webhooks.error?.let { ErrorCard(it, onRetry = { vm.refresh() }) }
        if (wh == null && !webhooks.loading) {
            EmptyState("هذا الويبهوك غير موجود.", null)
            return
        }
        wh?.let {
            Column(Modifier.fillMaxWidth()) {
                Text(it.name ?: "", style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
                Text(it.description ?: "", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("الرابط: ${it.url ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("التسليم: ${it.deliver ?: "—"} · الأحداث: ${it.events?.joinToString() ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Text("السر مضبوط: ${if (it.secretSet == true) "نعم" else "لا"} · أُنشئ: ${it.createdAt ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                Row {
                    GoldButton(if (it.enabled == true) "إيقاف" else "تفعيل", onClick = {
                        it.name?.let { n -> vm.setWebhookEnabled(n, it.enabled != true) }
                    })
                    GoldButton("حذف", onClick = { it.name?.let { n -> vm.deleteWebhook(n) {} } })
                }
            }
        }
        GatedCard(
            titleAr = "التعديل غير مبني",
            bodyAr = "لا توجد واجهة تعديل ويبهوك على الخادم — احذف الاشتراك وأنشئ واحدًا جديدًا بدلًا منه.",
            actionAr = null
        )
    }
}

// ── Profiles + Starmap + Projects (R-12, P-01..P-03, R-14, SM-01..03, R-17)

@Composable
fun P1ProfilesScreen(vm: P1ProfilesStarmapProjectsViewModel) {
    val profiles by vm.profiles.collectAsState()
    var showCreate by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<ProfileItem?>(null) }
    var deleteTarget by remember { mutableStateOf<ProfileItem?>(null) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الملفات الشخصية", "ملفات الوكلاء — إنشاء / إعادة تسمية / حذف. للمشرف الأعلى فقط.")
        GoldButton("إنشاء ملف شخصي", onClick = { showCreate = true })
        if (showCreate) P1ProfileCreateDialog(vm, onClose = { showCreate = false })
        renameTarget?.let { p ->
            P1ProfileRenameDialog(vm, p, onClose = { renameTarget = null })
        }
        deleteTarget?.let { p ->
            AlertDialog(
                onDismissRequest = { deleteTarget = null },
                title = { Text("حذف الملف الشخصي؟") },
                text = { Text("سيُحذف «${p.displayTitle()}» نهائيًا. هذا إجراء مدمر على الخادم.") },
                confirmButton = {
                    Button(onClick = {
                        p.name?.let { vm.deleteProfile(it) {} }
                        deleteTarget = null
                    }, colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)) { Text("حذف") }
                },
                dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("إلغاء", color = GoldLight) } }
            )
        }
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(profiles, "لا توجد ملفات شخصية.", onRetry = { vm.refresh() }) { list ->
                    Column(Modifier.fillMaxWidth()) {
                        list.forEach { p ->
                            NavRow(
                                titleAr = p.displayTitle(),
                                subtitleAr = "${p.model ?: ""} · ${p.provider ?: ""} · ${p.skillCount ?: 0} مهارة",
                                onClick = {}
                            )
                            Row {
                                GoldButton("إعادة تسمية", onClick = { renameTarget = p })
                                GoldButton("حذف", onClick = { deleteTarget = p })
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun P1ProfileCreateDialog(vm: P1ProfilesStarmapProjectsViewModel, onClose: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var failed by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("إنشاء ملف شخصي") },
        text = {
            Column {
                SimpleTextField(value = name, onValueChange = { name = it }, labelAr = "الاسم")
                SimpleTextField(value = description, onValueChange = { description = it }, labelAr = "الوصف (اختياري)")
                Text("ملاحظة: الإنشاء عيب معروف على الخادم — تُعرض النتيجة الحقيقية، ولا يُعرض نجاح وهمي.", style = MaterialTheme.typography.bodySmall)
                if (failed) Text("تعذّر الإنشاء — أعد المحاولة أو أنشئه من الويب.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            Button(onClick = {
                vm.createProfile(
                    com.selena.app.network.ProfileCreate(name = name.trim(), description = description.ifBlank { null })
                ) { created ->
                    failed = created == null
                    if (created != null) onClose()
                }
            }, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)) { Text("إنشاء") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("إلغاء", color = GoldLight) } }
    )
}

@Composable
fun P1ProfileRenameDialog(vm: P1ProfilesStarmapProjectsViewModel, profile: ProfileItem, onClose: () -> Unit) {
    var newName by remember { mutableStateOf(profile.displayTitle()) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("إعادة تسمية") },
        text = { SimpleTextField(value = newName, onValueChange = { newName = it }, labelAr = "الاسم الجديد") },
        confirmButton = {
            Button(onClick = {
                profile.name?.let { vm.renameProfile(it, newName.trim()) {} }
                onClose()
            }, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)) { Text("حفظ") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("إلغاء", color = GoldLight) } }
    )
}

@Composable
fun P1StarmapScreen(vm: P1ProfilesStarmapProjectsViewModel) {
    val memory by vm.memory.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("خريطة الذاكرة", "خريطة المالك فقط — حتى يصل العزل لكل مستخدم.")
        P1StateBlock(memory, "تعذّرت قراءة حالة الذاكرة.", onRetry = { vm.refresh() }) { m ->
            Column(Modifier.fillMaxWidth()) {
                Text("المزود النشط: ${m.active?.ifBlank { "مدمج" } ?: "مدمج"}", style = MaterialTheme.typography.titleMedium, color = GoldLight, modifier = Modifier.padding(Sp4))
                m.builtinFiles?.forEach { (key, size) ->
                    Text("$key: ${P1Parsing.formatBytes(size)}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                }
            }
        }
        SectionTitle("الخط الزمني (SM-01)")
        GatedCard(
            titleAr = "الخط الزمني بلا واجهة قراءة",
            bodyAr = "واجهة الذاكرة تُرجع حالة المزود فقط — لا توجد واجهة عقد/خط زمني متتبعة. لا تُرسم عقد مخترعة.",
            actionAr = null
        )
        SectionTitle("تفاصيل عقدة (SM-02)")
        GatedCard(
            titleAr = "قائمة العقد غير متاحة",
            bodyAr = "SM-02 محظورة: لم تُرَ قائمة عقد حية بعد، ولم يُتتبع مسار عقد. تُعرض الحالة الصادقة فقط.",
            actionAr = null
        )
        SectionTitle("مشاركة (SM-03)")
        GatedCard(
            titleAr = "المشاركة بلا واجهة",
            bodyAr = "لا توجد واجهة مشاركة للخريطة — المشاركة من الويب فقط حتى تُبنى.",
            actionAr = null
        )
    }
}

@Composable
fun P1ProjectsScreen(vm: P1ProfilesStarmapProjectsViewModel) {
    val tree by vm.tree.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المشاريع", "شجرة مشاريع مساحة العمل لكل الملفات.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(tree, "لا توجد مشاريع بعد.", onRetry = { vm.refresh() }) { nodes ->
                    Column(Modifier.fillMaxWidth()) {
                        nodes.forEach { node -> P1TreeNodeRow(node, depth = 0) }
                    }
                }
            }
        }
    }
}

@Composable
private fun P1TreeNodeRow(node: com.selena.app.data.ProjectTreeNode, depth: Int) {
    Column(Modifier.fillMaxWidth().padding(start = (depth * 16).dp)) {
        NavRow(titleAr = node.name, subtitleAr = node.kind, onClick = {})
        node.children.forEach { P1TreeNodeRow(it, depth + 1) }
    }
}

// ── Model picker + providers (S-17, S-27..S-31, S-68..S-70, C-04) ─────────

/** C-04 — model picker: the REST twin of WS model.options. */
@Composable
fun P1ModelPickerScreen(vm: P1ModelPickerViewModel, onPicked: (String) -> Unit) {
    val options by vm.options.collectAsState()
    val info by vm.info.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("اختيار النموذج", "نماذج الباقة فقط لغير المشرف — التثبيت يرسل النموذج والمزود كما اخترتهما.")
        P1StateBlock(info, "تعذّرت قراءة النموذج الحالي.", onRetry = { vm.refresh() }) { current ->
            Text(
                "الحالي: ${current.model ?: "—"} (${current.provider ?: "—"}) · السياق الفعّال: ${current.effectiveContextLength ?: "—"}",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(Sp4)
            )
        }
        LazyColumn(Modifier.weight(1f)) {
            item {
                P1StateBlock(options, "لا توجد نماذج متاحة.", onRetry = { vm.refresh() }) { groups ->
                    Column(Modifier.fillMaxWidth()) {
                        groups.forEach { group ->
                            SectionTitle(group.providerLabel ?: group.providerId)
                            group.models.forEach { m ->
                                NavRow(
                                    titleAr = m.modelLabel ?: m.modelId,
                                    subtitleAr = "${m.modelId} · ${if (m.configured == true) "مربوط" else "غير مربوط"}",
                                    onClick = {
                                        vm.setMainModel(m.providerId, m.modelId) { ok ->
                                            if (ok) onPicked(m.modelId)
                                        }
                                    }
                                )
                            }
                            if (group.models.isEmpty()) {
                                Text("لا توجد نماذج مقروءة لهذا المزود.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = Sp4))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** S-27 main · S-28 alternatives · S-29 helpers · S-30 delegation · S-31 mix. */
@Composable
fun P1ModelSectionsScreen(vm: P1ModelPickerViewModel) {
    val info by vm.info.collectAsState()
    val options by vm.options.collectAsState()
    val aux by vm.aux.collectAsState()
    val moa by vm.moa.collectAsState()
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader("النموذج", "الرئيسي · البديلة · المساعدة · الوكلاء الفرعيون · مزيج الوكلاء.") }
        item { SectionTitle("النموذج الرئيسي (S-27)") }
        item {
            P1StateBlock(info, "تعذّرت قراءة النموذج الحالي.", onRetry = { vm.refresh() }) { current ->
                Column(Modifier.fillMaxWidth()) {
                    Text("النموذج: ${current.model ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                    Text("المزود: ${current.provider ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                    Text("السياق: تلقائي ${current.autoContextLength ?: "—"} · مضبوط ${current.configContextLength ?: "—"} · فعّال ${current.effectiveContextLength ?: "—"}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Sp4))
                }
            }
        }
        item { SectionTitle("النماذج البديلة (S-28)") }
        item {
            P1StateBlock(options, "لا توجد نماذج بديلة.", onRetry = { vm.refresh() }) { groups ->
                Column(Modifier.fillMaxWidth()) {
                    groups.flatMap { it.models }.forEach { m ->
                        NavRow(titleAr = m.modelLabel ?: m.modelId, subtitleAr = m.providerLabel ?: m.providerId, onClick = {})
                    }
                }
            }
        }
        item { SectionTitle("النماذج المساعدة (S-29)") }
        item {
            P1StateBlock(aux, "لا توجد مهام مساعدة.", onRetry = { vm.refresh() }) { slots ->
                Column(Modifier.fillMaxWidth()) {
                    slots.forEach { slot ->
                        NavRow(
                            titleAr = slot.label ?: slot.task,
                            subtitleAr = "${slot.provider ?: "—"} / ${slot.model ?: "غير مثبّت"}",
                            onClick = {}
                        )
                    }
                }
            }
        }
        item { SectionTitle("الوكلاء الفرعيون — التفويض (S-30)") }
        item {
            GatedCard(
                titleAr = "التفويض عبر البوابة",
                bodyAr = "تفويض الوكلاء الفرعيين يتم عبر WS (subagent.*) — هذه الصفحة تعرض خيارات النماذج فقط، والتفويض نفسه ليس REST.",
                actionAr = null
            )
        }
        item { SectionTitle("مزيج الوكلاء (S-31)") }
        item {
            P1StateBlock(moa, "تعذّرت قراءة مزيج الوكلاء.", onRetry = { vm.refresh() }) { (enabled, _) ->
                Text(
                    "مزيج الوكلاء: ${if (enabled == true) "مفعّل" else "متوقف"}",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(Sp4)
                )
            }
        }
    }
}

/** S-17 providers · S-68 accounts · S-69 keys · S-70 custom endpoints. */
@Composable
fun P1ProvidersScreen(vm: P1ModelPickerViewModel) {
    val options by vm.options.collectAsState()
    val pool by vm.pool.collectAsState()
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader("المزودون", "الحسابات · المفاتيح · نقاط النهاية المخصصة.") }
        item { SectionTitle("الحسابات (S-68)") }
        item {
            P1StateBlock(options, "لا توجد مزودات.", onRetry = { vm.refresh() }) { groups ->
                Column(Modifier.fillMaxWidth()) {
                    groups.forEach { group ->
                        NavRow(
                            titleAr = group.providerLabel ?: group.providerId,
                            subtitleAr = "${group.models.size} نموذج · ${if (group.models.any { it.configured == true }) "مربوط" else "غير مربوط"}",
                            onClick = {}
                        )
                    }
                }
            }
        }
        item { SectionTitle("المفاتيح (S-69)") }
        item {
            P1StateBlock(pool, "لا توجد مفاتيح محفوظة.", onRetry = { vm.refresh() }) { summaries ->
                Column(Modifier.fillMaxWidth()) {
                    summaries.forEach { s ->
                        NavRow(
                            titleAr = s.provider,
                            subtitleAr = "${s.entryCount} مفتاح محفوظ — القيم نفسها لا تُعرض أبدًا",
                            onClick = {}
                        )
                    }
                }
            }
        }
        item { SectionTitle("نقاط النهاية المخصصة (S-70)") }
        item {
            P1StateBlock(options, "لا توجد نقاط نهاية مخصصة.", onRetry = { vm.refresh() }) { groups ->
                Column(Modifier.fillMaxWidth()) {
                    groups.flatMap { it.models }.mapNotNull { it.baseUrl }.distinct().forEach { url ->
                        NavRow(titleAr = url, subtitleAr = "نقطة نهاية مخصصة", onClick = {})
                    }
                    if (groups.flatMap { it.models }.mapNotNull { it.baseUrl }.isEmpty()) {
                        EmptyState("لا توجد نقاط نهاية مخصصة مضبوطة.", null)
                    }
                }
            }
        }
    }
}

// ── B-02 base bot chat ─────────────────────────────────────────────────────

@Composable
fun P1BotChatScreen(vm: P1BotChatViewModel, botName: String) {
    val messages by vm.messages.collectAsState()
    val sending by vm.sending.collectAsState()
    val error by vm.error.collectAsState()
    var text by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("محادثة البوت — $botName", "محادثة واحدة لكل وكيل — نفس مسار المحادثة العادية.")
        error?.let { ErrorCard(it, onRetry = { vm.clearError() }) }
        LazyColumn(Modifier.weight(1f)) {
            items(messages) { msg ->
                Column(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3)) {
                    Text(if (msg.role == "user") "أنت" else "البوت", style = MaterialTheme.typography.labelMedium, color = GoldLight)
                    Text(msg.text, style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (messages.isEmpty() && !sending) {
                item { EmptyState("ابدأ الحديث مع $botName.", null) }
            }
        }
        if (sending) LoadingRow()
        Row(Modifier.fillMaxWidth().padding(Sp4)) {
            SimpleTextField(value = text, onValueChange = { text = it }, labelAr = "اكتب رسالتك…", modifier = Modifier.weight(1f))
            GoldButton("إرسال", onClick = {
                if (text.isNotBlank() && !sending) {
                    vm.send(text)
                    text = ""
                }
            }, enabled = !sending)
        }
    }
}
