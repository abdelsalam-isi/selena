package com.selena.app.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.selena.app.data.ALL_DESTINATIONS
import com.selena.app.data.INVENTORY_166
import com.selena.app.data.searchDestinations
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4

/**
 * Command palette (DESIGN-v3 §7, R-nav-2) — the primary way to reach everything
 * else. A bottom-sheet search indexing ALL 175 destinations (166 rows + login +
 * 4 native screens + 3 live-driving menus) by Arabic name + aliases.
 * Recents row on top; grouped list below. Back gesture closes the sheet.
 */
/**
 * Kanban (R-22/K-01/K-02) is hidden for all users until per-user isolation is
 * built and re-proven (F-56): never surface it in the palette — neither in
 * the blank list nor in search results — and never suggest it as an example.
 */
private val HIDDEN_FROM_PALETTE = setOf("R-22", "K-01", "K-02")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PaletteSheet(onDismiss: () -> Unit, onNavigateRef: (String) -> Unit) {
    var query by remember { mutableStateOf("") }
    val results = remember(query) {
        val all = if (query.isBlank()) ALL_DESTINATIONS else searchDestinations(query)
        all.filter { it.ref !in HIDDEN_FROM_PALETTE }
    }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal = Sp4, vertical = Sp3)) {
            Text("لوحة الأوامر", style = MaterialTheme.typography.titleLarge, color = GoldLight)
            Text(
                "ابحث عن أي شاشة أو صفحة فرعية أو حوار أو قائمة — ${INVENTORY_166.size} صفًا مفهرسًا.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            TextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("اكتب اسم الشاشة… (جرّب: ستارماب، بوت جديد)") },
                modifier = Modifier.fillMaxWidth().padding(vertical = Sp3),
                singleLine = true
            )
            LazyColumn(Modifier.fillMaxWidth()) {
                items(results) { dest ->
                    NavRow(
                        titleAr = dest.ar,
                        subtitleAr = dest.group + if (dest.aliases.isNotBlank()) " · ${dest.aliases}" else "",
                        onClick = { onNavigateRef(dest.ref) }
                    )
                }
            }
        }
    }
}
