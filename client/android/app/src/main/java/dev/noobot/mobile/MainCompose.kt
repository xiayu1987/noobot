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
import android.os.SystemClock
import android.view.ViewTreeObserver
import android.webkit.WebView
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.FilledTonalButton
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material3.Text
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
import androidx.compose.ui.viewinterop.AndroidView

object MainCompose {
    private const val SPLASH_LIMIT_MS = 1000L
    private const val PROGRESS_WIDTH_FRACTION = 0.6f
    private const val STATUS_MAX_AGE_MS = 5000L
    private const val STATUS_POLL_MS = 1000L

    @Suppress("TooManyFunctions")
    class Controller internal constructor(private val activity: Main) {
        var startupError by mutableStateOf<String?>(null)
            private set
        var deferredNotice by mutableStateOf<String?>(null)
            private set

        fun updateDeferredCommits(config: Boolean, params: Boolean) {
            deferredNotice = when {
                config && params -> Strings.text(R.string.startup_both_deferred)
                config -> Strings.text(R.string.startup_deferred)
                params -> Strings.text(R.string.startup_params_deferred)
                else -> null
            }
        }

        var web by mutableStateOf<WebView?>(null)
            private set

        var progress by mutableStateOf<String?>(null)
            private set

        fun updateProgress(value: String?) {
            progress = value
        }

        fun retry() = activity.retryStartup(false)
        fun restore() = activity.retryStartup(true)
        var canRestore by mutableStateOf(false)
            private set

        internal var setup by mutableStateOf<FirstRun?>(null)
            private set

        fun showSetup(base: String, data: String) {
            setup = FirstRun(base, data)
        }

        fun clearSetup() {
            setup = null
            deferredNotice = null
            startupError = null
        }

        fun showFailure(reason: String) {
            setup = null
            canRestore = reason.startsWith(BuildConfig.RESTORE_PREFIX)
            startupError = Strings.text(when {
                canRestore -> R.string.startup_backup
                reason == BuildConfig.STARTUP_CONFIG -> R.string.startup_damaged
                reason == BuildConfig.STARTUP_MODEL -> R.string.startup_model
                reason == BuildConfig.STARTUP_PARAMS -> R.string.startup_params
                reason == BuildConfig.STARTUP_STORAGE -> R.string.startup_storage
                reason == BuildConfig.STARTUP_BACKEND -> R.string.startup_backend
                else -> R.string.startup_unavailable
            })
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

        internal val ubuntuAvailable get() = Ubuntu.bundled(activity)
        internal val provider get() = ExecutionSelection.current(activity)
        internal val waitingForContent get() = web == null && setup == null && startupError == null
    }

    @JvmStatic
    fun install(activity: Main): Controller {
        val controller = Controller(activity)
        val decor = activity.window.decorView
        val deadline = SystemClock.uptimeMillis() + SPLASH_LIMIT_MS
        decor.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                if (controller.waitingForContent && SystemClock.uptimeMillis() < deadline) return false
                decor.viewTreeObserver.removeOnPreDrawListener(this)
                return true
            }
        })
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
        var showEnvironment by
            androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
        val web = controller.web
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            if (web != null || controller.startupError != null) {
                pageHeader("Noobot", controller::back) {
                    val label = Strings.text(R.string.environment)
                    BoxWithConstraints {
                        if (maxWidth < Spacing.headerActionWidth * LocalDensity.current.fontScale) {
                            FilledTonalIconButton(onClick = { showEnvironment = true },
                                shape = MaterialTheme.shapes.medium) { Icon(Icons.Filled.Settings, label) }
                        } else {
                            FilledTonalButton(
                                onClick = { showEnvironment = true }, shape = MaterialTheme.shapes.medium,
                                contentPadding = PaddingValues(horizontal = Spacing.group, vertical = Spacing.item),
                            ) { Text(label) }
                        }
                    }
                }
            }
            if (web != null) {
                controller.deferredNotice?.let { notice ->
                    errorNotice(notice, Modifier.padding(Spacing.group))
                }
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
                startupScreen(controller)
            }
        }
        if (showEnvironment)
            environmentDialog(controller) { showEnvironment = false }
    }

    @Composable
    private fun startupScreen(controller: Controller) {
        val error = controller.startupError
        val colors = MaterialTheme.colorScheme
        Box(
            Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier.formBody(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.group),
            ) {
                if (error == null) Image(painterResource(R.drawable.noobot), null, Modifier.size(Spacing.startupLogo))
                Text(
                    if (error == null) Strings.text(R.string.starting) else Strings.text(R.string.startup_maintenance),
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
                    Text(controller.progress ?: Strings.text(R.string.startup_hint),
                        textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium,
                        color = colors.onSurfaceVariant)
                } else {
                    errorNotice(error)
                    primaryAction(Strings.text(R.string.startup_retry), onClick = controller::retry)
                    if (controller.canRestore) {
                        environmentAction(Strings.text(R.string.startup_restore), onClick = controller::restore)
                    }
                    maintenanceTools(error)
                }
            }
        }
    }

    @Composable
    private fun environmentDialog(
        controller: Controller,
        dismiss: () -> Unit,
    ) {
        var showTermux by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
        fun readSelection() = try {
            Result.success(controller.provider)
        } catch (failure: java.io.UncheckedIOException) {
            Result.failure(failure)
        }
        var selected by remember(controller) { mutableStateOf(readSelection()) }
        LifecycleResumeEffect(controller) {
            selected = readSelection()
            onPauseOrDispose { }
        }
        val current = selected.getOrNull()
        panelWindow(dismiss) {
            environmentPage(Strings.text(R.string.environment), dismiss) {
                val name = when (current) {
                    ExecutionSelection.UBUNTU -> "Ubuntu (PRoot)"
                    ExecutionSelection.TERMUX -> Strings.text(R.string.termux_env)
                    ExecutionSelection.ANDROID -> Strings.text(R.string.android_env)
                    null -> null
                }
                environmentStatus(name, label = Strings.text(R.string.current_env)) {
                    if (name == null) errorNotice(Strings.text(R.string.read_env, selected.exceptionOrNull()?.message))
                    Text(Strings.text(R.string.environment_hint))
                }
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
                    val androidSelected = current == ExecutionSelection.ANDROID
                    settingsRow(Strings.text(R.string.android_env), checked = androidSelected) {
                        if (!androidSelected && controller.selectAndroid()) selected = readSelection()
                    }
                    val termuxLabel = if (current == ExecutionSelection.TERMUX) R.string.check_termux
                        else R.string.connect_termux
                    settingsRow(Strings.text(termuxLabel), checked = current == ExecutionSelection.TERMUX) {
                        showTermux = true
                    }
                    if (controller.ubuntuAvailable) {
                        settingsRow(Strings.text(R.string.ubuntu_title), checked = current == ExecutionSelection.UBUNTU,
                            onClick = controller::openUbuntu)
                    }
                }
                deviceExtensions()
                backgroundPolicy()
            }
        }
        if (showTermux) termuxSetup {
            showTermux = false
            selected = readSelection()
        }
    }

    @Composable
    private fun deviceExtensions() {
        val context = LocalContext.current
        val devices by produceState<Pair<Int, Boolean>?>(null, context) {
            val file = ExecutionBridge.root(context).resolve("status.json")
            while (true) {
                value = withContext(Dispatchers.IO) {
                    try {
                        val snapshot = org.json.JSONObject(file.readText())
                        val age = System.currentTimeMillis() - snapshot.getLong("updatedAt")
                        if (age !in 0L until STATUS_MAX_AGE_MS) null
                        else Pair(if (snapshot.getBoolean("adbReady")) R.string.adb_ready else R.string.adb_off,
                            snapshot.getBoolean("accessibilityReady"))
                    } catch (_: java.io.IOException) { null }
                    catch (_: org.json.JSONException) { null }
                }
                delay(STATUS_POLL_MS)
            }
        }
        statusTitle(Strings.text(R.string.device_extensions))
        val adbStatus = devices?.first
        settingsRow(Strings.text(R.string.ui_title), devices?.let {
            Strings.text(if (it.second) R.string.ui_on else R.string.ui_off)
        }, checked = devices?.second == true) {
            context.startActivity(Intent(context, UiAccessActivity::class.java))
        }
        settingsRow(Strings.text(R.string.adb_env), adbStatus?.let { Strings.text(it) },
            checked = adbStatus == R.string.adb_ready) {
            context.startActivity(Intent(context, AdbActivity::class.java))
        }
    }

    @Composable
    private fun maintenanceTools(reason: String) {
        val context = LocalContext.current
        var space by remember { mutableStateOf<String?>(null) }
        LifecycleResumeEffect(context) {
            space = android.text.format.Formatter.formatFileSize(context, context.filesDir.usableSpace)
            onPauseOrDispose { space = null }
        }
        val storage = Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS)
        infoPanel {
            space?.let { available ->
                val details = Strings.text(R.string.maintenance_details, BuildConfig.VERSION_NAME, available)
                Text(details)
                environmentAction(Strings.text(R.string.maintenance_copy)) {
                    val clipboard = checkNotNull(context.getSystemService(android.content.ClipboardManager::class.java))
                    clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Noobot", "$details\n$reason"))
                }
            }
            if (storage.resolveActivity(context.packageManager) != null) {
                environmentAction(Strings.text(R.string.maintenance_storage)) { context.startActivity(storage) }
            }
        }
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
            status?.let { statusTitle(Strings.text(it)) }
            Text(Strings.text(R.string.background_hint))
            if (unavailable) errorNotice(Strings.text(R.string.settings_unavailable))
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
