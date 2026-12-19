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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier

internal object AdbNotice {
    const val PAIRING_MS = 600_000L
    const val REVIEW_MS = 600_000L
    private const val CHANNEL = "wireless-debugging"
    private const val ID = 3187
    private const val STATUS_NOTICE_MS = 120_000L

    fun cancel(context: Context) =
        context.getSystemService(NotificationManager::class.java).cancel(ID)

    fun show(context: Context, message: Int, nonce: String? = null): Boolean {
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
                        message == R.string.adb_review -> REVIEW_MS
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
        } else {
            notice.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    ID,
                    Intent(context, AdbActivity::class.java),
                    PendingIntent.FLAG_IMMUTABLE,
                )
            )
        }
        manager.notify(ID, notice.build())
        return true
    }
}

class AdbReply : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val reply = RemoteInput.getResultsFromIntent(intent)?.getCharSequence("code") ?: return
        AdbSession.connect(context, reply.toString().trim(), intent.action ?: return)
    }
}

class AdbActivity : ComponentActivity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent { noobotTheme { screen() } }
    }

    @Composable
    private fun screen() {
        val status by AdbSession.status.collectAsState()
        val pending by AdbSession.review.collectAsState()
        Column(
            Modifier.fillMaxSize()
                .safeDrawingPadding()
                .padding(Spacing.inset)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(Spacing.group),
        ) {
            Text(Strings.text(R.string.adb_env), style = MaterialTheme.typography.titleLarge)
            Text(Strings.text(status))
            pending?.let { review(it) }
            Text(Strings.text(R.string.adb_guide))
            notificationSettings(status)
            if (
                status != R.string.adb_wait &&
                    status != R.string.adb_busy &&
                    status != R.string.adb_ready
            ) {
                Button(onClick = { AdbSession.begin(this@AdbActivity) }) {
                    Text(Strings.text(R.string.adb_pair))
                }
                if (remember(status) { AdbTransport.hasIdentity() }) {
                    if (remember(status) { AdbTransport.hasPeerPin(this@AdbActivity) }) {
                        Text(Strings.text(R.string.adb_saved))
                        Button(onClick = { AdbSession.connect(this@AdbActivity) }) {
                            Text(Strings.text(R.string.adb_connect))
                        }
                    } else {
                        Text(Strings.text(R.string.adb_incomplete))
                    }
                    TextButton(onClick = { AdbSession.forget(this@AdbActivity) }) {
                        Text(Strings.text(R.string.adb_forget))
                    }
                }
            } else {
                TextButton(onClick = { AdbSession.disconnect() }) {
                    Text(Strings.text(R.string.adb_disconnect))
                }
            }
            developmentSettings()
        }
    }
    @Composable
    private fun review(item: Review) {
        key(item.id) {
            Text(Strings.text(R.string.adb_review))
            Text(item.command, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
            Button(onClick = { AdbSession.approve(this@AdbActivity, item) }) {
                Text(Strings.text(R.string.adb_allow))
            }
            TextButton(onClick = { AdbSession.reject(this@AdbActivity, item) }) {
                Text(getString(android.R.string.cancel))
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
        TextButton(
            onClick = {
                val settings = Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
                startActivity(
                    if (settings.resolveActivity(packageManager) != null) settings
                    else Intent(Settings.ACTION_SETTINGS)
                )
            }
        ) {
            Text(Strings.text(R.string.adb_settings))
        }
    }
}
