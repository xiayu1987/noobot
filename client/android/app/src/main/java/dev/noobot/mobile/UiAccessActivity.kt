/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class UiAccessActivity : ComponentActivity() {
    private val store by lazy { AccessibilityConsentStore(this) }
    private var connected by mutableStateOf(false)
    private var active by mutableStateOf(emptySet<String>())
    private var remembered by mutableStateOf(emptySet<String>())
    private var input by mutableStateOf("")
    private var permanent by mutableStateOf(false)
    private var invalid by mutableStateOf(false)
    private var categories by mutableStateOf(AccessibilityCategories.initial)
    private var picker by mutableStateOf<AccessChoices?>(null)
    private var loading by mutableStateOf(false)
    private var launchers = emptyMap<String, ComponentName>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent {
            noobotTheme {
                protectTouches()
                environmentPage(Strings.text(R.string.ui_title), ::finish) { content() }
                picker?.let { accessPicker(it) { picker = null } }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                while (true) {
                    refresh()
                    delay(REFRESH_MS)
                }
            }
        }
    }

    private fun refresh() {
        connected = NoobotAccessibilityService.connected()
        active = NoobotAccessibilityService.targets()
        remembered = store.apps
    }

    @Composable
    private fun content() {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val minimum = Spacing.optionMinWidth * LocalDensity.current.fontScale.coerceAtLeast(1f)
            val spacing = Arrangement.spacedBy(Spacing.group)
            if (maxWidth >= minimum * 2 + Spacing.group) {
                Row(horizontalArrangement = spacing) {
                    Column(Modifier.weight(1f), verticalArrangement = spacing) { status(); management() }
                    Column(Modifier.weight(1f)) { grantForm() }
                }
            } else {
                Column(verticalArrangement = spacing) { status(); grantForm(); management() }
            }
        }
    }

    @Composable
    private fun status() {
        infoPanel(highlight = connected) {
            if (active.isNotEmpty()) {
                statusTitle(Strings.text(R.string.ui_on))
                Text(active.sorted().joinToString("\n"))
            } else {
                Text(Strings.text(if (connected) R.string.ui_ready_to_pick else R.string.ui_disconnected))
            }
            environmentAction(Strings.text(R.string.ui_settings)) {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            if (active.isNotEmpty() || remembered.isNotEmpty()) {
                environmentAction(Strings.text(R.string.ui_stop)) {
                    NoobotAccessibilityService.stopSession(this)
                    refresh()
                }
            }
        }
    }

    @Composable
    private fun grantForm() {
        val focus = LocalFocusManager.current
        infoPanel(gap = Spacing.row) {
            statusTitle(Strings.text(R.string.ui_scope_title))
            OutlinedTextField(value = input, onValueChange = ::edit, singleLine = true,
                modifier = Modifier.fillMaxWidth(), isError = invalid,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, autoCorrectEnabled = false),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                label = { Text(Strings.text(R.string.ui_package)) })
            if (invalid) errorNotice(Strings.text(R.string.ui_invalid))
            environmentAction(Strings.text(R.string.ui_pick), !loading) {
                focus.clearFocus()
                chooseApps()
            }
            val options = AccessibilityCategories
            val title = R.string.accessibility_categories
            settingsRow(Strings.text(title), categories.joinToString(", ", transform = options::label)) {
                focus.clearFocus()
                picker = AccessChoices(title, options.names, categories, label = options::label,
                    canConfirm = AccessibilityScope.Companion::validCategories) { categories = it }
            }
            caption(Strings.text(R.string.ui_scope_notice))
            accessOption(Strings.text(R.string.ui_long), permanent) {
                focus.clearFocus()
                permanent = it
            }
            val action = if (permanent) R.string.ui_until_lock else R.string.ui_start
            primaryAction(Strings.text(action), connected && input.isNotBlank(), ::authorize)
        }
    }

    @Composable
    private fun management() {
        infoPanel(gap = Spacing.row) {
            statusTitle(Strings.text(R.string.ui_permanent_apps))
            if (remembered.isEmpty()) caption(Strings.text(R.string.ui_no_permanent_apps))
            remembered.sorted().forEach { name -> settingsRow(name) { edit(name) } }
            if (remembered.isNotEmpty()) {
                environmentAction(Strings.text(R.string.ui_resume_selected), connected) {
                    picker = AccessChoices(R.string.ui_resume_selected, remembered.sorted(), emptySet(),
                        R.string.ui_until_lock) {
                        invalid = !NoobotAccessibilityService.resumeRemembered(it)
                        refresh()
                    }
                }
            }
            val names = packageNames(input)
            val canRevoke = names.any { it in active || it in remembered }
            environmentAction(Strings.text(R.string.ui_remove), canRevoke, destructive = true) {
                names.forEach { NoobotAccessibilityService.revoke(this, it) }
                refresh()
            }
            environmentAction(Strings.text(R.string.ui_revoke_all), destructive = true) {
                NoobotAccessibilityService.revokeAll(this)
                refresh()
            }
        }
    }

    private fun edit(value: String) {
        input = value
        invalid = false
        launchers = emptyMap()
    }

    private fun chooseApps() {
        loading = true
        lifecycleScope.launch {
            try {
                val apps = withContext(Dispatchers.IO) { launcherApps() }
                val previous = packageNames(input)
                val visible = apps.keys
                picker = AccessChoices(R.string.ui_pick, visible.toList(), previous.intersect(visible),
                    canConfirm = { true },
                    label = { "${apps.getValue(it).first}\n$it" }) { chosen ->
                    edit(((previous - visible) + chosen).joinToString(", "))
                    launchers = chosen.associateWith { apps.getValue(it).second }
                }
            } finally {
                loading = false
            }
        }
    }

    private fun authorize() {
        val app = input.trim()
        invalid = !NoobotAccessibilityService.authorize(app, permanent, categories)
        if (invalid) return
        try {
            launchers[app]?.let { startActivity(Intent.makeMainActivity(it).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            finish()
        } catch (failure: android.content.ActivityNotFoundException) {
            android.util.Log.w("NoobotAccessibility", "Selected activity is no longer available", failure)
            NoobotAccessibilityService.stopSession(this)
            refresh()
            invalid = true
        }
    }

    private companion object { const val REFRESH_MS = 1000L }
}

private fun android.content.Context.launcherApps(): Map<String, Pair<String, ComponentName>> {
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    return packageManager.queryIntentActivities(launcher, 0)
        .filter { it.activityInfo.exported && it.activityInfo.packageName != packageName }
        .distinctBy { it.activityInfo.packageName }
        .map {
            it.loadLabel(packageManager).toString() to ComponentName(it.activityInfo.packageName, it.activityInfo.name)
        }
        .sortedBy { it.first.lowercase() }.associateBy { it.second.packageName }
}
