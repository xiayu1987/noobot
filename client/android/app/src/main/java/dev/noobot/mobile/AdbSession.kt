/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.UUID
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject

internal data class Review(val id: String, val command: String, val until: Long, val session: String)

internal enum class AdbApprovalMode {
    UNSELECTED,
    CONFIRM_EACH_COMMAND,
    ALWAYS_ALLOW,
}

private const val CONNECT_TIMEOUT_MS = 45_000L
private const val COMMAND_TIMEOUT_MS = 30_000L
private const val MAX_COMMAND_LENGTH = 4096
private const val PAIRING_STATE = "adb-pairing"
private const val PAIRING_NONCE = "nonce"
private const val PAIRING_DEADLINE = "deadline"

private fun Review.hasLease(context: Context) = ExecutionBridge.root(context).resolve("$id.pending").isFile

private fun Review.validRequest(context: Context, wait: Long): Boolean {
    val validText = command.isNotBlank() && command.length <= MAX_COMMAND_LENGTH
    val unsafeText = command.any {
        (it.isISOControl() && it != '\n') || Character.getType(it) == Character.FORMAT.toInt()
    }
    return hasLease(context) && wait in 1..AdbNotice.REQUEST_WAIT_MS && validText && !unsafeText
}

@Suppress("TooManyFunctions")
internal object AdbSession {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var connection: AdbTransport? = null
    private var epoch = ""
    private var approvalEpoch = ""
    private var active: Review? = null
    private var application: Context? = null
    val review = MutableStateFlow<Review?>(null)
    val status = MutableStateFlow(R.string.adb_off)
    val approvalMode = MutableStateFlow(AdbApprovalMode.UNSELECTED)

    @JvmStatic @Synchronized fun sessionId() = epoch

    @Synchronized fun isConnected() = epoch.isNotEmpty() && connection?.isConnected == true

    @JvmStatic @Synchronized fun connectedSession() = if (ready()) epoch else ""

    private fun ready(): Boolean {
        val transport = connection ?: return false
        val app = checkNotNull(application)
        review.value?.let { if (!it.hasLease(app)) reject(app, it) }
        val available = transport.isConnected && active?.hasLease(app) != false
        if (!available) disconnect()
        return available
    }

    @Synchronized fun disconnect() {
        epoch = ""
        approvalEpoch = ""
        approvalMode.value = AdbApprovalMode.UNSELECTED
        status.value = R.string.adb_off
        val old = connection
        connection = null
        application?.let { context ->
            review.value?.let { reject(context, it) }
            active?.let {
                ExecutionBridge.writeState(ExecutionBridge.root(context), it.id, "unknown", "adb_interrupted")
            }
            active = null
            AdbNotice.cancel(context)
            context.getSharedPreferences(PAIRING_STATE, Context.MODE_PRIVATE).edit().clear().apply()
        }
        if (old != null) Thread { runCatching { old.disconnect() } }.start()
    }

    @Synchronized fun forget(context: Context) {
        application = context.applicationContext
        disconnect()
        status.value = runCatching { AdbTransport.forget(context) }.fold(
            { R.string.adb_forgotten }, {
                android.util.Log.e("NoobotExecution", "Could not delete ADB connection information", it)
                R.string.adb_forget_error
            })
    }

    @Synchronized fun begin(context: Context) {
        application = context.applicationContext
        disconnect()
        val nonce = UUID.randomUUID().toString()
        if (!AdbNotice.show(context, R.string.adb_wait, nonce)) {
            status.value = R.string.adb_notifications
            return
        }
        context.getSharedPreferences(PAIRING_STATE, Context.MODE_PRIVATE).edit()
            .putString(PAIRING_NONCE, nonce)
            .putLong(PAIRING_DEADLINE, System.currentTimeMillis() + AdbNotice.PAIRING_MS)
            .apply()
        status.value = R.string.adb_wait
        main.postDelayed({
            synchronized(this) {
                val prefs = context.getSharedPreferences(PAIRING_STATE, Context.MODE_PRIVATE)
                if (prefs.getString(PAIRING_NONCE, null) == nonce) disconnect()
            }
        }, AdbNotice.PAIRING_MS)
    }

    private fun acceptPairing(context: Context, code: String, nonce: String): Boolean {
        val prefs = context.getSharedPreferences(PAIRING_STATE, Context.MODE_PRIVATE)
        val storedNonce = prefs.getString(PAIRING_NONCE, null)
        val deadline = prefs.getLong(PAIRING_DEADLINE, 0L)
        return when {
            nonce.isEmpty() || storedNonce != nonce -> false
            deadline <= System.currentTimeMillis() -> {
                application = context.applicationContext
                disconnect()
                status.value = R.string.adb_pair_error
                AdbNotice.show(context, status.value)
                false
            }
            !code.matches(Regex("[0-9]{6}")) -> {
                begin(context)
                false
            }
            else -> true
        }
    }

    @Synchronized fun connect(context: Context, code: String? = null, nonce: String = "") {
        if (code != null && !acceptPairing(context, code, nonce)) return
        val app = context.applicationContext
        application = app
        disconnect()
        val attempt = UUID.randomUUID().toString()
        epoch = attempt
        status.value = R.string.adb_busy
        AdbNotice.show(app, R.string.adb_busy)
        main.postDelayed({
            synchronized(this) {
                if (epoch == attempt && connection == null) {
                    disconnect()
                    status.value = R.string.adb_failed
                    AdbNotice.show(app, status.value)
                }
            }
        }, CONNECT_TIMEOUT_MS)
        io.execute {
            if (sessionId() != attempt) return@execute
            val client = AdbTransport()
            val ok = runCatching { client.open(app, code) { sessionId() == attempt } }
                .onFailure { android.util.Log.w("NoobotExecution", "ADB connection failed", it) }
                .isSuccess
            synchronized(this) {
                if (attempt == epoch && ok) {
                    connection = client
                    approvalEpoch = attempt
                    approvalMode.value = AdbApprovalMode.UNSELECTED
                    status.value = R.string.adb_ready
                } else {
                    runCatching { client.disconnect() }
                    if (attempt != epoch) return@execute
                    epoch = ""
                    status.value = client.failureMessage
                }
                if (status.value == R.string.adb_ready) {
                    AdbNotice.show(app, R.string.adb_choose_mode)
                    AdbAuthorizationActivity.launch(app)
                } else {
                    AdbNotice.show(app, status.value)
                }
            }
        }
    }

    @Synchronized fun chooseApprovalMode(mode: AdbApprovalMode) {
        val app = application ?: return
        if (mode == AdbApprovalMode.UNSELECTED || approvalEpoch != epoch || !ready()) return
        approvalMode.value = mode
        AdbNotice.cancel(app)
    }

    @Suppress("ReturnCount")
    @JvmStatic @Synchronized fun request(context: Context, id: String, value: JSONObject) {
        val command = value.optString("command")
        val until = value.optLong("expiresAt")
        val item = Review(id, command, until, value.optString("session"))
        val wait = until - System.currentTimeMillis()
        val occupied = review.value != null || active != null
        val available = item.session == epoch && ready()
        if (!item.validRequest(context, wait) || occupied || !available) {
            ExecutionBridge.complete(ExecutionBridge.root(context), id, JSONObject().put("error", "adb_unavailable"))
            return
        }
        review.value = item
        if (approvalMode.value == AdbApprovalMode.UNSELECTED || approvalEpoch != epoch) {
            reject(context, item, "adb_authorization_required")
            AdbNotice.show(context, R.string.adb_choose_mode)
            return
        }
        if (approvalMode.value == AdbApprovalMode.ALWAYS_ALLOW) {
            execute(context.applicationContext, item)
            return
        }
        val notified = AdbNotice.show(context, R.string.adb_review, reviewId = item.id)
        val opened = AdbApprovalActivity.launch(context, item.id)
        if (!opened && !notified) return reject(context, item)
        main.postDelayed({ reject(context, item) }, wait)
    }

    @Synchronized fun reject(context: Context, item: Review, error: String = "adb_not_approved") {
        if (review.value !== item) return
        review.value = null
        AdbNotice.cancel(context)
        ExecutionBridge.complete(ExecutionBridge.root(context), item.id, JSONObject().put("error", error))
    }

    @Synchronized fun approve(context: Context, item: Review) {
        execute(context.applicationContext, item)
    }

    @Synchronized private fun execute(context: Context, item: Review) {
        if (review.value !== item) return
        val validSession = item.session == epoch && item.until > System.currentTimeMillis()
        if (!validSession || !ready() || review.value !== item) {
            reject(context, item)
            return
        }
        val client = checkNotNull(connection)
        review.value = null
        active = item
        AdbNotice.cancel(context)
        main.postDelayed({ synchronized(this) { if (active === item) disconnect() } }, COMMAND_TIMEOUT_MS)
        io.execute {
            val result = runCatching {
                check(connectedSession() == item.session)
                check(item.until > System.currentTimeMillis())
                check(item.hasLease(context))
                client.runShell(item.command)
            }.getOrNull()
            synchronized(this) {
                if (active !== item) return@execute
                if (result == null || !item.hasLease(context)) {
                    disconnect()
                    return@execute
                }
                ExecutionBridge.complete(ExecutionBridge.root(context), item.id, JSONObject()
                    .put("stdout", result.stdout).put("stderr", result.stderr).put("exitCode", result.exitCode))
                active = null
            }
        }
    }
}
