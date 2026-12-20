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

class AdbApprovalActivity : ComponentActivity() {
    private var requestedReviewId: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestedReviewId = intent.getStringExtra(REVIEW_ID)
        if (requestedReviewId == null || AdbSession.review.value?.id != requestedReviewId) {
            finish()
            return
        }
        installSecureDialog(
            onBack = {
                AdbSession.review.value?.let { AdbSession.reject(this, it) }
                finish()
            },
            content = { approvalDialog() },
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        requestedReviewId = intent.getStringExtra(REVIEW_ID)
        if (requestedReviewId == null || AdbSession.review.value?.id != requestedReviewId) finish()
    }

    @Composable
    private fun approvalDialog() {
        val item by AdbSession.review.collectAsState()
        if (item == null || item?.id != requestedReviewId) {
            finish()
            return
        }
        val current = item ?: return
        AlertDialog(
            onDismissRequest = {
                AdbSession.reject(this, current)
                finish()
            },
            title = { Text(Strings.text(R.string.adb_authorization_title)) },
            text = {
                key(current.id) {
                    Column(Modifier.verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(Spacing.group)) {
                        Text(Strings.text(R.string.adb_review))
                        commandBlock(current.command)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    AdbSession.approve(this@AdbApprovalActivity, current)
                    finish()
                }) { Text(Strings.text(R.string.adb_allow)) }
            },
            dismissButton = {
                TextButton(onClick = {
                    AdbSession.reject(this@AdbApprovalActivity, current)
                    finish()
                }) { Text(Strings.text(R.string.cancel)) }
            },
        )
    }

    companion object {
        const val REVIEW_ID = "dev.noobot.mobile.ADB_REVIEW_ID"

        fun launch(context: Context, reviewId: String): Boolean = runCatching {
            context.startActivity(
                Intent(context, AdbApprovalActivity::class.java)
                    .putExtra(REVIEW_ID, reviewId)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            )
        }.isSuccess
    }
}
