/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

private const val PROBE_MS = 10000L
private const val POLL_MS = 150L
private const val NOT_FOUND = 127

private enum class Step {
    CHECK,
    INSTALL,
    GRANT,
    REPAIR,
    READY,
    POLICY,
}

private fun Context.authorized() =
    checkSelfPermission(ExecutionBridge.PERMISSION) == PackageManager.PERMISSION_GRANTED

private fun Context.policyIssue(): String? =
    try {
        when (
            JSONObject(File(filesDir, "global.config.json").readText())
                .getJSONObject("security")
                .getJSONObject("execution_isolation")
                .getString("mode")
        ) {
            "host" -> null
            "sandbox" -> Strings.text(R.string.sandbox)
            else -> Strings.text(R.string.isolation)
        }
    } catch (_: Exception) {
        Strings.text(R.string.setup_required)
    }

private suspend fun Context.probe(): String? {
    val id = UUID.randomUUID().toString()
    val root = ExecutionBridge.root(this)
    val file = File(root, "$id.result.json")
    val pending =
        ExecutionBridge.launchTermux(
            this,
            id,
            "/data/data/com.termux/files/usr/bin/bash",
            arrayOf(
                "--noprofile",
                "--norc",
                "-c",
                "node --input-type=module -e 'console.log(\"$id\")'",
            ),
        )
    try {
        val result =
            withTimeoutOrNull(PROBE_MS) {
                while (!file.exists()) delay(POLL_MS)
                JSONObject(file.readText())
            } ?: return Strings.text(R.string.termux_timeout)
        return when {
            result.optInt("exitCode", -1) == 0 && result.optString("stdout").trim() == id -> null
            result.optInt("exitCode") == NOT_FOUND -> Strings.text(R.string.node_missing)
            else -> Strings.text(R.string.command_invalid)
        }
    } finally {
        pending.cancel()
        file.delete()
        File(root, "$id.state.json").delete()
    }
}

@Composable
internal fun termuxSetup(close: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var step by remember { mutableStateOf(Step.CHECK) }
    var message by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }
    var denied by rememberSaveable { mutableStateOf(false) }

    var enable by remember { mutableStateOf(false) }
    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
            denied = !it
            refresh++
        }
    val command = remember {
        context.assets.open("termux-init.sh").bufferedReader().use { it.readText().trim() }
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refresh++
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(refresh) {
        val selecting = enable
        enable = false
        step = Step.CHECK
        message = Strings.text(R.string.checking)
        val result = detect(context, denied, selecting)
        if (result == null) close()
        else {
            step = result.first
            message = result.second
        }
    }
    fun open(intent: Intent?) {
        try {
            context.startActivity(requireNotNull(intent))
        } catch (_: Exception) {
            message = Strings.text(R.string.open_manual)
        }
    }
    setupDialog(
        DialogState(step, message, command, denied),
        close,
        ::open,
        { permission.launch(ExecutionBridge.PERMISSION) },
    ) { select ->
        enable = select
        refresh++
    }
}

private data class DialogState(
    val step: Step,
    val message: String,
    val command: String,
    val denied: Boolean,
)

@Composable
private fun setupDialog(
    state: DialogState,
    close: () -> Unit,
    open: (Intent?) -> Unit,
    grant: () -> Unit,
    refresh: (Boolean) -> Unit,
) {
    val step = state.step
    val command = state.command
    val denied = state.denied
    val context = LocalContext.current

    AlertDialog(
        onDismissRequest = close,
        title = { Text(Strings.text(R.string.connect_termux)) },
        text = { setupMessage(state, refresh) },
        confirmButton = {
            when (step) {
                Step.INSTALL ->
                    Button(
                        onClick = {
                            open(
                                Intent(
                                    Intent.ACTION_VIEW,
                                    Uri.parse("https://f-droid.org/packages/com.termux/"),
                                )
                            )
                        }
                    ) {
                        Text(Strings.text(R.string.get_termux))
                    }
                Step.GRANT ->
                    Button(
                        onClick = {
                            if (denied)
                                open(
                                    Intent(
                                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                        Uri.parse("package:${context.packageName}"),
                                    )
                                )
                            else grant()
                        }
                    ) {
                        Text(if (denied) Strings.text(R.string.app_settings) else Strings.text(R.string.grant))
                    }
                Step.REPAIR ->
                    Button(
                        onClick = {
                            context
                                .getSystemService(ClipboardManager::class.java)
                                .setPrimaryClip(ClipData.newPlainText("Termux", command))
                            open(context.packageManager.getLaunchIntentForPackage("com.termux"))
                        }
                    ) {
                        Text(Strings.text(R.string.copy_open))
                    }
                Step.READY -> Button(onClick = { refresh(true) }) { Text(Strings.text(R.string.enable_termux)) }
                Step.POLICY -> Button(onClick = { refresh(false) }) { Text(Strings.text(R.string.recheck)) }
                Step.CHECK -> Unit
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(Strings.text(R.string.cancel)) } },
    )
}

private suspend fun detect(
    context: Context,
    denied: Boolean,
    selecting: Boolean,
): Pair<Step, String>? {
    return when {
        context.packageManager.getLaunchIntentForPackage("com.termux") == null ->
            Step.INSTALL to Strings.text(R.string.install_termux)
        !context.authorized() -> Step.GRANT to
            if (denied) Strings.text(R.string.allow_termux) else Strings.text(R.string.installed_termux)
        else -> verifyCommands(context, selecting)
    }
}

private suspend fun verifyCommands(context: Context, selecting: Boolean): Pair<Step, String>? {
    val issue = withContext(Dispatchers.IO) { context.policyIssue() }
    if (issue != null) return Step.POLICY to issue
    val failure = try {
        withContext(Dispatchers.IO) { context.probe() }
    } catch (e: CancellationException) {
        throw e
    } catch (e: SecurityException) {
        Strings.text(R.string.denied, e.message)
    } catch (e: IllegalStateException) {
        Strings.text(R.string.service_error, e.message)
    } catch (e: java.io.IOException) {
        Strings.text(R.string.result_error, e.message)
    } catch (e: org.json.JSONException) {
        Strings.text(R.string.format_error, e.message)
    }
    return when {
        !context.authorized() -> Step.GRANT to Strings.text(R.string.expired)
        failure != null -> Step.REPAIR to failure
        !selecting -> Step.READY to Strings.text(R.string.verified)
        ExecutionSelection.TERMUX.select(context) -> null
        else -> Step.READY to Strings.text(R.string.save_env)
    }
}

@Composable
private fun setupMessage(state: DialogState, refresh: (Boolean) -> Unit) {
    val (step, message, command) = state
    var details by rememberSaveable { mutableStateOf(false) }
    Column(
        Modifier.verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(Spacing.group),
    ) {
        infoPanel {
            Text(message)
            if (step == Step.CHECK) LinearProgressIndicator(Modifier.fillMaxWidth())
        }
        if (step == Step.REPAIR) {
            Text(Strings.text(R.string.paste))
            TextButton(onClick = { details = !details }) {
                Text(if (details) Strings.text(R.string.collapse) else Strings.text(R.string.show_command))
            }
            if (details) Text(command, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
            TextButton(onClick = { refresh(false) }) { Text(Strings.text(R.string.recheck)) }
        }
        caption(
            Strings.text(R.string.warning),
        )
    }
}
