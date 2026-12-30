/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.accessibility.AccessibilityEvent
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

class NoobotAccessibilityService : AccessibilityService() {
    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_OFF) consent.suspend()
            else consent.restore()
        }
    }
    private val ui by lazy { UiInteraction(this) }
    private val presentation by lazy { ApprovalPanel(this) }
    private val consent by lazy { AccessibilityConsent(this, ::unlocked) { ui.reset() } }
    private var registered = false

    override fun onServiceConnected() {
        super.onServiceConnected()
        android.util.Log.i("NoobotUI", "accessibility service connected: $packageName")
        service = this
        consent.suspend()
        if (!registered) {
            registerReceiver(screen, IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_SCREEN_ON)
            })
            registered = true
        }
        consent.restore()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val apps = targets()
        if (apps.isEmpty()) return
        val source = event.packageName?.toString()
        val changedWindow = source != packageName && event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
        if (source in apps || changedWindow) {
            if (source in apps && source != null) ui.event(source, event.windowId, event.eventType, event.eventTime)
            else ui.changed()
        }
    }
    override fun onInterrupt() = stopSession(this)
    override fun onUnbind(intent: Intent): Boolean {
        android.util.Log.i("NoobotUI", "accessibility service unbound: $packageName")
        disconnect()
        return super.onUnbind(intent)
    }
    override fun onDestroy() {
        android.util.Log.i("NoobotUI", "accessibility service destroyed: $packageName")
        disconnect()
        super.onDestroy()
    }
    private fun disconnect() {
        presentation.close()
        if (service === this) {
            consent.suspend()
            service = null
        }
        if (registered) unregisterReceiver(screen)
        registered = false
    }
    private fun unlocked() = getSystemService(PowerManager::class.java).isInteractive &&
        !getSystemService(KeyguardManager::class.java).isKeyguardLocked

    companion object {
        private val main = Handler(Looper.getMainLooper())
        private val writer = Executors.newSingleThreadExecutor()
        @Volatile private var service: NoobotAccessibilityService? = null
        @JvmStatic fun session() = service?.consent?.active?.id.orEmpty()
        fun targets() = service?.consent?.active?.scopes?.keys.orEmpty()
        fun connected() = service != null
        fun stopSession(context: Context) {
            AccessibilityConsentStore(context).pause()
            service?.consent?.suspend()
        }
        fun resumeRemembered(chosen: Set<String>) = service?.consent?.resume(chosen) == true
        fun authorize(app: String, permanent: Boolean, categories: Set<String>) =
            service?.consent?.authorize(app, permanent, categories) == true
        fun revokeAll(context: Context) {
            AccessibilityConsentStore(context).clear()
            service?.consent?.suspend()
        }
        fun revoke(context: Context, app: String) = service?.consent?.revoke(app)
            ?: AccessibilityConsentStore(context).remove(app)
        @JvmStatic fun request(directory: File, id: String, payload: JSONObject) {
            main.post { DeviceRequest(directory, id, payload).run() }
        }
    }
    private class DeviceRequest(val directory: File, val id: String, val payload: JSONObject) {
        val current = service
        val token = current?.consent?.active
        val pending = File(directory, "$id.pending")
        fun valid(): Boolean {
            val active = token != null && token === current?.consent?.active && current === service
            val lease = UiRequest.validLease(payload.optString("operation"), payload.opt("expiresAt"), System.currentTimeMillis())
            return active && current?.unlocked() == true && token?.id == payload.optString("session") &&
                lease && pending.isFile
        }
        fun run() {
            val op = payload.optString("operation")
            if (!UiRequest.accepts(op, payload.keys().asSequence().associateWith { payload.get(it) }))
                return finish(uiError("UI_INVALID_PARAMETERS"))
            if (current == null || token == null || !valid()) return finish(uiError("UI_ACCESS_DENIED"))
            if (op == AccessibilityContract.presentationOperation) {
                return current.presentation.show(payload, ::valid, ::finish)
            }
            current.presentation.refresh()
            if (current.presentation.visible) return finish(uiError("UI_BUSY"))
            current.ui.run(token.scopes, payload, ::valid, ::finish)
        }
        private fun finish(result: JSONObject) {
            writer.execute {
                try {
                    if (pending.isFile) {
                        val invalidated = token !== current?.consent?.active ||
                            result.getInt("exitCode") == 0 && !valid()
                        val safe = if (invalidated) uiError("UI_RESULT_UNKNOWN") else result
                        ExecutionBridge.complete(directory, id, safe)
                        if (!pending.isFile) File(directory, "$id.result.json").delete()
                    } else ExecutionBridge.writeState(directory, id, "unknown", "ui_cancelled")
                } catch (failure: java.io.IOException) {
                    android.util.Log.e("NoobotUI", "Cannot publish result", failure)
                }
            }
        }
    }
}
