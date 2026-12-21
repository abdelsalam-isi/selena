// Top-level build file — Selena native Android app (debug APK, Step 2 build).
// Stack sealed in DESIGN-v3 §1: native Kotlin + Jetpack Compose, Android-only,
// minSdk 26, Google Play target eventually. No WebView shell.
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
    id("com.google.devtools.ksp") version "2.0.21-1.0.25" apply false
}
