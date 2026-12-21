package com.selena.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.lifecycleScope
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.selena.app.data.HermesRepository
import com.selena.app.data.LocalLogic
import com.selena.app.data.LocalRepository
import com.selena.app.theme.Gold
import com.selena.app.theme.SelenaTheme
import com.selena.app.theme.SurfaceL1
import com.selena.app.ui.RepoFactory
import com.selena.app.ui.Routes
import com.selena.app.ui.components.PaletteSheet
import com.selena.app.ui.components.UsageMeter
import com.selena.app.ui.selenaGraph
import kotlinx.coroutines.launch

/**
 * MainActivity — Chat is the home (DESIGN-v3 §7).
 * Bottom navigation (R-nav-1): 4 destinations + palette.
 * Chat · Live · Files · Command Center · More (opens the palette, not a drawer).
 * The v1 drawer is deleted. Bots is NOT a fifth bottom-nav item.
 */
class MainActivity : ComponentActivity() {

    private lateinit var repo: HermesRepository

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = (application as SelenaApplication).repository
        setContent {
            // FULL-ROUTE WIRING 2026-11-14: apply the stored chat font scale
            // (S-23) to the whole app theme. The stored theme MODE stays dark:
            // there is no light scheme in the tokens (see SelenaTheme).
            val localRepo = remember { LocalRepository(applicationContext, repo.db) }
            val appearance by localRepo.appearance.collectAsState(initial = LocalLogic.DEFAULT_APPEARANCE)
            SelenaTheme(fontScale = appearance.chatFontScale.factor) {
                SelenaApp(repo)
            }
        }
        // FIX ROUND 2026-11-14 (F2): restore + re-verify the session FIRST (best-effort),
        // so the persisted cookie reaches the jar and the super-admin flag is fresh —
        // then refresh the cached usage meter (cached meter stays visible on failure).
        lifecycleScope.launch {
            runCatching { repo.refreshSession() }
            runCatching { repo.refreshUsage() }
        }
    }
}

private data class BottomDest(val route: String, val labelAr: String, val icon: ImageVector)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SelenaApp(repo: HermesRepository) {
    val navController = rememberNavController()
    val context = androidx.compose.ui.platform.LocalContext.current
    val factory = remember { RepoFactory(repo, context.applicationContext) }
    var paletteOpen by remember { mutableStateOf(false) }
    // Usage meter reads the Room cache; refreshed on start and on the Usage screen.
    var usage by remember { mutableStateOf<com.selena.app.data.local.UsageCacheEntity?>(null) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        usage = repo.cachedUsage()
    }
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route

    val bottomDests = listOf(
        BottomDest(Routes.CHAT, "المحادثة", Icons.Filled.Chat),
        BottomDest(Routes.LIVE, "مباشر", Icons.Filled.Mic),
        BottomDest(Routes.FILES, "ملفات", Icons.Filled.Folder),
        BottomDest(Routes.COMMAND_CENTER, "الأوامر", Icons.Filled.Terminal)
    )

    Scaffold(
        topBar = {
            androidx.compose.material3.TopAppBar(
                title = { Text("سيلينا") },
                actions = {
                    UsageMeter(
                        used = usage?.used,
                        dailyBudget = usage?.dailyBudget,
                        fetchedAtMs = usage?.fetchedAt
                    )
                },
                colors = androidx.compose.material3.TopAppBarDefaults.topAppBarColors(
                    containerColor = SurfaceL1
                )
            )
        },
        bottomBar = {
            NavigationBar(containerColor = SurfaceL1) {
                bottomDests.forEach { dest ->
                    NavigationBarItem(
                        selected = currentRoute == dest.route,
                        onClick = { navController.navigate(dest.route) },
                        icon = { Icon(dest.icon, contentDescription = dest.labelAr) },
                        label = { Text(dest.labelAr) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Gold,
                            selectedTextColor = Gold,
                            indicatorColor = SurfaceL1
                        )
                    )
                }
                NavigationBarItem(
                    selected = false,
                    onClick = { paletteOpen = true },
                    icon = { Icon(Icons.Filled.MoreHoriz, contentDescription = "المزيد") },
                    label = { Text("المزيد") },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = Gold,
                        selectedTextColor = Gold,
                        indicatorColor = SurfaceL1
                    )
                )
            }
        }
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = Routes.CHAT,
            modifier = Modifier.padding(padding)
        ) {
            selenaGraph(navController, repo, factory)
        }
        if (paletteOpen) {
            PaletteSheet(
                onDismiss = { paletteOpen = false },
                onNavigateRef = { ref ->
                    paletteOpen = false
                    navController.navigate(com.selena.app.ui.Routes.routeForRef(ref))
                }
            )
        }
    }
}
