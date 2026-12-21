package com.selena.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.TextStyle

/**
 * Gold-on-dark, dark theme only (R-colour-1). FYG: Find Your Greatness / أوجد عظمتك.
 *
 * Font scale (FULL-ROUTE WIRING 2026-11-14): the stored chat font scale
 * (S-23, LocalRepository) is applied to every text style. The theme MODE is
 * NOT switched here: there is no light colour scheme in the tokens — the app
 * is dark-only by design — so a stored LIGHT choice still renders the dark
 * gold scheme until a light scheme is designed (owner decision, not a code gap).
 */
@Composable
fun SelenaTheme(fontScale: Float = 1f, content: @Composable () -> Unit) {
    val typography = remember(fontScale) {
        if (fontScale == 1f) SelenaTypography else scaledTypography(fontScale)
    }
    MaterialTheme(
        colorScheme = SelenaColorScheme,
        typography = typography,
        content = content
    )
}

private fun TextStyle.scaled(factor: Float): TextStyle =
    copy(fontSize = fontSize * factor, lineHeight = lineHeight * factor)

private fun scaledTypography(factor: Float): Typography = with(SelenaTypography) {
    copy(
        displayLarge = displayLarge.scaled(factor),
        displayMedium = displayMedium.scaled(factor),
        displaySmall = displaySmall.scaled(factor),
        headlineLarge = headlineLarge.scaled(factor),
        headlineMedium = headlineMedium.scaled(factor),
        headlineSmall = headlineSmall.scaled(factor),
        titleLarge = titleLarge.scaled(factor),
        titleMedium = titleMedium.scaled(factor),
        titleSmall = titleSmall.scaled(factor),
        bodyLarge = bodyLarge.scaled(factor),
        bodyMedium = bodyMedium.scaled(factor),
        bodySmall = bodySmall.scaled(factor),
        labelLarge = labelLarge.scaled(factor),
        labelMedium = labelMedium.scaled(factor),
        labelSmall = labelSmall.scaled(factor)
    )
}
