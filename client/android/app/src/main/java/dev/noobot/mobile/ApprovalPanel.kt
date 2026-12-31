/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.AccessibilityService
import android.app.AlertDialog
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.os.Handler
import android.os.Looper
import android.view.ContextThemeWrapper
import android.view.WindowManager
import org.json.JSONObject

internal class ApprovalPanel(private val context: AccessibilityService) {
    private val handler = Handler(Looper.getMainLooper())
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
        var dialog: AlertDialog? = null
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
            val removed = runCatching { dialog?.dismiss() }.isSuccess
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
                dialog?.let { panel ->
                    runCatching { panel.dismiss() }.onFailure {
                        android.util.Log.e("NoobotUI", "Overlay removal failed", it)
                        return close()
                    }
                }
                dialog = null
            } else if (dialog == null) {
                runCatching {
                    val panel = create(title, request.getString("content"), ::answer)
                    dialog = panel
                    panel.show()
                }.onFailure {
                    android.util.Log.e("NoobotUI", "Overlay unavailable", it)
                    return close()
                }
            }
            handler.postDelayed(::update, 150L)
        }
        update()
    }

    private fun create(title: String, message: String, answer: (Boolean) -> Unit): AlertDialog {
        val themed = ContextThemeWrapper(context, android.R.style.Theme_DeviceDefault_DayNight)
        val dialog = AlertDialog.Builder(themed)
            .setTitle(title)
            .setMessage(message)
            .setCancelable(false)
            .setNegativeButton(R.string.ui_deny, null)
            .setPositiveButton(R.string.ui_allow, null)
            .create()
        requireNotNull(dialog.window).apply {
            setType(WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY)
            addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SECURE)
        }
        dialog.create()
        fun bindAnswer(which: Int, choice: Boolean) {
            dialog.getButton(which).apply {
                filterTouchesWhenObscured = true
                setOnClickListener { answer(choice) }
            }
        }
        bindAnswer(AlertDialog.BUTTON_NEGATIVE, false)
        bindAnswer(AlertDialog.BUTTON_POSITIVE, true)
        return dialog
    }
}
