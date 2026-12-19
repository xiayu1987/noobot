/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.webkit.WebView
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.FilledTonalButton
import androidx.compose.foundation.layout.size
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView

object MainCompose {
    private const val PROGRESS_WIDTH_FRACTION = 0.6f
    private const val STATUS_MAX_AGE_MS = 5000L
    private const val STATUS_POLL_MS = 1000L

    class Controller internal constructor(private val activity: Main) {
        var startupError by mutableStateOf<String?>(null)
            private set

        var web by mutableStateOf<WebView?>(null)
            private set

        fun updateStartupError(value: String?) {
            startupError = value
        }

        internal var setup by mutableStateOf<FirstRun?>(null)
            private set

        fun showSetup(base: String, data: String) {
            setup = FirstRun(base, data)
        }

        fun clearSetup() {
            setup = null
            startupError = null
        }

        fun showFailure() {
            setup = null
            startupError = Strings.text(R.string.startup_backend)
        }

        fun updateWeb(value: WebView?) {
            web = value
        }

        internal fun selectAndroid() = ExecutionSelection.ANDROID.select(activity)

        internal fun openUbuntu() {
            Ubuntu.show(activity)
        }

        internal fun back() {
            activity.handleBack()
        }

        internal fun ubuntuAvailable() = Ubuntu.bundled(activity)

        internal fun provider() = ExecutionSelection.current(activity)
    }

    @JvmStatic
    fun install(activity: Main): Controller {
        val controller = Controller(activity)
        activity.setContent {
            noobotTheme { mainScreen(controller) }
        }
        return controller
    }

    @Composable
    private fun mainScreen(controller: Controller) {
        BackHandler { controller.back() }
        controller.setup?.let { setup ->
            key(setup) { firstRunScreen(setup, controller::clearSetup) }
            return
        }
        var showEnvironment by remember { mutableStateOf(false) }
        var showTermux by
            androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
        val web = controller.web
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            pageHeader("Noobot", controller::back) {
                FilledTonalButton(
                    onClick = { showEnvironment = true },
                    shape = MaterialTheme.shapes.medium,
                ) { Text(Strings.text(R.string.environment)) }
            }
            if (web != null) {
                key(web) {
                    AndroidView(
                        factory = {
                            android.util.Log.i("NoobotCompose", "attach WebView id=${web.id}")
                            web.layoutParams =
                                android.view.ViewGroup.LayoutParams(
                                    android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                                    android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                            web
                        },
                        modifier = Modifier.weight(1f).fillMaxWidth().clipToBounds(),
                    )
                }
            } else {
                startupScreen(controller.startupError)
            }
        }
        if (showEnvironment)
            environmentDialog(controller, { showEnvironment = false }, { showTermux = true })
        if (showTermux) termuxSetup { showTermux = false }
    }

    @Composable
    private fun startupScreen(error: String?) {
        val colors = MaterialTheme.colorScheme
        Box(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.inset),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.inset),
            ) {
                Image(painterResource(R.drawable.ic_noobot), contentDescription = null, modifier = Modifier.size(80.dp))
                Text(
                    if (error == null) Strings.text(R.string.starting) else Strings.text(R.string.startup_failed),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.titleLarge,
                    color = if (error == null) colors.onSurface else colors.error,
                    textAlign = TextAlign.Center,
                )
                if (error == null) {
                    LinearProgressIndicator(
                        Modifier.fillMaxWidth(PROGRESS_WIDTH_FRACTION),
                        trackColor = colors.secondaryContainer,
                    )
                    caption(Strings.text(R.string.startup_hint))
                } else {
                    infoPanel {
                        Text(error, style = MaterialTheme.typography.titleMedium)
                        Text(Strings.text(R.string.startup_retry))
                    }
                }
            }
        }
    }

    @Composable
    private fun environmentDialog(
        controller: Controller,
        dismiss: () -> Unit,
        connect: () -> Unit,
    ) {
        val selected = try {
            Result.success(controller.provider())
        } catch (failure: java.io.UncheckedIOException) {
            Result.failure(failure)
        }
        val current = selected.getOrNull()
        AlertDialog(
            onDismissRequest = { dismiss() },
            title = { Text(Strings.text(R.string.environment)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(Spacing.group)) {
                    val name = when (current) {
                        ExecutionSelection.UBUNTU -> "Ubuntu (PRoot)"
                        ExecutionSelection.TERMUX -> Strings.text(R.string.termux_env)
                        ExecutionSelection.ANDROID -> Strings.text(R.string.android_env)
                        null -> null
                    }
                    infoPanel {
                        Text(Strings.text(R.string.current_env), style = MaterialTheme.typography.labelLarge)
                        Text(
                            name ?: Strings.text(R.string.read_env, selected.exceptionOrNull()?.message),
                            style = MaterialTheme.typography.titleMedium,
                            color = if (name == null) MaterialTheme.colorScheme.error
                                else MaterialTheme.colorScheme.primary,
                        )
                        Text(Strings.text(R.string.environment_hint))
                    }
                    val canSelect = current != ExecutionSelection.ANDROID
                    environmentAction(Strings.text(R.string.android_env), enabled = canSelect) {
                        if (controller.selectAndroid()) dismiss()
                    }
                    val termuxLabel = if (current == ExecutionSelection.TERMUX) R.string.check_termux
                        else R.string.connect_termux
                    environmentAction(Strings.text(termuxLabel)) {
                        dismiss()
                        connect()
                    }
                    if (controller.ubuntuAvailable()) {
                        environmentAction(Strings.text(R.string.ubuntu_title)) {
                            dismiss()
                            controller.openUbuntu()
                        }
                    }
                    deviceExtensions(dismiss)
                    backgroundPolicy()
                }
            },
            confirmButton = { TextButton(onClick = dismiss) { Text(Strings.text(R.string.close)) } },
        )
    }

    @Composable
    private fun deviceExtensions(dismiss: () -> Unit) {
        val context = LocalContext.current
        val adbStatus by produceState<Int?>(null, context) {
            val file = ExecutionBridge.root(context).resolve("status.json")
            while (true) {
                value = withContext(Dispatchers.IO) {
                    try {
                        val snapshot = org.json.JSONObject(file.readText())
                        val age = System.currentTimeMillis() - snapshot.getLong("updatedAt")
                        if (age !in 0L until STATUS_MAX_AGE_MS) null
                        else if (snapshot.getBoolean("adbReady")) R.string.adb_ready else R.string.adb_off
                    } catch (_: java.io.IOException) { null }
                    catch (_: org.json.JSONException) { null }
                }
                delay(STATUS_POLL_MS)
            }
        }
        Text(Strings.text(R.string.device_extensions), style = MaterialTheme.typography.titleMedium)
        environmentAction(Strings.text(R.string.adb_env)) {
            dismiss()
            context.startActivity(Intent(context, AdbActivity::class.java))
        }
        adbStatus?.let { Text(Strings.text(it)) }
    }

    @Composable
    private fun backgroundPolicy() {
        val context = LocalContext.current
        var status by remember(context) { mutableStateOf<Int?>(null) }
        var unavailable by remember { mutableStateOf(false) }
        LifecycleResumeEffect(context) {
            val power = checkNotNull(context.getSystemService(PowerManager::class.java))
            status = if (power.isIgnoringBatteryOptimizations(context.packageName)) {
                R.string.battery_exempt
            } else {
                R.string.battery_optimized
            }
            onPauseOrDispose { status = null }
        }
        infoPanel {
            status?.let { Text(Strings.text(it), style = MaterialTheme.typography.labelLarge) }
            Text(Strings.text(R.string.background_hint))
            if (unavailable) Text(Strings.text(R.string.settings_unavailable), color = MaterialTheme.colorScheme.error)
            environmentAction(Strings.text(R.string.app_settings)) {
                val target = Uri.fromParts("package", context.packageName, null)
                try {
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, target))
                    unavailable = false
                } catch (failure: ActivityNotFoundException) {
                    android.util.Log.w("NoobotCompose", "Application settings unavailable", failure)
                    unavailable = true
                }
            }
        }
    }
}
