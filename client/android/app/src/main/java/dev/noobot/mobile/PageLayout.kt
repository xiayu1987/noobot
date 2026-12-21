/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable
internal fun pageHeader(title: String, back: (() -> Unit)? = null, action: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().padding(
            start = if (back == null) Spacing.inset else Spacing.item,
            end = Spacing.group, top = Spacing.compact, bottom = Spacing.compact,
        ),
        horizontalArrangement = Arrangement.spacedBy(Spacing.item),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (back != null) IconButton(onClick = back) {
            Icon(painterResource(R.drawable.ic_back), Strings.text(R.string.return_page))
        }
        Text(
            title,
            modifier = Modifier.weight(1f).semantics { heading() },
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.titleLarge,
        )
        action()
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun environmentPage(
    title: String,
    back: () -> Unit,
    content: @Composable () -> Unit,
) {
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding()) {
            pageHeader(title, back)
            pageBody(content)
        }
    }
}

@Composable
private fun pageBody(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth()
            .verticalScroll(rememberScrollState()).padding(Spacing.inset),
        verticalArrangement = Arrangement.spacedBy(Spacing.group),
    ) { content() }
}

@Composable
internal fun Modifier.formBody() = widthIn(max = Spacing.formWidth).fillMaxWidth()
    .verticalScroll(rememberScrollState()).padding(Spacing.inset)

@Composable
internal fun actionDialog(
    title: String,
    onDismissRequest: () -> Unit,
    content: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: @Composable (() -> Unit)? = null,
) {
    AlertDialog(
        onDismissRequest = onDismissRequest,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(Spacing.group)) { content() }
        },
        confirmButton = confirmButton,
        dismissButton = dismissButton,
    )
}

internal data class Confirmation(val title: String, val message: String)

@Composable
internal fun confirmAction(
    prompt: Confirmation, confirm: String, destructive: Boolean,
    dismiss: () -> Unit, onConfirm: () -> Unit,
) {
    actionDialog(prompt.title, dismiss, content = { Text(prompt.message) },
        confirmButton = {
            TextButton(onClick = { dismiss(); onConfirm() }) {
                val colors = MaterialTheme.colorScheme
                Text(confirm, color = if (destructive) colors.error else colors.primary)
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(Strings.text(R.string.cancel)) } },
    )
}

@Composable
internal fun panelWindow(close: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false), content = content)
}

@Composable
internal fun panelDialog(title: String, closeLabel: String, close: () -> Unit, content: @Composable () -> Unit) {
    panelWindow(close) {
        sidePanel(close) {
            pageHeader(title) { TextButton(onClick = close) { Text(closeLabel) } }
            content()
        }
    }
}

@Composable
private fun sidePanel(close: () -> Unit, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxSize()) {
        Spacer(Modifier.weight(1f).fillMaxHeight().clearAndSetSemantics {}.clickable(
            interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = close,
        ))
        Surface(Modifier.widthIn(max = Spacing.panelWidth).fillMaxWidth().fillMaxHeight()) {
            Column(Modifier.safeDrawingPadding()) { content() }
        }
    }
}
