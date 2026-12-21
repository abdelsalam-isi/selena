package com.selena.app.ui.components

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.selena.app.data.SelenaError
import com.selena.app.theme.Gold
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp2
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.theme.SurfaceL1
import com.selena.app.theme.SurfaceL2

/**
 * Robot mood — the LIVE mood videos from /opt/selena-web/public/mascot/,
 * driven by the mood map in mascot-status.tsx:91-103.
 * The prototype's drawn robotSVG is NOT the build asset.
 *
 * NOTE: eating-cake.mp4 is named in the build brief but is NOT present on the
 * host (verified 2026-11-14: 13 mp4s) and is NOT in the mood map — not bundled.
 */
enum class RobotMood(val assetFile: String, val statusAr: String) {
    THINKING("thinking.mp4", "سيلينا بتفكر…"),
    WORKING("working.mp4", "سيلينا شغالة…"),
    WAITING("listening.mp4", "سيلينا بتسمع…"),
    SPEAKING("working.mp4", "سيلينا بتتكلم…"),
    HAPPY("happy.mp4", "سيلينا مبسوطة"),
    ERROR("sad.mp4", "حصلت مشكلة"),
    IDLE("idle.mp4", "سيلينا جاهزة"),
    ANGRY("angry.mp4", "سيلينا زعلانة"),
    DRINKING_COFFEE("drinking-coffee.mp4", "سيلينا بتشرب قهوة"),
    TONGUE_OUT("tongue-out.mp4", "سيلينا بتلعب"),
    LAUGHING("laughing.mp4", "سيلينا بتضحك"),
    PROUD("proud.mp4", "سيلينا فخورة"),
    WORRIED("worried.mp4", "سيلينا قلقانة"),
    WAVING("waving.mp4", "أهلاً بيك");
}

/** Looping mood video in a gold-ringed circle. Same robot in Chat and in Live Mode. */
@Composable
fun MascotVideo(
    mood: RobotMood,
    sizeDp: Int,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null
) {
    val context = LocalContext.current
    val player = remember(mood) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri("asset:///mascot/${mood.assetFile}"))
            repeatMode = Player.REPEAT_MODE_ALL
            playWhenReady = true
            prepare()
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    Box(
        modifier = modifier
            .size(sizeDp.dp)
            .clip(CircleShape)
            .background(SurfaceL1)
            .border(2.dp, Gold, CircleShape)
            .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
    ) {
        AndroidView(
            factory = { ctx: Context ->
                PlayerView(ctx).apply {
                    this.player = player
                    useController = false
                    setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
                }
            },
            modifier = Modifier.matchParentSize()
        )
    }
}

/** Usage meter — persistent chrome in the app bar on every screen (DESIGN-v3 §7, R-nav-6). */
@Composable
fun UsageMeter(used: Long?, dailyBudget: Long?, fetchedAtMs: Long?, modifier: Modifier = Modifier) {
    val usedText = used?.let { "%,d".format(it) } ?: "—"
    val budgetText = dailyBudget?.let { "%,d".format(it) } ?: "300,000"
    Column(modifier = modifier, horizontalAlignment = Alignment.End) {
        Text(
            text = "$usedText / $budgetText",
            style = MaterialTheme.typography.labelMedium,
            color = GoldLight
        )
        if (fetchedAtMs != null) {
            val ageMin = ((System.currentTimeMillis() - fetchedAtMs) / 60_000).coerceAtLeast(0)
            Text(
                text = "آخر تحديث منذ $ageMin د",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

/** Four states (DESIGN-v3 §10.2): loading skeleton / empty / offline / typed error. */
@Composable
fun LoadingRow(modifier: Modifier = Modifier) {
    Row(modifier = modifier.fillMaxWidth().padding(Sp4), verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(color = Gold, modifier = Modifier.size(24.dp))
        Spacer(Modifier.width(Sp3))
        Text("جارٍ التحميل…", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun EmptyState(textAr: String, actionAr: String?, onAction: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth().padding(Sp4), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(textAr, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
        if (actionAr != null && onAction != null) {
            Spacer(Modifier.height(Sp3))
            Button(onClick = onAction, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = androidx.compose.ui.graphics.Color.Black)) {
                Text(actionAr)
            }
        }
    }
}

@Composable
fun ErrorCard(error: SelenaError, onRetry: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(Sp4)
            .background(SurfaceL1, RoundedCornerShape(12.dp))
            .border(1.dp, MaterialTheme.colorScheme.error, RoundedCornerShape(12.dp))
            .padding(Sp4)
    ) {
        Text(error.headlineAr, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.error)
        Spacer(Modifier.height(Sp2))
        Text(error.hintAr, style = MaterialTheme.typography.bodyMedium)
        if (onRetry != null) {
            Spacer(Modifier.height(Sp3))
            Button(onClick = onRetry, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = androidx.compose.ui.graphics.Color.Black)) {
                Text(error.actionAr)
            }
        }
    }
}

/**
 * Honest gated state — a route with no backing HTTP API (bridge gap) or an
 * owner decision owed. Never fake success, never fake data.
 */
@Composable
fun GatedCard(
    titleAr: String,
    bodyAr: String,
    actionAr: String?,
    onAction: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(Sp4)
            .background(SurfaceL1, RoundedCornerShape(12.dp))
            .padding(Sp4)
    ) {
        Text(titleAr, style = MaterialTheme.typography.titleMedium, color = GoldLight)
        Spacer(Modifier.height(Sp2))
        Text(bodyAr, style = MaterialTheme.typography.bodyMedium)
        if (actionAr != null && onAction != null) {
            Spacer(Modifier.height(Sp3))
            Button(onClick = onAction, colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = androidx.compose.ui.graphics.Color.Black)) {
                Text(actionAr)
            }
        }
    }
}

/** Offline banner (DESIGN-v3 §9.5): one line, top of the affected surface, never a full-screen wall. */
@Composable
fun OfflineBanner(cachedLabelAr: String, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(SurfaceL2)
            .padding(horizontal = Sp4, vertical = Sp2),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = "غير متصل — تعرض نسخة محفوظة $cachedLabelAr",
            style = MaterialTheme.typography.bodySmall,
            color = GoldLight
        )
    }
}

/** A 56dp one-line row that is a link with a clear destination (R-generic-2). */
@Composable
fun NavRow(titleAr: String, subtitleAr: String? = null, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(56.dp)
            .clickable { onClick() }
            .padding(horizontal = Sp4),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(titleAr, style = MaterialTheme.typography.bodyLarge)
            if (subtitleAr != null) {
                Text(subtitleAr, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Text("‹", style = MaterialTheme.typography.titleLarge, color = Gold)
    }
}

@Composable
fun SimpleTextField(
    value: String,
    onValueChange: (String) -> Unit,
    labelAr: String,
    modifier: Modifier = Modifier
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(labelAr) },
        modifier = modifier.fillMaxWidth(),
        singleLine = true
    )
}
