/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.ui.Modifier
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

internal object AdbNotice {
    const val PAIRING_MS = 600_000L
    const val REQUEST_WAIT_MS = 600_000L
    private const val CHANNEL = "wireless-debugging"
    private const val ID = 3187
    private const val STATUS_NOTICE_MS = 120_000L

    fun cancel(context: Context) =
        context.getSystemService(NotificationManager::class.java).cancel(ID)

    @Suppress("LongMethod")
    fun show(
        context: Context,
        message: Int,
        nonce: String? = null,
        reviewId: String? = null,
    ): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        val title = Strings.text(R.string.adb_env)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_HIGH)
        )
        val channelEnabled =
            manager.getNotificationChannel(CHANNEL)?.importance !=
                NotificationManager.IMPORTANCE_NONE
        if (!manager.areNotificationsEnabled() || !channelEnabled) return false
        val notice =
            Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_noobot)
                .setContentTitle(title)
                .setContentText(Strings.text(message))
                .setVisibility(Notification.VISIBILITY_SECRET)
                .setTimeoutAfter(
                    when {
                        nonce != null -> PAIRING_MS
                        message == R.string.adb_review -> REQUEST_WAIT_MS
                        else -> STATUS_NOTICE_MS
                    }
                )
        if (nonce != null) {
            val intent = Intent(context, AdbReply::class.java).setAction(nonce)
            val reply =
                PendingIntent.getBroadcast(
                    context,
                    ID,
                    intent,
                    PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_ONE_SHOT,
                )
            val label = Strings.text(R.string.adb_code)
            notice.addAction(
                Notification.Action.Builder(null, label, reply)
                    .setAuthenticationRequired(true)
                    .addRemoteInput(
                        RemoteInput.Builder("code")
                            .setLabel(label)
                            .setAllowFreeFormInput(true)
                            .build()
                    )
                    .build()
            )
        } else if (reviewId != null) {
            val intent = Intent(context, AdbApprovalActivity::class.java)
                .putExtra(AdbApprovalActivity.REVIEW_ID, reviewId)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            notice.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    ID,
                    intent,
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            )
        } else {
            notice.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    ID,
                    Intent(context, AdbActivity::class.java),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            )
        }
        manager.notify(ID, notice.build())
        return true
    }
}

class AdbReply : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val nonce = intent.action
        val reply = RemoteInput.getResultsFromIntent(intent)?.getCharSequence("code")
        if (nonce == null || reply == null) {
            AdbNotice.show(context, R.string.adb_pair_error)
            return
        }
        AdbSession.connect(context, reply.toString().trim(), nonce)
    }
}

class AdbActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent { noobotTheme { screen() } }
    }

    @Composable
    private fun screen() {
        val status by AdbSession.status.collectAsState()
        val approvalMode by AdbSession.approvalMode.collectAsState()
        environmentPage(Strings.text(R.string.adb_env), back = { finish() }) {
            infoPanel(highlight = true) {
                statusTitle(Strings.text(status))
                if (status == R.string.adb_busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Text(Strings.text(R.string.adb_guide))
                notificationSettings(status)
            }
            if (status == R.string.adb_ready) approvalSettings(approvalMode)
            else if (status != R.string.adb_busy) infoPanel {
                statusTitle(Strings.text(R.string.adb_pair_steps))
                Text(Strings.text(R.string.adb_pair_system))
                Text(Strings.text(R.string.adb_pair_notice))
            }
            if (
                status != R.string.adb_wait &&
                    status != R.string.adb_busy &&
                    status != R.string.adb_ready
            ) {
                primaryAction(Strings.text(R.string.adb_pair)) { AdbSession.begin(this@AdbActivity) }
                if (remember(status) { AdbTransport.hasIdentity() }) {
                    if (remember(status) { AdbTransport.hasPeerPin(this@AdbActivity) }) {
                        caption(Strings.text(R.string.adb_saved))
                        environmentAction(Strings.text(R.string.adb_connect)) {
                            AdbSession.connect(this@AdbActivity)
                        }
                    } else {
                        errorNotice(Strings.text(R.string.adb_incomplete))
                    }
                }
            } else {
                environmentAction(Strings.text(R.string.adb_disconnect)) { AdbSession.disconnect() }
            }
            forgetConnection()
            developmentSettings()
        }
    }

    @Composable
    private fun forgetConnection() {
        var confirming by remember { mutableStateOf(false) }
        environmentAction(Strings.text(R.string.adb_forget), destructive = true) {
            confirming = true
        }
        if (confirming) AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text(Strings.text(R.string.adb_forget)) },
            text = { Text(Strings.text(R.string.adb_forget_hint)) },
            confirmButton = {
                TextButton(onClick = {
                    confirming = false
                    AdbSession.forget(this@AdbActivity)
                }) { Text(Strings.text(R.string.adb_forget)) }
            },
            dismissButton = {
                TextButton(onClick = { confirming = false }) {
                    Text(Strings.text(R.string.cancel))
                }
            },
        )
    }

    @Composable
    private fun approvalSettings(mode: AdbApprovalMode) {
        infoPanel {
            statusTitle(Strings.text(R.string.adb_authorization_title))
            when (mode) {
                AdbApprovalMode.UNSELECTED -> approvalChoices()
                AdbApprovalMode.CONFIRM_EACH_COMMAND -> {
                    Text(Strings.text(R.string.adb_confirm_each_selected))
                    environmentAction(Strings.text(R.string.adb_always_allow)) {
                        AdbSession.chooseApprovalMode(AdbApprovalMode.ALWAYS_ALLOW)
                    }
                }
                AdbApprovalMode.ALWAYS_ALLOW -> {
                    Text(Strings.text(R.string.adb_always_allow_selected))
                    environmentAction(Strings.text(R.string.adb_revoke_always)) {
                        AdbSession.chooseApprovalMode(AdbApprovalMode.CONFIRM_EACH_COMMAND)
                    }
                }
            }
        }
    }
    @Composable
    private fun notificationSettings(status: Int) {
        if (status == R.string.adb_notifications) {
            TextButton(
                onClick = {
                    startActivity(
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    )
                }
            ) {
                Text(Strings.text(R.string.adb_notification_settings))
            }
        }
    }

    @Composable
    private fun developmentSettings() {
        settingsRow(Strings.text(R.string.adb_settings)) {
            val settings = Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
            startActivity(
                if (settings.resolveActivity(packageManager) != null) settings
                else Intent(Settings.ACTION_SETTINGS)
            )
        }
    }
}
