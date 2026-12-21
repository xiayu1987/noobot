/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Shapes
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val noobotShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

private val noobotTypography = Typography().run {
    copy(
        headlineSmall = headlineSmall.copy(fontWeight = FontWeight.Bold),
        titleLarge = titleLarge.copy(fontWeight = FontWeight.SemiBold),
        titleMedium = titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelLarge = labelLarge.copy(fontWeight = FontWeight.SemiBold),
    )
}

private const val LIGHT_PRIMARY = 0xFF215A91
private const val LIGHT_CONTAINER = 0xFFE0EDF8
private const val LIGHT_ON_CONTAINER = 0xFF203C55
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
private const val DARK_ON_SURFACE = 0xFFE5EFF8
private const val DARK_MUTED = 0xFFB7C8D6
private const val DARK_CARD = 0xFF15212C
private const val DARK_HIGH = 0xFF1B2936
private const val DARK_HIGHEST = 0xFF233441
private const val DARK_OUTLINE = 0xFF879BAE
private const val DARK_BORDER = 0xFF35495A

private val light = lightColorScheme(
    primary = Color(LIGHT_PRIMARY),
    onPrimary = Color.White,
    secondary = Color(LIGHT_MUTED),
    primaryContainer = Color(LIGHT_CONTAINER),
    onPrimaryContainer = Color(LIGHT_ON_CONTAINER),
    secondaryContainer = Color(LIGHT_CONTAINER),
    onSecondaryContainer = Color(LIGHT_ON_CONTAINER),
    surfaceContainerLow = Color.White,
    surfaceVariant = Color(LIGHT_HIGHEST),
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
    secondary = Color(DARK_MUTED),
    primaryContainer = Color(DARK_CONTAINER),
    onPrimaryContainer = Color(DARK_ON_CONTAINER),
    secondaryContainer = Color(DARK_CONTAINER),
    onSecondaryContainer = Color(DARK_ON_CONTAINER),
    surfaceContainerLow = Color(DARK_CARD),
    surfaceVariant = Color(DARK_HIGHEST),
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
    val base = if (isSystemInDarkTheme()) dark else light
    val surface = colorResource(R.color.noobot_surface)
    MaterialTheme(
        colorScheme = base.copy(surface = surface, background = surface, onBackground = base.onSurface),
        shapes = noobotShapes,
        typography = noobotTypography,
    ) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background, content = content)
    }
}

@Composable
internal fun environmentStatus(
    title: String?,
    label: String? = null,
    busy: Boolean = false,
    details: @Composable () -> Unit = {},
) {
    infoPanel(highlight = title != null) {
        label?.let { Text(it, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
        title?.let {
            Text(it, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        details()
    }
}

@Composable
internal fun infoPanel(highlight: Boolean = false, gap: Dp = Spacing.item, content: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = if (highlight) colors.primaryContainer else colors.surfaceContainerLow,
        contentColor = if (highlight) colors.onPrimaryContainer else colors.onSurface,
        border = if (highlight) null else BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(Spacing.inset), verticalArrangement = Arrangement.spacedBy(gap)) {
            ProvideTextStyle(MaterialTheme.typography.bodyMedium, content)
        }
    }
}

@Composable
internal fun statusTitle(text: String, modifier: Modifier = Modifier, destructive: Boolean = false) {
    Text(text, style = MaterialTheme.typography.titleMedium,
        color = if (destructive) MaterialTheme.colorScheme.error else Color.Unspecified,
        modifier = modifier.semantics { heading() })
}

@Composable
internal fun optionRow(selected: Boolean, interaction: Modifier, content: @Composable RowScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.medium,
        color = if (selected) colors.primaryContainer else colors.surfaceContainerLow,
        contentColor = if (selected) colors.onPrimaryContainer else colors.onSurface,
        border = BorderStroke(1.dp, if (selected) colors.primary else colors.outlineVariant)) {
        Row(
            Modifier.fillMaxWidth().then(interaction)
                .heightIn(min = Spacing.buttonHeight).padding(horizontal = Spacing.group, vertical = Spacing.row),
            horizontalArrangement = Arrangement.spacedBy(Spacing.item),
            verticalAlignment = Alignment.CenterVertically,
            content = content,
        )
    }
}

@Composable
internal fun settingsRow(
    label: String, detail: String? = null, checked: Boolean? = null,
    enabled: Boolean = true, actionLabel: String? = null, onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    optionRow(checked == true, Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)) {
        if (checked != null) androidx.compose.material3.Checkbox(checked = checked, onCheckedChange = null)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
            Text(label, style = MaterialTheme.typography.titleMedium)
            detail?.let { caption(it) }
        }
        val tint = if (enabled) colors.primary else colors.onSurfaceVariant
        if (actionLabel == null) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = tint)
        else Text(actionLabel, style = MaterialTheme.typography.labelLarge, color = tint)
    }
}

@Composable
internal fun commandBlock(command: String) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        Text(command, Modifier.padding(Spacing.group), style = MaterialTheme.typography.bodyMedium,
            fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
internal fun errorNotice(message: String, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        shape = MaterialTheme.shapes.medium,
        color = colors.errorContainer,
        contentColor = colors.onErrorContainer,
    ) {
        Text(message, Modifier.padding(Spacing.group), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun primaryAction(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = Spacing.buttonHeight),
        shape = MaterialTheme.shapes.medium,
    ) { Text(label, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium) }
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
        modifier = Modifier.fillMaxWidth().heightIn(min = Spacing.buttonHeight),
        onClick = onClick,
        enabled = enabled,
        shape = MaterialTheme.shapes.medium,
        border = BorderStroke(1.dp, if (destructive && enabled) colors.error else colors.outlineVariant),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = colors.surfaceContainerLow,
            contentColor = if (destructive) colors.error else colors.primary,
        ),
    ) {
        Text(label, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
internal fun caption(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
