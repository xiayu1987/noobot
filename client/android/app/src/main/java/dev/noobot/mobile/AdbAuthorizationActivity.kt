/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue

@Composable
internal fun approvalChoices(onSelected: () -> Unit = {}) {
    Text(Strings.text(R.string.adb_authorization_hint))
    primaryAction(Strings.text(R.string.adb_confirm_each)) {
        AdbSession.chooseApprovalMode(AdbApprovalMode.CONFIRM_EACH_COMMAND)
        onSelected()
    }
    environmentAction(Strings.text(R.string.adb_always_allow)) {
        AdbSession.chooseApprovalMode(AdbApprovalMode.ALWAYS_ALLOW)
        onSelected()
    }
}

class AdbAuthorizationActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!AdbSession.isConnected()) {
            finish()
            return
        }
        installSecureDialog(onBack = ::finish, content = { authorizationDialog() })
    }

    @Composable
    private fun authorizationDialog() {
        val mode by AdbSession.approvalMode.collectAsState()
        if (!AdbSession.isConnected() || mode != AdbApprovalMode.UNSELECTED) {
            finish()
            return
        }
        adbAuthorizationDialog(
            onDismissRequest = ::finish,
            content = { approvalChoices { finish() } },
            confirmButton = { adbDialogAction(R.string.close, ::finish) },
        )
    }

    companion object {
        fun launch(context: Context): Boolean = runCatching {
            context.startActivity(
                Intent(context, AdbAuthorizationActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            )
        }.isSuccess
    }
}
