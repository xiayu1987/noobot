/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.*
import android.os.*
import androidx.activity.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*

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
        AlertDialog(
            onDismissRequest = { finish() },
            title = { Text(Strings.text(R.string.adb_authorization_title)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(Spacing.group)) {
                    approvalChoices { finish() }
                }
            },
            confirmButton = { TextButton(onClick = { finish() }) { Text(Strings.text(R.string.close)) } },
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
