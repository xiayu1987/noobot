/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable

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
