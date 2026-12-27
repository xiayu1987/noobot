/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.content.res.ColorStateList
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density

internal class ApprovalPanel(private val context: Context) {
    private val density = Density(context)
    private val colors = NoobotPalette.colors(context.resources.configuration.isNightModeActive)

    fun create(message: String, reusable: Boolean, answer: (Boolean, Boolean) -> Unit) = ScrollView(context).apply {
        val inset = with(density) { Spacing.inset.roundToPx() }
        setBackgroundColor(colors.surfaceContainerLow.toArgb())
        val panel = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(inset, inset, inset, inset)
        }
        panel.addView(TextView(context).apply {
            text = message
            setTextColor(colors.onSurface.toArgb())
            setPadding(0, 0, 0, with(density) { Spacing.row.roundToPx() })
        })
        panel.addView(action(R.string.ui_deny) { answer(false, false) })
        panel.addView(action(R.string.ui_allow) { answer(true, false) })
        if (reusable) panel.addView(action(R.string.ui_allow_task) { answer(true, true) })
        addView(panel)
    }

    private fun action(label: Int, select: () -> Unit) = Button(context).apply {
        filterTouchesWhenObscured = true
        isAllCaps = false
        setSingleLine(false)
        minimumHeight = with(density) { Spacing.buttonHeight.roundToPx() }
        backgroundTintList = ColorStateList.valueOf(colors.primaryContainer.toArgb())
        setTextColor(colors.onPrimaryContainer.toArgb())
        setText(label)
        setOnClickListener { select() }
    }
}
