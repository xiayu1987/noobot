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
    override fun onInterrupt() = stopSession()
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
        fun stopSession(context: Context? = service) {
            context?.let { AccessibilityConsentStore(it).paused = true }
            service?.consent?.suspend()
        }
        fun resumeRemembered(chosen: Set<String>) = service?.consent?.resume(chosen) == true
        fun authorize(app: String, permanent: Boolean, categories: Set<String>) =
            service?.consent?.authorize(app, permanent, categories) == true
        fun revokeAll(context: Context) {
            AccessibilityConsentStore(context).clear()
            stopSession()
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
            val lease = payload.optLong("expiresAt") - System.currentTimeMillis() in 1L..maxLeaseMs
            return active && current?.unlocked() == true && token?.id == payload.optString("session") &&
                lease && pending.isFile
        }
        fun run() {
            val app = runCatching {
                val root = if (payload.has("windowId"))
                    current?.windows?.singleOrNull { it.id == payload.getInt("windowId") }?.root
                else current?.rootInActiveWindow
                root?.packageName?.toString()
            }.getOrNull()
            val scope = token?.scopes?.get(app)
            if (!valid() || current == null || scope == null) finish(uiError("UI_ACCESS_DENIED"))
            else if (!scope.allows(payload.optString("operation"))) finish(uiError("UI_CAPABILITY_DENIED")
                .put("requiredCategory", AccessibilityContract.categories[payload.optString("operation")]))
            else current.ui.run(requireNotNull(app), payload, ::valid, ::finish)
        }
        private fun finish(result: JSONObject) {
            if (payload.optString("operation") == "capabilities" && result.optInt("exitCode", 1) == 0) {
                val scopes = token?.scopes.orEmpty()
                result.put("authorization", JSONObject().apply {
                    scopes.forEach { (app, scope) -> put(app, JSONObject()
                        .put("categories", org.json.JSONArray(scope.categories.toList()))
                        .put("persistent", scope.deadline == Long.MAX_VALUE)
                        .put("remainingMs", if (scope.deadline == Long.MAX_VALUE) JSONObject.NULL
                            else (scope.deadline - android.os.SystemClock.elapsedRealtime()).coerceAtLeast(0))) }
                })
            }
            writer.execute {
                try {
                    if (pending.isFile) {
                        val safe = if (token !== current?.consent?.active) uiError("UI_RESULT_UNKNOWN") else result
                        ExecutionBridge.complete(directory, id, safe)
                        if (!pending.isFile) File(directory, "$id.result.json").delete()
                    } else ExecutionBridge.writeState(directory, id, "unknown", "ui_cancelled")
                } catch (failure: java.io.IOException) {
                    android.util.Log.e("NoobotUI", "Cannot publish result", failure)
                }
            }
        }
        private companion object { const val maxLeaseMs = 60_000L }
    }
}
