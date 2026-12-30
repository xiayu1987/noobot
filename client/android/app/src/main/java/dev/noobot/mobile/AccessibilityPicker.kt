/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role

internal object AccessibilityCategories {
    val optional = AccessibilityContract.categories.values.distinct() - AccessibilityScope.snapshotCategory
    val initial = setOf(AccessibilityScope.snapshotCategory, "nodes", "text")
    fun label(name: String) = Strings.text(labels.getValue(name))
    private val labels = mapOf(
            "read" to R.string.accessibility_read, "nodes" to R.string.accessibility_nodes,
            "text" to R.string.accessibility_text, "gestures" to R.string.accessibility_gestures,
            "system" to R.string.accessibility_system, "capture" to R.string.accessibility_capture,
            "assistive" to R.string.accessibility_assistive
    )
}

@Composable
internal fun protectTouches() {
    val view = LocalView.current
    DisposableEffect(view) {
        val previous = view.filterTouchesWhenObscured
        view.filterTouchesWhenObscured = true
        onDispose { view.filterTouchesWhenObscured = previous }
    }
}

@Composable
internal fun accessOption(label: String, checked: Boolean, change: (Boolean) -> Unit) {
    optionRow(checked, Modifier.toggleable(checked, role = Role.Checkbox, onValueChange = change)) {
        Checkbox(checked, onCheckedChange = null)
        Text(label, style = MaterialTheme.typography.bodyMedium)
    }
}

internal data class AccessChoices(
    val title: Int, val names: List<String>, val initial: Set<String>,
    val confirm: Int = R.string.confirm, val label: (String) -> String = { it },
    val canConfirm: (Set<String>) -> Boolean = { it.isNotEmpty() },
    val apply: (Set<String>) -> Unit,
)

@Composable
internal fun accessPicker(choices: AccessChoices, dismiss: () -> Unit) {
    var selected by remember(choices) { mutableStateOf(choices.initial) }
    AlertDialog(
        onDismissRequest = dismiss,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        title = { Text(Strings.text(choices.title), style = MaterialTheme.typography.titleLarge) },
        text = {
            protectTouches()
            LazyColumn(verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
                items(choices.names, key = { it }) { name ->
                    accessOption(choices.label(name), name in selected) {
                        selected = if (it) selected + name else selected - name
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = choices.canConfirm(selected),
                onClick = { dismiss(); choices.apply(selected) }) { Text(Strings.text(choices.confirm)) }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(Strings.text(R.string.cancel)) } },
    )
}
