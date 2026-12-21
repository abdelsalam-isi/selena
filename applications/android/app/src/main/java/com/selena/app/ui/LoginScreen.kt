package com.selena.app.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.viewmodel.compose.viewModel
import com.selena.app.theme.Gold
import com.selena.app.theme.GoldLight
import com.selena.app.theme.Sp3
import com.selena.app.theme.Sp4
import com.selena.app.ui.components.ErrorCard
import com.selena.app.ui.components.LoadingRow
import com.selena.app.ui.components.MascotVideo
import com.selena.app.ui.components.RobotMood
import com.selena.app.ui.components.SimpleTextField
import com.selena.app.ui.screens.LoginViewModel
import com.selena.app.ui.screens.ScreenHeader

/**
 * Login — authenticates through the dashboard/web path (DESIGN-v3 §10).
 * BG-AUTH-01: no native login endpoint was found in the web tree. The attempt
 * is made honestly and its typed result is shown; the app stays navigable
 * signed-out ("متابعة دون تسجيل دخول") with honest gated states everywhere.
 */
@Composable
fun LoginScreen(factory: RepoFactory, onDone: () -> Unit) {
    val vm: LoginViewModel = viewModel(factory = factory)
    val loading by vm.loading.collectAsState()
    val error by vm.error.collectAsState()
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("تسجيل الدخول", "سيلينا — أوجد عظمتك")
        Column(Modifier.padding(Sp4), horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally) {
            MascotVideo(mood = RobotMood.WAVING, sizeDp = 64)
            Spacer(Modifier.height(Sp4))
            SimpleTextField(value = username, onValueChange = { username = it }, labelAr = "اسم المستخدم")
            Spacer(Modifier.height(Sp3))
            SimpleTextField(value = password, onValueChange = { password = it }, labelAr = "كلمة المرور")
            Spacer(Modifier.height(Sp4))
            if (loading) LoadingRow()
            error?.let { ErrorCard(it) }
            message?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = GoldLight)
                Spacer(Modifier.height(Sp3))
            }
            Button(
                onClick = {
                    vm.attemptLogin(username, password) { ok, detail ->
                        if (ok) onDone()
                        else message = "تعذّر تسجيل الدخول من التطبيق (${detail ?: "لا توجد نقطة دخول أصلية مؤكدة"}). يمكنك المتابعة دون تسجيل دخول وتصفح التطبيق بحالاته الصادقة."
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)
            ) { Text("تسجيل الدخول") }
            Spacer(Modifier.height(Sp3))
            Button(
                onClick = { vm.continueOffline(onDone) },
                colors = ButtonDefaults.buttonColors(containerColor = Gold, contentColor = Color.Black)
            ) { Text("متابعة دون تسجيل دخول") }
        }
    }
}
