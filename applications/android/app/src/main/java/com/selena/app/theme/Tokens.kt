package com.selena.app.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Design tokens — DESIGN-v3 §6 (v2 §5 reused, unchanged).
 * Token layers: reference palette -> system roles -> component tokens.
 * No literal hex/dp in components; everything reads these tokens.
 *
 * NOTE (build): IBM Plex Sans Arabic + Inter are self-hosted as woff2 in the
 * sealed prototype (5 files, 174,052 bytes). Android res/font needs TTF/OTF,
 * so the debug APK ships with the platform default font family until TTF
 * conversions of those exact files land. See BUILD-REPORT.md §8.
 */

// Reference palette
val Obsidian = Color(0xFF10100F)
val WarmIvory = Color(0xFFF7F5EF)
val GoldLight = Color(0xFFF4DE8A)
val Gold = Color(0xFFDDB33F)
val GoldDeep = Color(0xFFA97820)
val Muted = Color(0xFFA8A294)
val ErrorRed = Color(0xFFE5484D)
val SuccessGreen = Color(0xFF3FB97F)
val WarningAmber = Color(0xFFE8A33D)

// Five tonal surface tiers (R-colour-2): 6.1 / 12.4 / 18.8 / 25.1 / 31.2 % lightness.
val SurfaceL0 = Color(0xFF10100F)
val SurfaceL1 = Color(0xFF22211D)
val SurfaceL2 = Color(0xFF34312C)
val SurfaceL3 = Color(0xFF45413B)
val SurfaceL4 = Color(0xFF565249)

// Spacing — 4dp grid (4, 8, 12, 16, 24, 32, 48).
val Sp1 = 4.dp
val Sp2 = 8.dp
val Sp3 = 12.dp
val Sp4 = 16.dp
val Sp5 = 24.dp
val Sp6 = 32.dp
val Sp7 = 48.dp // polish P-01: the 48dp touch-target step has a token.

// Shapes: none 0 · xs 4 · small 8 · medium 12 · large 16 · xl 28 · full pill.
val ShapeXs = 4.dp
val ShapeSmall = 8.dp
val ShapeMedium = 12.dp
val ShapeLarge = 16.dp
val ShapeXl = 28.dp

val SelenaColorScheme: ColorScheme = darkColorScheme(
    primary = Gold,
    onPrimary = Obsidian,
    primaryContainer = GoldDeep,
    secondary = GoldLight,
    surface = SurfaceL0,
    surfaceVariant = SurfaceL1,
    surfaceContainerLow = SurfaceL1,
    surfaceContainer = SurfaceL2,
    surfaceContainerHigh = SurfaceL3,
    onSurface = WarmIvory,
    onSurfaceVariant = Muted,
    error = ErrorRed,
    onError = WarmIvory,
    background = SurfaceL0,
    onBackground = WarmIvory
)

// Typography — M3 15-style scale. Assistant prose Body Large 16sp/26sp line
// height (deliberate deviation from the M3 24sp token, DESIGN-v3 §6).
// TODO(fonts): bind IBM Plex Sans Arabic + Inter TTFs here when converted.
val SelenaTypography = Typography(
    displayLarge = TextStyle(fontFamily = FontFamily.Default, fontSize = 57.sp, lineHeight = 64.sp),
    displayMedium = TextStyle(fontFamily = FontFamily.Default, fontSize = 45.sp, lineHeight = 52.sp),
    displaySmall = TextStyle(fontFamily = FontFamily.Default, fontSize = 36.sp, lineHeight = 44.sp),
    headlineLarge = TextStyle(fontFamily = FontFamily.Default, fontSize = 32.sp, lineHeight = 40.sp),
    headlineMedium = TextStyle(fontFamily = FontFamily.Default, fontSize = 28.sp, lineHeight = 36.sp),
    headlineSmall = TextStyle(fontFamily = FontFamily.Default, fontSize = 24.sp, lineHeight = 32.sp),
    titleLarge = TextStyle(fontFamily = FontFamily.Default, fontWeight = FontWeight.Bold, fontSize = 22.sp, lineHeight = 28.sp),
    titleMedium = TextStyle(fontFamily = FontFamily.Default, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 24.sp),
    titleSmall = TextStyle(fontFamily = FontFamily.Default, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontFamily = FontFamily.Default, fontSize = 16.sp, lineHeight = 26.sp),
    bodyMedium = TextStyle(fontFamily = FontFamily.Default, fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = FontFamily.Default, fontSize = 12.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = FontFamily.Default, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = FontFamily.Default, fontSize = 12.sp, lineHeight = 16.sp),
    labelSmall = TextStyle(fontFamily = FontFamily.Default, fontSize = 11.sp, lineHeight = 16.sp)
)
