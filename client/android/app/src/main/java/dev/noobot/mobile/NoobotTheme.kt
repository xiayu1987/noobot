/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.TextButton
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

private const val LIGHT_PRIMARY = 0xFF215A91
private const val LIGHT_CONTAINER = 0xFFE0EDF8
private const val LIGHT_ON_CONTAINER = 0xFF203C55
private const val LIGHT_SURFACE = 0xFFFAFCFE
private const val LIGHT_ON_SURFACE = 0xFF162B3C
private const val LIGHT_MUTED = 0xFF475D70
private const val LIGHT_HIGH = 0xFFF0F5FA
private const val LIGHT_HIGHEST = 0xFFE6EFF7
private const val LIGHT_OUTLINE = 0xFF71869A
private const val LIGHT_BORDER = 0xFFD5E1EC
private const val DARK_PRIMARY = 0xFFACD1F3
private const val DARK_ON_PRIMARY = 0xFF0F324F
private const val DARK_CONTAINER = 0xFF29455F
private const val DARK_ON_CONTAINER = 0xFFDCEEFF
private const val DARK_SURFACE = 0xFF101820
private const val DARK_ON_SURFACE = 0xFFE5EFF8
private const val DARK_MUTED = 0xFFB7C8D6
private const val DARK_HIGH = 0xFF1B2936
private const val DARK_HIGHEST = 0xFF233441
private const val DARK_OUTLINE = 0xFF879BAE
private const val DARK_BORDER = 0xFF35495A

private val light = lightColorScheme(
    primary = Color(LIGHT_PRIMARY),
    onPrimary = Color.White,
    secondaryContainer = Color(LIGHT_CONTAINER),
    onSecondaryContainer = Color(LIGHT_ON_CONTAINER),
    surface = Color(LIGHT_SURFACE),
    surfaceContainer = Color(LIGHT_HIGH),
    surfaceTint = Color(LIGHT_PRIMARY),
    inversePrimary = Color(DARK_PRIMARY),
    onSurface = Color(LIGHT_ON_SURFACE),
    onSurfaceVariant = Color(LIGHT_MUTED),
    surfaceContainerHigh = Color(LIGHT_HIGH),
    surfaceContainerHighest = Color(LIGHT_HIGHEST),
    outline = Color(LIGHT_OUTLINE),
    outlineVariant = Color(LIGHT_BORDER),
)

private val dark = darkColorScheme(
    primary = Color(DARK_PRIMARY),
    onPrimary = Color(DARK_ON_PRIMARY),
    secondaryContainer = Color(DARK_CONTAINER),
    onSecondaryContainer = Color(DARK_ON_CONTAINER),
    surface = Color(DARK_SURFACE),
    surfaceContainer = Color(DARK_HIGH),
    surfaceTint = Color(DARK_PRIMARY),
    inversePrimary = Color(LIGHT_PRIMARY),
    onSurface = Color(DARK_ON_SURFACE),
    onSurfaceVariant = Color(DARK_MUTED),
    surfaceContainerHigh = Color(DARK_HIGH),
    surfaceContainerHighest = Color(DARK_HIGHEST),
    outline = Color(DARK_OUTLINE),
    outlineVariant = Color(DARK_BORDER),
)

@Composable
internal fun noobotTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) dark else light) {
        Surface(Modifier.fillMaxSize(), content = content)
    }
}

@Composable
internal fun pageHeader(title: String, back: () -> Unit, action: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Spacing.item, vertical = Spacing.compact),
        horizontalArrangement = Arrangement.spacedBy(Spacing.item),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onClick = back) { Text(Strings.text(R.string.return_page)) }
        Text(
            title,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.titleMedium,
        )
        action()
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun infoPanel(content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Column(Modifier.padding(Spacing.inset), verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
            ProvideTextStyle(MaterialTheme.typography.bodyMedium, content)
        }
    }
}

@Composable
internal fun environmentAction(
    label: String,
    enabled: Boolean = true,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    OutlinedButton(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        onClick = onClick,
        enabled = enabled,
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = colors.surface,
            contentColor = if (destructive) colors.error else colors.primary,
        ),
    ) {
        Text(label, textAlign = TextAlign.Center)
    }
}

@Composable
internal fun caption(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
