package com.selena.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.selena.app.data.BridgeGaps
import com.selena.app.data.Destination
import com.selena.app.data.INVENTORY_166
import com.selena.app.data.childrenOf
import com.selena.app.data.destinationByRef
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.ui.components.EmptyState
import com.selena.app.ui.components.ErrorCard
import com.selena.app.ui.components.GatedCard
import com.selena.app.ui.components.LoadingRow
import com.selena.app.ui.components.MascotVideo
import com.selena.app.ui.components.NavRow
import com.selena.app.ui.components.OfflineBanner
import com.selena.app.ui.components.RobotMood

/**
 * The 22 real screens (DESIGN-v3 §3.1) + login + 4 native Android screens.
 * Each screen is its own NavHost destination with its own ViewModel.
 * Sub-navigation rows (b) render as tabs / sections / sub-pages / dialogs /
 * filters / panes inside their parent screen — each reachable by tapping AND
 * by palette search (the v3 reachability rule, §7).
 *
 * Screens with no verified HTTP API yet render their honest state (loading /
 * empty / gated) — never fake rows, never fake success.
 */

@Composable
fun ScreenHeader(titleAr: String, subtitleAr: String? = null) {
    Column(Modifier.fillMaxWidth().padding(Sp4)) {
        Text(titleAr, style = MaterialTheme.typography.titleLarge, color = GoldLight)
        if (subtitleAr != null) {
            Spacer(Modifier.height(Sp3))
            Text(subtitleAr, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Generic list screen: parent title + its (b) children as real rows. */
@Composable
fun ChildListScreen(
    parentSlug: String,
    titleAr: String,
    subtitleAr: String? = null,
    onOpenRef: (String) -> Unit,
    emptyAr: String? = null,
    extra: (@Composable () -> Unit)? = null
) {
    val children = childrenOf(parentSlug)
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader(titleAr, subtitleAr) }
        if (extra != null) item { extra() }
        if (children.isEmpty() && emptyAr != null) {
            item { EmptyState(emptyAr, null) }
        }
        items(children) { dest ->
            NavRow(
                titleAr = dest.ar,
                subtitleAr = dest.chat,
                onClick = { onOpenRef(dest.ref) }
            )
        }
    }
}

// ── Live Mode ──────────────────────────────────────────────────────────────

@Composable
fun LiveScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوضع الحي", "صوت مباشر مع سيلينا — نفس الروبوت في المحادثة وفي الوضع الحي.")
        Column(Modifier.fillMaxWidth().padding(Sp4), horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally) {
            MascotVideo(mood = RobotMood.WAITING, sizeDp = 192)
            Spacer(Modifier.height(Sp4))
            Text("00:00", style = MaterialTheme.typography.displaySmall, color = GoldLight)
            Spacer(Modifier.height(Sp3))
            Text(
                "دقيقة مجانية واحدة لكل مستخدم، ثم يتوقف — وبعدها الاشتراك.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        GatedCard(
            titleAr = "يحتاج اتصال",
            bodyAr = "الوضع الحي يعمل على الخادم (Gemini Live) ويحتاج اتصالاً بالإنترنت. دون اتصال يظهر هذا الزر مع شرح وإعادة محاولة.",
            actionAr = null
        )
    }
}

// ── Screen (live view pane) ────────────────────────────────────────────────

@Composable
fun ScreenScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الشاشة", "شاهد شاشتك — الشاشة للجميع، ولا أحد يتحكم فيها.")
        GatedCard(
            titleAr = "الشاشة لك وحدك",
            bodyAr = "حتى يصل ربط الجلسة بالملف الشخصي، تعرض الشاشة سطح مكتبك الخامل، لا عمل الوكيل الحي. لا فتح تلقائي؛ وأدوات العرض مرفوضة للجميع بما فيهم المشرف الأعلى.",
            actionAr = null
        )
        Text(
            "اضغط «شاهد شاشتك» من بطاقة الشاشة داخل الرد لفتح العرض الحي.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
    }
}

// ── Bots (own 22nd screen, DESIGN-v3 §4) ──────────────────────────────────

@Composable
fun BotsScreen(viewModel: BotsViewModel, onOpenRef: (String) -> Unit, onNewBot: () -> Unit) {
    val bots by viewModel.bots.collectAsState()
    val loading by viewModel.loading.collectAsState()
    val error by viewModel.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("البوتات", "محادثة واحدة لكل وكيل — قائمة البوتات مع مهام كل بوت المجدولة.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { viewModel.refresh() }) }
        if (bots.isEmpty() && !loading && error == null) {
            EmptyState("مفيش بوتات بعد — أنشئ أول بوت", "بوت جديد", onAction = onNewBot)
        }
        LazyColumn(Modifier.weight(1f)) {
            items(bots) { bot ->
                NavRow(
                    titleAr = bot.name,
                    subtitleAr = bot.title ?: "بوت",
                    onClick = { onOpenRef("B-02") }
                )
            }
            item {
                NavRow(titleAr = "بوت جديد", subtitleAr = "إنشاء ملف بوت جديد", onClick = { onOpenRef("B-06") })
                NavRow(titleAr = "محادثة جماعية جديدة", subtitleAr = "إنشاء مجموعة", onClick = { onOpenRef("B-07") })
                NavRow(titleAr = "مهام البوت المجدولة", subtitleAr = "Routines — داخل المهام المجدولة", onClick = { onOpenRef("B-15") })
            }
        }
    }
}

// ── Files / Artifacts / Media ──────────────────────────────────────────────

@Composable
fun FilesScreen(onOpenRef: (String) -> Unit) {
    ChildListScreen(
        parentSlug = "files", titleAr = "الملفات",
        subtitleAr = "قراءة الملفات المحلية دون اتصال؛ الجلب يحتاج الخادم.",
        onOpenRef = onOpenRef, emptyAr = "لا توجد ملفات محفوظة بعد."
    )
}

@Composable
fun ArtifactsScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الأعمال", "ملفات بناها الوكيل — صور وملفات وروابط.")
        // Kind filters A-01/02/03 (?tab=image|file|link) — real filter rows.
        listOf("A-01" to "الصور", "A-02" to "الملفات", "A-03" to "الروابط").forEach { (ref, label) ->
            val dest = destinationByRef(ref)
            NavRow(titleAr = label, subtitleAr = dest?.chat, onClick = { onOpenRef(ref) })
        }
        EmptyState("لا توجد أعمال بعد — اطلب من سيلينا أن تبني لك ملفًا.", null)
    }
}

@Composable
fun MediaScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوسائط", "صور ووسائط الجلسات — معاينة محلية.")
        NavRow(titleAr = "معاينة الوسائط", subtitleAr = "MD-01 — معاينة داخل التطبيق", onClick = { onOpenRef("MD-01") })
        EmptyState("لا توجد وسائط محفوظة بعد.", null)
    }
}

// ── Usage ──────────────────────────────────────────────────────────────────

@Composable
fun UsageScreen(viewModel: UsageViewModel) {
    val usage by viewModel.usage.collectAsState()
    val loading by viewModel.loading.collectAsState()
    val error by viewModel.error.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الاستهلاك", "الحصة اليومية والبنك — العداد ظاهر دائمًا في شريط التطبيق أيضًا.")
        if (loading) LoadingRow()
        error?.let { ErrorCard(it, onRetry = { viewModel.refresh() }) }
        val cached = usage
        if (cached != null) {
            Text(
                text = "${cached.used ?: "—"} / ${cached.dailyBudget ?: 300_000}",
                style = MaterialTheme.typography.displaySmall,
                color = GoldLight,
                modifier = Modifier.padding(Sp4)
            )
            Text(
                text = "البنك المتبقي: ${cached.bankRemaining ?: "—"} · الباقة: ${cached.planLabel ?: "—"}",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(horizontal = Sp4)
            )
            Text(
                text = "آخر قراءة حية: ${cached.fetchedAt} — الهاتف لا يخترع حصة.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(Sp4)
            )
        } else if (!loading) {
            OfflineBanner("من آخر قراءة محفوظة")
            EmptyState("لا توجد قراءة محفوظة بعد — اسحب للتحديث.", "تحديث", onAction = { viewModel.refresh() })
        }
    }
}

// ── Settings (74 branches) ─────────────────────────────────────────────────

@Composable
fun SettingsScreen(viewModel: SettingsViewModel, onOpenRef: (String) -> Unit) {
    val sections by viewModel.sections.collectAsState()
    LazyColumn(Modifier.fillMaxSize()) {
        item { ScreenHeader("الإعدادات", "9 أقسام + 10 عروض + 55 صفحة فرعية = 74 فرعًا (منها الخزنة: S-19/S-62/S-63).") }
        sections.forEach { (sectionAr, refs) ->
            item {
                Text(
                    sectionAr,
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
                )
            }
            items(refs) { ref ->
                val dest = destinationByRef(ref)
                NavRow(
                    titleAr = dest?.ar ?: ref,
                    subtitleAr = null,
                    onClick = { onOpenRef(ref) }
                )
            }
        }
        // FIX ROUND 2026-11-14 (F1): the five native screens each get their own row —
        // the old single "أندرويد" row only ever opened the Assistant screen.
        item {
            Column(Modifier.fillMaxWidth()) {
                Text(
                    "الحساب",
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
                )
                NavRow(titleAr = "تسجيل الدخول", subtitleAr = "دخول حساب — سجّل دخولك أو تابع دون تسجيل دخول", onClick = { onOpenRef("N-LOGIN") })
                Text(
                    "أندرويد",
                    style = MaterialTheme.typography.titleMedium,
                    color = GoldLight,
                    modifier = Modifier.padding(start = Sp4, top = Sp4, bottom = Sp3)
                )
                NavRow(titleAr = "المساعد الافتراضي", subtitleAr = "مساعد — اضغط مطولًا على الرئيسية", onClick = { onOpenRef("N-ASSISTANT") })
                NavRow(titleAr = "المنبّهات", subtitleAr = "منبه تذكير — تعمل دون اتصال", onClick = { onOpenRef("N-ALARMS") })
                NavRow(titleAr = "الودجت والبلاطة", subtitleAr = "ودجت بلاطة — الشاشة الرئيسية والإعدادات السريعة", onClick = { onOpenRef("N-WIDGETS") })
                NavRow(titleAr = "الإشعارات", subtitleAr = "اشعارات — لكل نوع", onClick = { onOpenRef("N-NOTIFICATIONS") })
            }
        }
    }
}

// ── Capabilities (4 tabs — the v2 7-tab bar is gone) ───────────────────────

@Composable
fun CapabilitiesScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("القدرات", "4 تبويبات فقط: المهارات · الإضافات · الموصلات · مجموعات الأدوات.")
        listOf("CAP-01" to "المهارات", "CAP-02" to "الإضافات", "CAP-03" to "الموصلات", "CAP-04" to "مجموعات الأدوات").forEach { (ref, label) ->
            NavRow(titleAr = label, subtitleAr = destinationByRef(ref)?.chat, onClick = { onOpenRef(ref) })
        }
        NavRow(titleAr = "متصفح كتالوج المهارات", subtitleAr = "CAP-05 — داخل تبويب المهارات", onClick = { onOpenRef("CAP-05") })
        NavRow(titleAr = "تفاصيل مهارة", subtitleAr = "CAP-06 — حوار", onClick = { onOpenRef("CAP-06") })
        NavRow(titleAr = "خوادم MCP", subtitleAr = "CAP-07 — داخل تبويب الموصلات", onClick = { onOpenRef("CAP-07") })
    }
}

// ── Command Center (8 tabs) ────────────────────────────────────────────────

@Composable
fun CommandCenterScreen(onOpenRef: (String) -> Unit) {
    ChildListScreen(
        parentSlug = "command-center", titleAr = "مركز الأوامر",
        subtitleAr = "4 أقسام + 4 سجلات: الجلسات · النظام · الاستخدام · الصيانة (مشرف أعلى فقط) · سجل الوكيل · سجل الأخطاء · سجل البوابة · سجل سطح المكتب.",
        onOpenRef = onOpenRef
    )
}

// ── Cron + Blueprints ──────────────────────────────────────────────────────

@Composable
fun CronScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المهام المجدولة", "مهام مجدولة + مخططات + مهام كل بوت (Routines).")
        NavRow(titleAr = "المخططات", subtitleAr = "R-15 — سكة المخططات داخل المهام المجدولة", onClick = { onOpenRef("R-15") })
        NavRow(titleAr = "تفاصيل تشغيل مهمة", subtitleAr = "CR-01 — تحكم في التشغيل", onClick = { onOpenRef("CR-01") })
        NavRow(titleAr = "مهام البوت المجدولة", subtitleAr = "B-15 — Routines", onClick = { onOpenRef("B-15") })
        EmptyState("مفيش مهام بعد — أنشئ واحدة", "مهمة جديدة", onAction = {})
    }
}

// ── Profiles / Agents ──────────────────────────────────────────────────────

@Composable
fun ProfilesScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الملفات الشخصية", "ملفات الوكلاء — إنشاء / إعادة تسمية / حذف.")
        listOf("P-01" to "إنشاء ملف شخصي", "P-02" to "إعادة تسمية", "P-03" to "حذف").forEach { (ref, label) ->
            NavRow(titleAr = label, subtitleAr = destinationByRef(ref)?.ar, onClick = { onOpenRef(ref) })
        }
    }
}

@Composable
fun AgentsScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الوكلاء", "قائمة الوكلاء وشجرة التوليد.")
        NavRow(titleAr = "شجرة التوليد", subtitleAr = "R-16 — شجرة توليد الوكلاء", onClick = { onOpenRef("R-16") })
        EmptyState("لا يوجد وكلاء بعد.", null)
    }
}

// ── Starmap / Projects / Leaderboard ───────────────────────────────────────

@Composable
fun StarmapScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("خريطة الذاكرة", "خريطة المالك فقط — حتى يصل العزل لكل مستخدم.")
        NavRow(titleAr = "تشغيل الخط الزمني", subtitleAr = "SM-01 — شريط التمرير والأسطورة", onClick = { onOpenRef("SM-01") })
        NavRow(titleAr = "تفاصيل عقدة", subtitleAr = "SM-02 — قائمة سياق العقدة", onClick = { onOpenRef("SM-02") })
        NavRow(titleAr = "مشاركة", subtitleAr = "SM-03 — رمز المشاركة", onClick = { onOpenRef("SM-03") })
        GatedCard(
            titleAr = "خريطة المالك فقط",
            bodyAr = "الخريطة الحالية رسم بياني واحد للمالك؛ خريطة كل مستخدم تنتظر عزل الذاكرة لكل مستخدم.",
            actionAr = null
        )
    }
}

@Composable
fun ProjectsScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المشاريع", "مشاريع مساحة العمل.")
        EmptyState("لا توجد مشاريع بعد.", "مشروع جديد", onAction = {})
    }
}

@Composable
fun LeaderboardScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المتصدرون", "ترتيب الاستخدام.")
        EmptyState("لا توجد بيانات ترتيب بعد.", null)
    }
}

// ── Messaging / Webhooks ───────────────────────────────────────────────────

@Composable
fun MessagingScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المراسلة", "قنوات المراسلة — المنصات والربط.")
        NavRow(titleAr = "تفاصيل منصة", subtitleAr = "M-01 — لوحة تفاصيل المنصة", onClick = { onOpenRef("M-01") })
        NavRow(titleAr = "إعداد الربط (QR)", subtitleAr = "M-02 — ربط تيليجرام برمز QR", onClick = { onOpenRef("M-02") })
    }
}

@Composable
fun WebhooksScreen(onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الويبهوك", "اشتراكات الويبهوك.")
        NavRow(titleAr = "تفاصيل ويبهوك", subtitleAr = "W-01 — لوحة التفاصيل", onClick = { onOpenRef("W-01") })
        NavRow(titleAr = "إنشاء / تعديل ويبهوك", subtitleAr = "W-02 — حوار", onClick = { onOpenRef("W-02") })
        EmptyState("لا توجد ويبهوكات بعد.", "ويبهوك جديد", onAction = {})
    }
}

// ── Groups (gated) / Kanban (hidden) / Calls (reserved) ───────────────────

@Composable
fun GroupsScreen(isSuperAdmin: Boolean, onOpenRef: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المجموعات", "مجموعات البوتات.")
        if (!isSuperAdmin) {
            GatedCard(
                titleAr = "المجموعات مش متاحة لحسابك",
                bodyAr = "بوابة Hermes ترفض groups.list للمستخدم العادي. لا بيانات وهمية أبدًا.",
                actionAr = null
            )
        } else {
            listOf("G-01" to "محادثة المجموعة", "G-02" to "تفاصيل المجموعة", "G-03" to "الأعضاء", "G-04" to "المرفقات", "G-05" to "إعدادات الغرفة").forEach { (ref, label) ->
                NavRow(titleAr = label, subtitleAr = destinationByRef(ref)?.ar, onClick = { onOpenRef(ref) })
            }
        }
    }
}

@Composable
fun KanbanScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("لوحة المهام", "كانبان — مخفية لكل المستخدمين حتى يُبنى العزل لكل مستخدم ويُعاد إثباته.")
        GatedCard(
            titleAr = "مخفية — بانتظار عزل كل مستخدم",
            bodyAr = "لا تُعرض أي لوحة أو مهمة. موجّه النماذج الخلفية لم يُتحقق منه في الشجرة الحية بعد (فجوة الجسر R-22).",
            actionAr = null
        )
    }
}

@Composable
fun CallsScreen(onNotify: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المكالمات", "لم تُبنَ بعد — لا صفحة ولا واجهة برمجية ولا مصدر بيانات في أي مكان.")
        GatedCard(
            titleAr = "لم تُبنَ بعد",
            bodyAr = "المكالمات غير مبنية في الويب ولا في التطبيق. بناءها يحتاج قرار منتج + خلفية جديدة، لا جسرًا.",
            actionAr = "أعلمني عند توفرها",
            onAction = onNotify
        )
    }
}

// ── Session import ─────────────────────────────────────────────────────────

@Composable
fun SessionImportScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("استيراد جلسة", "جلب بيانات جلسة من الخادم — لهذا المستخدم فقط.")
        NavRow(titleAr = "تقدّم الاستيراد", subtitleAr = "SI-01 — تدفق الاستيراد", onClick = {})
        EmptyState("اختر جلسة لاستيرادها.", "اختيار جلسة", onAction = {})
    }
}

// ── Native Android screens (DESIGN-v3 §11.1) ──────────────────────────────

@Composable
fun AssistantScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المساعد الافتراضي", "اضغط مطولًا على زر الرئيسية للتحدث مع سيلينا.")
        GatedCard(
            titleAr = "زر الطاقة لا يمكن اختطافه",
            bodyAr = "على أندرويد العادي لا يستطيع أي تطبيق اعتراض زر الطاقة. البدائل الحقيقية: دور المساعد الافتراضي (ضغطة مطولة على الرئيسية) · اختصار شاشة القفل · بلاطة الإعدادات السريعة · الودجت.",
            actionAr = "تعيين كمساعد افتراضي",
            onAction = {}
        )
    }
}

@Composable
fun AlarmsScreen(viewModel: AlarmsViewModel) {
    val alarms by viewModel.alarms.collectAsState()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("المنبّهات", "تذكيرات تعمل دون اتصال تمامًا — setAlarmClock هو الضمان.")
        if (alarms.isEmpty()) {
            EmptyState("مفيش منبّهات بعد — أنشئ واحدًا", "منبّه جديد", onAction = {})
        }
        LazyColumn(Modifier.weight(1f)) {
            items(alarms) { alarm ->
                NavRow(
                    titleAr = alarm.title,
                    subtitleAr = "في ${alarm.triggerAtMs} · ${if (alarm.enabled) "مفعّل" else "متوقف"}",
                    onClick = { viewModel.setEnabled(alarm.id, !alarm.enabled) }
                )
            }
        }
    }
}

@Composable
fun WidgetsScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الودجت والبلاطة", "ودجت الشاشة الرئيسية وبلاطة الإعدادات السريعة.")
        GatedCard(
            titleAr = "ودجت سيلينا",
            bodyAr = "آخر محادثة + كتابة سريعة من الشاشة الرئيسية. أضف الودجت من قائمة الودجت في مشغّل هاتفك.",
            actionAr = null
        )
        GatedCard(
            titleAr = "بلاطة الإعدادات السريعة",
            bodyAr = "بلاطة Selena في لوحة الإعدادات السريعة — تفتح المحادثة بضغطة.",
            actionAr = "إضافة البلاطة",
            onAction = {}
        )
    }
}

@Composable
fun NotificationsScreen() {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("الإشعارات", "إشعارات لكل نوع — انتهاء دور · تذكير منبّه · ملخص أسبوعي.")
        Text(
            "تُرسل الإشعارات كرسائل بيانات FCM عالية الأولوية، وتفتح الشاشة الدقيقة عند الضغط عليها.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Sp4)
        )
    }
}

// ── Generic sub-destination (every (b) row has a real route) ───────────────

@Composable
fun DestinationScreen(viewModel: DestinationViewModel, ref: String, onOpenRef: (String) -> Unit) {
    val dest = destinationByRef(ref)
    val gap by viewModel.gap.collectAsState()
    Column(Modifier.fillMaxSize()) {
        if (dest == null) {
            EmptyState("هذه الوجهة غير موجودة في الخريطة.", null)
            return
        }
        ScreenHeader(dest.ar, dest.chat)
        gap?.let {
            GatedCard(
                titleAr = it.routeAr,
                bodyAr = it.detail,
                actionAr = null
            )
            return
        }
        when (dest.disp) {
            'e' -> GatedCard(
                titleAr = "بانتظار قرار المالك",
                bodyAr = "هذه الصفحة موقوفة على قرار المالك — الحالة الصادقة «بانتظار قرار» بلا محتوى مخترع.",
                actionAr = null
            )
            'd' -> GatedCard(
                titleAr = "لم تُبنَ بعد",
                bodyAr = "لا صفحة ولا واجهة برمجية ولا مصدر بيانات.",
                actionAr = "أعلمني عند توفرها",
                onAction = {}
            )
            else -> {
                Text(
                    "طريقة العرض في المحادثة: ${dest.chat}",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = Sp4)
                )
                Text(
                    "دون اتصال: ${dest.off}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(Sp4)
                )
                val kids = INVENTORY_166.filter { it.parent == dest.slug && it.ref != dest.ref }
                if (kids.isNotEmpty()) {
                    LazyColumn(Modifier.weight(1f)) {
                        items(kids) { kid ->
                            // FIX ROUND 2026-11-14 (F7): child rows navigate to their
                            // real destination instead of a dead onClick = {}.
                            NavRow(titleAr = kid.ar, subtitleAr = kid.chat, onClick = { onOpenRef(kid.ref) })
                        }
                    }
                }
            }
        }
    }
}
