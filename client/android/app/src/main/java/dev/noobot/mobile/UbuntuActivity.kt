/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import dev.noobot.mobile.Ubuntu.Action
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val Action.destructive: Boolean
    get() = this == Action.REMOVE_EXTRAS || this == Action.UNINSTALL

private val actions =
    linkedMapOf(
        Action.INSTALL to R.string.install_tools,
        Action.ENABLE to R.string.enable_ubuntu,
        Action.EXTRAS to R.string.install_extras,
        Action.UPGRADE to R.string.upgrade,
        Action.REMOVE_EXTRAS to R.string.remove_extras,
        Action.UNINSTALL to R.string.uninstall,
    )

private object Maintenance {
    val active = MutableStateFlow<Action?>(null)
    val message = MutableStateFlow("")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun start(context: Context, action: Action, packages: Set<String>) {
        if (!active.compareAndSet(null, action)) return
        message.value = ""
        scope.launch {
            try {
                Ubuntu.manage(context, action, packages)
                message.value = Strings.text(R.string.complete, Strings.text(actions.getValue(action)))
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
                message.value = Strings.text(R.string.interrupted)
            } catch (e: java.io.IOException) {
                message.value = e.message ?: Strings.text(R.string.retry)
            } catch (e: SecurityException) {
                message.value = e.message ?: Strings.text(R.string.retry)
            } finally {
                active.value = null
            }
        }
    }
}

private data class Request(val action: Action, val packages: Set<String>)

class UbuntuActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            noobotTheme { manager() }
        }
    }

    @Composable
    private fun ubuntuEnabled(): Boolean? {
        return try {
            ExecutionSelection.current(this) == ExecutionSelection.UBUNTU
        } catch (failure: java.io.UncheckedIOException) {
            TextButton(onClick = { finish() }) {
                Text(Strings.text(R.string.ubuntu_env_error, failure.message))
            }
            null
        }
    }

    @Composable
    private fun keepAwake(running: Boolean) {
        DisposableEffect(running) {
            val flag = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if (running) window.addFlags(flag)
            onDispose { window.clearFlags(flag) }
        }
    }

    @Composable
    private fun manager() {
        Column(Modifier.fillMaxSize().safeDrawingPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
            pageHeader(Strings.text(R.string.ubuntu_title), back = { finish() })
            managerContent()
        }
    }

    @Composable
    private fun managerContent() {
        val enabled = ubuntuEnabled() ?: return
        val active by Maintenance.active.collectAsState()
        val message by Maintenance.message.collectAsState()
        var pending by remember { mutableStateOf<Request?>(null) }
        val ready = remember(active) { Ubuntu.ready(this) }
        val installed = remember(active) {
            listOf("ubuntu", "ubuntu.stage", "ubuntu.trash").any { File(filesDir, it).exists() }
        }
        var refresh by remember { mutableStateOf(0) }
        val extensions by extensionState(ready && active == null, refresh)
        keepAwake(active != null)
        val state = status(active, ready, enabled, installed)
        Column(
            Modifier.widthIn(max = 600.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.inset),
            verticalArrangement = Arrangement.spacedBy(Spacing.item),
        ) {
            infoPanel {
                Text("24.04 LTS  ·  ARM64  ·  PRoot", style = MaterialTheme.typography.labelLarge)
                Text(state, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                if (active != null) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text(Strings.text(R.string.foreground))
                } else if (ready) {
                    Text(extensions.description)
                }
                if (message.isNotEmpty()) Text(message)
                Text(Strings.text(R.string.base_tools))
            }
            Text(
                Strings.text(R.string.maintenance), Modifier.padding(top = Spacing.item),
                style = MaterialTheme.typography.titleSmall,
            )
            actions.forEach { (action, label) ->
                if (action == Action.EXTRAS) {
                    if (ready && active == null) packagePicker(extensions.packages, { refresh++ }) { pending = it }
                    return@forEach
                }
                if (action == Action.REMOVE_EXTRAS) return@forEach
                val available = available(action, ready, enabled, installed)
                if (action == Action.UNINSTALL) {
                    HorizontalDivider(Modifier.padding(vertical = Spacing.compact))
                    Text(
                        Strings.text(R.string.removal), style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                environmentAction(
                    Strings.text(label), enabled = available && active == null, destructive = action.destructive,
                ) {
                    pending = Request(action, emptySet())
                }
            }
            caption(Strings.text(R.string.trusted))
        }
        pending?.let { confirmation(it) { pending = null } }
    }

    @Composable
    private fun packagePicker(packages: Set<String>?, refresh: () -> Unit, submit: (Request) -> Unit) {
        var selected by remember(packages) { mutableStateOf(emptySet<String>()) }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(Strings.text(R.string.software), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = refresh) { Text(Strings.text(R.string.refresh_packages)) }
        }
        if (packages == null) return
        Ubuntu.OPTIONAL.forEach { name ->
            val checked = name in selected
            val installed = name in packages
            Row(
                Modifier.fillMaxWidth().toggleable(checked, role = Role.Checkbox) {
                    selected = if (it) selected + name else selected - name
                }.padding(vertical = Spacing.item),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.item),
            ) {
                Checkbox(checked, onCheckedChange = null)
                Text(name, Modifier.weight(1f))
                Text(
                    Strings.text(if (installed) R.string.package_installed else R.string.not_installed),
                    color = if (installed) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        packageAction(Action.EXTRAS, selected - packages, submit)
        packageAction(Action.REMOVE_EXTRAS, selected.intersect(packages), submit)
    }

    @Composable
    private fun confirmation(request: Request, dismiss: () -> Unit) {
        val action = request.action
        AlertDialog(
            onDismissRequest = { dismiss() },
            title = { Text(Strings.text(actions.getValue(action))) },
            text = {
                Text(
                    when (action) {
                        Action.UNINSTALL -> Strings.text(R.string.uninstall_warning)
                        Action.REMOVE_EXTRAS -> Strings.text(R.string.remove_warning)
                        Action.ENABLE -> Strings.text(R.string.enable_warning)
                        else -> Strings.text(R.string.download_warning)
                    } + if (request.packages.isEmpty()) "" else "\n\n" + request.packages.joinToString()
                )
            },
            confirmButton = {
                TextButton(
                    colors = ButtonDefaults.textButtonColors(
                        contentColor = if (action.destructive) MaterialTheme.colorScheme.error
                            else MaterialTheme.colorScheme.primary,
                    ),
                    onClick = {
                        dismiss()
                        Maintenance.start(applicationContext, action, request.packages)
                    }
                ) {
                    Text(when (action) {
                        Action.UNINSTALL -> Strings.text(R.string.confirm_uninstall)
                        Action.REMOVE_EXTRAS -> Strings.text(R.string.confirm_remove)
                        else -> Strings.text(R.string.confirm)
                    })
                }
            },
            dismissButton = { TextButton(onClick = { dismiss() }) { Text(Strings.text(R.string.cancel)) } },
        )
    }

    private data class ExtensionState(val packages: Set<String>?, val description: String)

    @Composable
    private fun extensionState(load: Boolean, refresh: Int) = androidx.compose.runtime.key(
        load, refresh, Strings.language,
    ) {
        produceState(ExtensionState(null, Strings.text(R.string.loading_extensions))) {
            if (load) {
                value = try {
                    val packages = withContext(Dispatchers.IO) {
                        Ubuntu.OPTIONAL.intersect(Ubuntu.installedPackages(this@UbuntuActivity))
                    }
                    ExtensionState(packages, Strings.text(R.string.extensions, packages.size, Ubuntu.OPTIONAL.size))
                } catch (failure: java.io.IOException) {
                    ExtensionState(null, Strings.text(R.string.package_error, failure.message))
                }
            }
        }
    }

    private fun available(
        action: Action,
        ready: Boolean,
        enabled: Boolean,
        installed: Boolean,
    ): Boolean {
        return when (action) {
            Action.INSTALL -> true
            Action.ENABLE -> ready && !enabled
            Action.UNINSTALL -> installed
            else -> ready
        }
    }

    private fun status(
        active: Action?,
        ready: Boolean,
        enabled: Boolean,
        installed: Boolean,
    ): String {
        return when {
            active != null -> Strings.text(actions.getValue(requireNotNull(active)))
            ready && enabled -> Strings.text(R.string.enabled)
            ready -> Strings.text(R.string.ready)
            installed -> Strings.text(R.string.not_ready)
            else -> Strings.text(R.string.not_installed)
        }
    }
}

@Composable
private fun packageAction(action: Action, names: Set<String>, submit: (Request) -> Unit) {
    environmentAction(
        Strings.text(actions.getValue(action)) + " (${names.size})", enabled = names.isNotEmpty(),
        destructive = action.destructive,
    ) { submit(Request(action, names)) }
}
