/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.AccessibilityService
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import org.json.JSONObject
import android.content.res.ColorStateList
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density

internal class ApprovalPanel(private val context: AccessibilityService) {
    private val handler = Handler(Looper.getMainLooper())
    private val manager = context.getSystemService(WindowManager::class.java)
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private var dismiss: ((Boolean?) -> Unit)? = null
    private var checkLease: (() -> Unit)? = null
    val visible get() = dismiss != null
    fun close() { dismiss?.invoke(null) }
    fun refresh() { checkLease?.invoke() }

    fun show(request: JSONObject, valid: () -> Boolean, finish: (JSONObject) -> Unit) {
        refresh()
        if (visible) return finish(uiError("UI_BUSY"))
        val app = request.getString("app")
        val title = context.getString(R.string.ui_review)
        val channel = "noobot_review"
        val tag = request.getString("requestId")
        val remaining = { request.optLong("expiresAt") - System.currentTimeMillis() }
        var view: ScrollView? = null
        var settled = false
        fun canReviewInForeground(): Boolean {
            val active = context.rootInActiveWindow?.packageName?.toString()
            val targets = NoobotAccessibilityService.targets()
            val targetsForeground = app == AccessibilityContract.foregroundTarget
            if (active == context.packageName) return targets.isNotEmpty() && (targetsForeground || app in targets)
            return active in targets && (targetsForeground || active == app)
        }
        fun answer(choice: Boolean?) {
            if (settled) return
            settled = true
            handler.removeCallbacksAndMessages(null)
            dismiss = null
            checkLease = null
            runCatching { notifications.cancel(tag, 1) }.onFailure { android.util.Log.w("NoobotUI", "Notification removal failed", it) }
            val removed = runCatching { view?.let { manager.removeViewImmediate(it) } }.isSuccess
            if (choice == null || !removed || !valid() || !canReviewInForeground()) finish(uiError("UI_CANCELLED"))
            else finish(JSONObject().put("exitCode", 0).put("requestId", tag)
                .put("interactionId", request.getString("interactionId")).put("confirmed", choice))
        }
        dismiss = ::answer
        checkLease = { if (!valid()) close() }
        runCatching {
            notifications.createNotificationChannel(NotificationChannel(channel, title, NotificationManager.IMPORTANCE_DEFAULT))
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
            val notice = Notification.Builder(context, channel).setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setTimeoutAfter(remaining().coerceAtLeast(1L)).setOnlyAlertOnce(true)
            if (open != null) notice.setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))
            notifications.notify(tag, 1, notice.build())
        }.onFailure { android.util.Log.w("NoobotUI", "Notification unavailable") }
        fun update() {
            if (settled) return
            if (!valid()) return close()
            if (!canReviewInForeground()) {
                view?.let { panel ->
                    runCatching { manager.removeViewImmediate(panel) }.onFailure {
                        android.util.Log.e("NoobotUI", "Overlay removal failed", it)
                        return close()
                    }
                }
                view = null
            } else if (view == null) {
                runCatching {
                    val panel = create("$title\n${request.getString("content")}", ::answer)
                    manager.addView(panel, WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SECURE,
                        android.graphics.PixelFormat.TRANSLUCENT))
                    view = panel
                }.onFailure {
                    android.util.Log.e("NoobotUI", "Overlay unavailable", it)
                    return close()
                }
            }
            handler.postDelayed(::update, 150L)
        }
        update()
    }
    private val density = Density(context)
    private val colors = NoobotPalette.colors(context.resources.configuration.isNightModeActive)

    private fun create(message: String, answer: (Boolean) -> Unit) = ScrollView(context).apply {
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
        panel.addView(action(R.string.ui_deny) { answer(false) })
        panel.addView(action(R.string.ui_allow) { answer(true) })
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
