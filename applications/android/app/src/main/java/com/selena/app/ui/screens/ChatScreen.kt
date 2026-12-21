package com.selena.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.selena.app.data.local.MessageEntity
import com.selena.app.theme.Gold
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp2
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.theme.SurfaceL1
import com.selena.app.theme.SurfaceL2
import com.selena.app.ui.components.MascotVideo
import com.selena.app.ui.components.RobotMood

/**
 * Chat — faithful copy of the webapp chat (owner clarification 2026-11-14 ~02:02 EET).
 *
 * Fidelity facts (verified against live /opt/selena-web/src):
 *  - Always-visible 64dp mascot circle + status line, sticky above the message
 *    area, never hidden (mascot-status.tsx; "بتصغّرها تاني لـ64px").
 *  - Tap enlarges to 192dp centred, NO dim/black background ("مفيش خلفية سودا،
 *    مفيش تعتيم — الشات باين بالكامل وراها"); tap / close / back closes it.
 *  - Expressive robot visible for the WHOLE reply, mood-mapped (thinking-robot.tsx).
 *  - Composer order (composer.tsx): attach, text field, model pill, effort pill,
 *    mic, send. File chips INSIDE the compose box (owner requirement 2026-11-01).
 *  - Message column max ~768dp, gold-on-dark, soft corners.
 *  - Simple restored chat bottom.
 *
 * Named exceptions (polish review C-2, recorded in the build spec):
 *  - Composer round buttons are 44dp (not 48dp) — fidelity wins over the 48dp rule.
 *  - Chip dismiss hit area is 32dp (not 48dp) — compromise that does not change
 *    the chip row's layout.
 */
@Composable
fun ChatScreen(viewModel: ChatViewModel, onOpenLive: () -> Unit, onOpenPalette: () -> Unit) {
    val messages by viewModel.messages.collectAsState()
    val mood by viewModel.mood.collectAsState()
    val model by viewModel.model.collectAsState()
    val effort by viewModel.effort.collectAsState()
    var draft by remember { mutableStateOf("") }
    val attachedFiles = remember { mutableStateListOf<String>() }
    var mascotBig by remember { mutableStateOf(false) }

    BackHandler(enabled = mascotBig) { mascotBig = false }

    Column(Modifier.fillMaxSize()) {
        // Sticky mascot bar — first child of the chat column, always visible.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SurfaceL1)
                .padding(horizontal = Sp4, vertical = Sp2),
            verticalAlignment = Alignment.CenterVertically
        ) {
            MascotVideo(mood = mood, sizeDp = 64, onClick = { mascotBig = true })
            Spacer(Modifier.width(Sp3))
            Column(Modifier.weight(1f)) {
                Text(mood.statusAr, style = MaterialTheme.typography.titleMedium, color = GoldLight)
                Text("سيلينا جاهزة", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Button(
                onClick = onOpenLive,
                colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)
            ) { Text("مباشر") }
        }

        // Message stream — the entire product; max ~768dp centred column.
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.widthIn(max = 768.dp).fillMaxSize(),
                reverseLayout = false
            ) {
                if (messages.isEmpty()) {
                    item {
                        Column(
                            Modifier.fillMaxWidth().padding(Sp4),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            MascotVideo(mood = RobotMood.WAVING, sizeDp = 64)
                            Spacer(Modifier.height(Sp3))
                            Text("اسألني عن أي حاجة", style = MaterialTheme.typography.titleLarge, color = GoldLight)
                            Text(
                                "سيلينا — أوجد عظمتك",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
                items(messages) { message ->
                    MessageRow(message = message, mood = mood)
                }
                item {
                    // Robot stays visible for the whole reply (thinking/working state).
                    if (viewModel.isStreaming.collectAsState().value) {
                        Row(Modifier.fillMaxWidth().padding(Sp4), verticalAlignment = Alignment.CenterVertically) {
                            MascotVideo(mood = mood, sizeDp = 36)
                            Spacer(Modifier.width(Sp3))
                            Text(mood.statusAr, style = MaterialTheme.typography.bodyMedium, color = GoldLight)
                        }
                    }
                }
            }

            // Enlarged mascot — centred, NO dim/backdrop (fidelity: chat fully visible behind).
            if (mascotBig) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .clickable { mascotBig = false },
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        MascotVideo(mood = mood, sizeDp = 192, onClick = { mascotBig = false })
                        Spacer(Modifier.height(Sp3))
                        Button(
                            onClick = { mascotBig = false },
                            colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)
                        ) { Text("إغلاق") }
                    }
                }
            }
        }

        // Composer — docked, one row, ring, no permanent shadow. Order (RTL):
        // attach, text field, model pill, effort pill, mic, send.
        // 44dp round buttons: NAMED FIDELITY EXCEPTION (C-2).
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SurfaceL2)
                .padding(Sp2)
        ) {
            // File chips INSIDE the compose box.
            if (attachedFiles.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(bottom = Sp2), horizontalArrangement = Arrangement.spacedBy(Sp2)) {
                    attachedFiles.forEach { file ->
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(SurfaceL1)
                                .padding(start = Sp3, end = Sp2, top = Sp2, bottom = Sp2),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(file, style = MaterialTheme.typography.bodySmall, color = GoldLight)
                            Spacer(Modifier.width(Sp2))
                            // 32dp chip dismiss: NAMED FIDELITY EXCEPTION (C-2).
                            Box(
                                modifier = Modifier.size(32.dp).clickable { attachedFiles.remove(file) },
                                contentAlignment = Alignment.Center
                            ) { Text("✕", color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { attachedFiles.add("ملف ${attachedFiles.size + 1}.pdf") }, modifier = Modifier.size(44.dp)) {
                    Text("+", style = MaterialTheme.typography.titleLarge, color = Gold)
                }
                TextField(
                    value = draft,
                    onValueChange = { draft = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("اكتب رسالتك…") },
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = Color.Transparent,
                        unfocusedContainerColor = Color.Transparent,
                        focusedIndicatorColor = Color.Transparent,
                        unfocusedIndicatorColor = Color.Transparent
                    ),
                    singleLine = false,
                    maxLines = 5
                )
                TextButtonPill(text = model, onClick = { viewModel.cycleModel() })
                TextButtonPill(text = effort, onClick = { viewModel.cycleEffort() })
                IconButton(onClick = { viewModel.toggleListening() }, modifier = Modifier.size(44.dp)) {
                    Text("🎙", style = MaterialTheme.typography.titleMedium)
                }
                IconButton(
                    onClick = {
                        if (draft.isNotBlank()) {
                            viewModel.send(draft.trim())
                            draft = ""
                            attachedFiles.clear()
                        }
                    },
                    modifier = Modifier.size(44.dp)
                ) {
                    Text("↑", style = MaterialTheme.typography.titleLarge, color = Gold)
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = Sp2), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("لوحة الأوامر", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clickable { onOpenPalette() })
                Text("الردود الجديدة تحتاج الخادم", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun TextButtonPill(text: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .background(SurfaceL1)
            .clickable { onClick() }
            .padding(horizontal = Sp3, vertical = Sp2)
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium, color = GoldLight, maxLines = 1)
    }
}

@Composable
private fun MessageRow(message: MessageEntity, mood: RobotMood) {
    if (message.role == "user") {
        Row(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp2), horizontalArrangement = Arrangement.End) {
            Box(
                modifier = Modifier
                    .widthIn(max = 300.dp)
                    .clip(RoundedCornerShape(topStart = 16.dp, topEnd = 4.dp, bottomStart = 16.dp, bottomEnd = 16.dp))
                    .background(Gold)
                    .padding(Sp3)
            ) {
                Text(message.text, style = MaterialTheme.typography.bodyLarge, color = Color.Black)
            }
        }
    } else {
        // Assistant prose: full-width, NO container, Body Large 16sp/26sp.
        Row(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp2), verticalAlignment = Alignment.Top) {
            MascotVideo(mood = mood, sizeDp = 36)
            Spacer(Modifier.width(Sp3))
            Column(Modifier.weight(1f)) {
                Text(message.text, style = MaterialTheme.typography.bodyLarge)
                if (message.syncStatus.name == "PENDING") {
                    Text("لم تُرسل بعد", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
