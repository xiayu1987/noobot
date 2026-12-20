/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

internal fun ComponentActivity.installSecureDialog(
    onBack: () -> Unit,
    content: @Composable () -> Unit,
) {
    window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() = onBack()
    })
    setContent { noobotTheme { content() } }
}

@Composable
internal fun adbAuthorizationDialog(
    onDismissRequest: () -> Unit,
    content: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: @Composable (() -> Unit)? = null,
) {
    AlertDialog(
        onDismissRequest = onDismissRequest,
        title = { Text(Strings.text(R.string.adb_authorization_title)) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(Spacing.group),
            ) { content() }
        },
        confirmButton = confirmButton,
        dismissButton = dismissButton,
    )
}

@Composable
internal fun adbDialogAction(label: Int, onClick: () -> Unit) {
    TextButton(onClick = onClick) { Text(Strings.text(label)) }
}
