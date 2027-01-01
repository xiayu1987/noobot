/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val CONNECT_MS = 5000
private const val READ_MS = 10000

internal class FirstRun(private val base: String, data: String) {
    private val payload = JSONObject(data)
    private val choices = payload.getJSONArray("models")
    val models = List(choices.length()) { choices.getJSONObject(it) }
    val initial = models.singleOrNull { it.getString("alias") == payload.optString("selected") }

    suspend fun submit(fields: JSONObject): Int = withContext(Dispatchers.IO) {
        val bytes = fields.toString().toByteArray()
        val request = URL(base + "setup").openConnection(Proxy.NO_PROXY) as HttpURLConnection
        try {
            request.instanceFollowRedirects = false
            request.connectTimeout = CONNECT_MS
            request.readTimeout = READ_MS
            request.requestMethod = "POST"
            request.doOutput = true
            request.setFixedLengthStreamingMode(bytes.size)
            request.setRequestProperty("Content-Type", "application/json")
            request.setRequestProperty("Origin", base.removeSuffix("/"))
            request.setRequestProperty("X-Setup", payload.getString("nonce"))
            request.outputStream.use { it.write(bytes) }
            request.responseCode
        } finally {
            request.disconnect()
        }
    }
}

private class SetupForm(val setup: FirstRun) {
    var second by mutableStateOf(false)
    var user by mutableStateOf("")
    var code by mutableStateOf("")
    var model by mutableStateOf(setup.initial)
    var address by mutableStateOf(readEndpoint("initial", model?.getString("url").orEmpty()))
    var token by mutableStateOf("")
    var busy by mutableStateOf(false)
    var error by mutableStateOf("")
    val back = { second = false; error = "" }

    fun validate(): String = when {
        !user.trim().matches(Regex("[A-Za-z0-9_-]{1,64}")) || user.trim() == "admin" ->
            Strings.text(R.string.invalid_user)
        code.isBlank() || code.trim() == "change-your-connect-code" ->
            Strings.text(R.string.invalid_code)
        second && token.isBlank() -> Strings.text(R.string.missing_key)
        second && !validEndpoint(address.trim()) -> Strings.text(R.string.invalid_url)
        else -> ""
    }

    suspend fun save(complete: () -> Unit) {
        try {
            val fields = JSONObject().put("user", user.trim()).put("code", code.trim())
                .put("language", Strings.language).put("model", checkNotNull(model).getString("alias"))
                .put("key", token.trim()).put("address", address.trim())
            when (val status = setup.submit(fields)) {
                HttpURLConnection.HTTP_NO_CONTENT -> complete()
                HttpURLConnection.HTTP_CONFLICT -> error = Strings.text(R.string.setup_conflict)
                HttpURLConnection.HTTP_BAD_REQUEST, HttpURLConnection.HTTP_ENTITY_TOO_LARGE ->
                    error = Strings.text(R.string.invalid_model)
                else -> error = Strings.text(R.string.save_http, status)
            }
        } catch (failure: IOException) {
            error = Strings.text(R.string.save_unknown) + " (${failure.javaClass.simpleName})"
        } finally {
            busy = false
        }
    }
}

@Composable
internal fun firstRunScreen(setup: FirstRun, complete: () -> Unit) {
    val form = remember(setup) { SetupForm(setup) }
    form.content(complete)
}

@Composable
private fun SetupForm.content(complete: () -> Unit) {
    BackHandler(second) { if (!busy) back() }
    val colors = MaterialTheme.colorScheme
    Box(Modifier.fillMaxSize().safeDrawingPadding(),
        contentAlignment = Alignment.Center) {
        Column(
            Modifier.formBody(),
            verticalArrangement = Arrangement.spacedBy(Spacing.group),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.drawable.noobot), null, Modifier.size(Spacing.headerLogo))
                Text(
                    "Noobot", Modifier.weight(1f).padding(start = Spacing.row),
                    style = MaterialTheme.typography.titleLarge,
                )
                TextButton({
                    Strings.select(if (Strings.language == "zh-CN") "en-US" else "zh-CN")
                    error = ""
                }, enabled = !busy) { Text(Strings.text(R.string.switch_language)) }
            }
            infoPanel(gap = Spacing.group) {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.item)) {
                    step(Modifier.weight(1f), Strings.text(R.string.account), 1, !second, done = second)
                    step(Modifier.weight(1f), Strings.text(R.string.model), 2, second)
                }
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
                    Text(
                        Strings.text(if (second) R.string.setup_model else R.string.setup_account),
                        modifier = Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall,
                    )
                    Text(
                        Strings.text(if (second) R.string.model_hint else R.string.account_hint),
                        color = colors.onSurfaceVariant,
                    )
                }
                if (second) modelFields() else {
                    setupField(Strings.text(R.string.username), user, true) { user = it; error = "" }
                    setupField(Strings.text(R.string.connection_code), code, true, SetupInput.Secret) {
                        code = it; error = ""
                    }
                }
                if (error.isNotEmpty()) errorNotice(error)
                actions(complete)
            }
        }
    }
}

@Composable
private fun step(modifier: Modifier, label: String, number: Int, current: Boolean, done: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    Row(modifier.semantics(mergeDescendants = true) { selected = current },
        horizontalArrangement = Arrangement.spacedBy(Spacing.item), verticalAlignment = Alignment.CenterVertically) {
        Surface(shape = CircleShape, color = when {
            current -> colors.primary
            done -> colors.primaryContainer
            else -> colors.surfaceContainerHighest
        }) {
            Box(
                Modifier.sizeIn(minWidth = Spacing.stepBadge, minHeight = Spacing.stepBadge),
                contentAlignment = Alignment.Center,
            ) {
                if (done) Icon(Icons.Filled.Check, null, Modifier.size(Spacing.stepIcon))
                else Text(number.toString(), style = MaterialTheme.typography.labelLarge)
            }
        }
        Text(label, style = MaterialTheme.typography.labelLarge,
            color = if (current) colors.primary else colors.onSurfaceVariant)
    }
}

@Composable
private fun SetupForm.modelFields() {
    var picking by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    settingsRow(
        label = model?.getString("alias") ?: Strings.text(R.string.select_model),
        detail = model?.getString("supplier")?.takeIf { it.isNotBlank() },
        action = SettingsAction(enabled = !busy, label = model?.let { Strings.text(R.string.change) }),
    ) { focus.clearFocus(); picking = true }
    if (picking) modelPicker { picking = false }
    setupField(Strings.text(R.string.api_key), token, !busy, SetupInput.Secret) { token = it; error = "" }
    setupField(Strings.text(R.string.api_url), address, !busy, SetupInput.Endpoint) {
        address = readEndpoint("edit", it)
        error = ""
    }
}

@Composable
private fun SetupForm.actions(complete: () -> Unit) {
    val scope = rememberCoroutineScope()
    val label = when {
        busy -> R.string.saving
        second -> R.string.finish_setup
        else -> R.string.next
    }
    primaryAction(Strings.text(label), enabled = !busy && (!second || model != null)) {
        error = validate()
        if (error.isEmpty() && !busy) {
            if (!second) second = true else {
                busy = true
                scope.launch { save(complete) }
            }
        }
    }
    if (second) TextButton(back, Modifier.fillMaxWidth(), enabled = !busy) { Text(Strings.text(R.string.back)) }
}

private enum class Capability(val field: String, val type: String, @androidx.annotation.StringRes val label: Int) {
    GenerateImage("outputModalities", "image", R.string.generate_images),
    GenerateVideo("outputModalities", "video", R.string.generate_video),
    Image("inputModalities", "image", R.string.read_images),
    Video("inputModalities", "video", R.string.read_video),
    Audio("inputModalities", "audio", R.string.read_audio),
    Document("inputModalities", "document", R.string.read_documents);

    fun supports(item: JSONObject): Boolean {
        val types = item.getJSONArray(field)
        return (0 until types.length()).any { types.getString(it) == type }
    }
}

private class FilterGroup<T : Any>(val choices: List<T>) {
    var active by mutableStateOf<T?>(null)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T : Any> SetupForm.filters(
    title: String, group: FilterGroup<T>, label: (T) -> String,
) {
    val chip: @Composable (T?) -> Unit = { choice ->
        val selected = group.active == choice
        val colors = MaterialTheme.colorScheme
        FilterChip(selected, { group.active = if (selected) null else choice }, label = {
            Text(if (choice == null) Strings.text(R.string.all) else label(choice),
                style = MaterialTheme.typography.labelMedium)
        }, colors = FilterChipDefaults.filterChipColors(containerColor = colors.surface,
            selectedContainerColor = colors.primaryContainer, selectedLabelColor = colors.onPrimaryContainer),
            border = BorderStroke(1.dp, if (selected) colors.primary else colors.outlineVariant))
    }
    Column {
        Text(title, style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.compact)) {
            chip(null)
            group.choices.forEach { chip(it) }
        }
    }
}

private class ModelIndex(private val models: List<JSONObject>) {
    private val wordSeparator = Regex("\\s+")
    private val text = models.associateWith { item ->
        "${item.getString("supplier")} ${item.getString("model")} " +
            "${item.getString("alias")} ${item.getString("description")}"
    }
    val providers = models.map { it.getString("supplier") }.distinct().sorted()
    val capabilities = Capability.entries.filter { models.any(it::supports) }

    fun matches(query: String, provider: String?, capability: Capability?): List<JSONObject> {
        val terms = query.trim().split(wordSeparator).filter(String::isNotEmpty)
        if (terms.isEmpty() && provider == null && capability == null) return models
        return models.filter { item ->
            (provider == null || provider == item.getString("supplier")) &&
                (capability == null || capability.supports(item)) &&
                terms.all { text.getValue(item).contains(it, ignoreCase = true) }
        }
    }
}

@Composable
private fun SetupForm.modelPicker(close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val index = remember(setup) { ModelIndex(setup.models) }
    val providers = remember(index) { FilterGroup(index.providers) }
    val capabilities = remember(index) { FilterGroup(index.capabilities) }
    var provider by providers::active
    var capability by capabilities::active
    val matches = remember(index, query, provider, capability) {
        index.matches(query, provider, capability)
    }
    panelDialog(Strings.text(R.string.choose_model), Strings.text(R.string.cancel), close) {
        Column(Modifier.fillMaxSize().padding(Spacing.row),
            verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
            OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), singleLine = true,
                shape = MaterialTheme.shapes.medium,
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                placeholder = { Text(Strings.text(R.string.search_models)) },
                trailingIcon = if (query.isEmpty()) null else {
                    { TextButton({ query = "" }) { Text(Strings.text(R.string.clear)) } }
                })
            BoxWithConstraints {
                val colors = MaterialTheme.colorScheme
                Surface(Modifier.heightIn(max = maxHeight / 2), shape = MaterialTheme.shapes.medium,
                    color = colors.surfaceContainerLow, border = BorderStroke(1.dp, colors.outlineVariant)) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(Spacing.item),
                        verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                        filters(Strings.text(R.string.provider), providers) {
                            it.ifBlank { Strings.text(R.string.unknown) }
                        }
                        if (capabilities.choices.isNotEmpty()) {
                            filters(Strings.text(R.string.capability), capabilities) { Strings.text(it.label) }
                        }
                    }
                }
            }
            key(query, provider, capability) {
                val start = if (query.isBlank() && provider == null && capability == null) {
                    matches.indexOf(model).coerceAtLeast(0)
                } else 0
                LazyColumn(Modifier.fillMaxWidth().weight(1f).selectableGroup(), state = rememberLazyListState(start),
                    verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
                    if (matches.isEmpty()) item {
                        infoPanel {
                            statusTitle(Strings.text(R.string.no_models))
                            environmentAction(Strings.text(R.string.reset_filters)) {
                                query = ""; provider = null; capability = null
                            }
                        }
                    }
                    items(matches, key = { it.getString("alias") }) { item ->
                        modelRow(item, close)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SetupForm.modelRow(item: JSONObject, close: () -> Unit) {
    val selected = model == item
    val colors = MaterialTheme.colorScheme
    optionRow(selected, Modifier.selectable(selected, role = Role.RadioButton) {
            if (!selected) {
                model = item
                token = ""
                address = readEndpoint("model", item.getString("url"))
                error = ""
            }
            close()
        }) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.item)) {
                Text(item.getString("alias"), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold)
                Surface(Modifier.size(Spacing.inset), shape = CircleShape,
                    color = if (selected) colors.primaryContainer else colors.surface,
                    border = BorderStroke(1.dp, if (selected) colors.primary else colors.outline)) {
                    if (selected) Icon(Icons.Filled.Check, null, tint = colors.primary)
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.item),
                verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                Text(item.getString("supplier").ifBlank { Strings.text(R.string.unknown) },
                    style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                val name = item.getString("model")
                if (name.isNotBlank()) Text(name, style = MaterialTheme.typography.bodySmall,
                    fontFamily = FontFamily.Monospace, color = colors.onSurfaceVariant)
            }
            val description = item.getString("description")
            if (description.isNotBlank()) {
                Text(description, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
            val badges = Capability.entries.filter { it.field == "outputModalities" && it.supports(item) }
            if (badges.isNotEmpty()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.compact),
                    verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                    badges.forEach { badge ->
                        Surface(shape = MaterialTheme.shapes.extraSmall, color = colors.surfaceVariant) {
                            Text(Strings.text(badge.label), Modifier.padding(horizontal = Spacing.item, vertical = Spacing.compact),
                                style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

private fun readEndpoint(source: String, raw: String): String {
    val value = endpointInput(raw)
    val logChange = source != "edit" || raw.any { it == '\n' || it == '\r' }
    if (BuildConfig.DEBUG && logChange) {
        android.util.Log.d("SetupEndpoint",
            "$source chars=${raw.length} lines=${raw.lineSequence().count()} stored=${value.length}")
    }
    return value
}

private enum class SetupInput { Text, Secret, Endpoint }

@Composable
private fun SetupForm.setupField(
    label: String, value: String, enabled: Boolean, kind: SetupInput = SetupInput.Text, change: (String) -> Unit,
) {
    val secret = kind == SetupInput.Secret
    val endpoint = kind == SetupInput.Endpoint
    var revealed by remember(label, model, enabled) { mutableStateOf(false) }
    val multiline = endpoint && ('\n' in value || '\r' in value)
    OutlinedTextField(
        value, change, Modifier.fillMaxWidth(), enabled = enabled, singleLine = !endpoint,
        maxLines = if (endpoint) 4 else 1, isError = multiline,
        supportingText = if (multiline) {
            { Text(Strings.text(R.string.invalid_url) + " (↵ × ${value.lineSequence().count() - 1})") }
        } else null,
        shape = MaterialTheme.shapes.medium,
        label = { Text(label) },
        trailingIcon = if (secret) {
            {
                TextButton({ revealed = !revealed }, enabled = enabled) {
                    Text(if (revealed) Strings.text(R.string.hide) else Strings.text(R.string.show))
                }
            }
        } else if (endpoint && value.isNotEmpty()) {
            { TextButton({ change("") }, enabled = enabled) { Text(Strings.text(R.string.clear)) } }
        } else null,
        keyboardOptions = KeyboardOptions(keyboardType = when {
            secret -> KeyboardType.Password
            endpoint -> KeyboardType.Uri
            else -> KeyboardType.Ascii
        }),
        visualTransformation = if (secret && !revealed) PasswordVisualTransformation() else VisualTransformation.None,
    )
}
