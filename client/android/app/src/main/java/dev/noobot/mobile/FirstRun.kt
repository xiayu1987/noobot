/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URI
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val CONNECT_MS = 5000
private const val READ_MS = 10000
private const val MAX_PORT = 65535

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
    var address by mutableStateOf(model?.getString("url").orEmpty())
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
    val wash = Brush.verticalGradient(listOf(colors.secondaryContainer, colors.surface, colors.surfaceContainer))
    Box(Modifier.fillMaxSize().background(wash).safeDrawingPadding().imePadding(),
        contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.inset),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.drawable.ic_noobot), null, Modifier.size(44.dp))
                Text(
                    "Noobot", Modifier.weight(1f).padding(start = Spacing.group),
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                )
                TextButton({
                    Strings.select(if (Strings.language == "zh-CN") "en-US" else "zh-CN")
                    error = ""
                }, enabled = !busy) { Text(Strings.text(R.string.switch_language)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.group)) {
                step(Modifier.weight(1f), Strings.text(R.string.account), if (second) "✓" else "1", !second)
                step(Modifier.weight(1f), Strings.text(R.string.model), "2", second)
            }
            Surface(
                shape = MaterialTheme.shapes.extraLarge, color = colors.surface,
                border = BorderStroke(1.dp, colors.outlineVariant), shadowElevation = 2.dp,
            ) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(Spacing.inset)) {
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
                        Text(
                            if (second) Strings.text(R.string.setup_model)
                            else Strings.text(R.string.setup_account),
                            style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
                        )
                        Text(
                            if (second) Strings.text(R.string.model_hint)
                            else Strings.text(R.string.account_hint),
                            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                        )
                    }
                    if (second) modelFields() else {
                        setupField(Strings.text(R.string.username), user, true) { user = it; error = "" }
                        setupField(Strings.text(R.string.connection_code), code, true, true) { code = it; error = "" }
                    }
                    if (error.isNotEmpty()) {
                        Text(
                            error, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }
                                .background(colors.errorContainer, MaterialTheme.shapes.medium).padding(Spacing.group),
                            color = colors.onErrorContainer, style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                    actions(complete)
                }
            }
        }
    }
}

@Composable
private fun step(modifier: Modifier, label: String, number: String, current: Boolean) {
    val colors = MaterialTheme.colorScheme
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
        Text(
            "$number  $label", style = MaterialTheme.typography.labelLarge,
            color = if (current) colors.primary else colors.onSurfaceVariant,
        )
        Box(Modifier.fillMaxWidth().heightIn(min = Spacing.compact).background(
            if (current) colors.primary else colors.outlineVariant, MaterialTheme.shapes.small,
        ))
    }
}

@Composable
private fun SetupForm.modelFields() {
    var picking by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = { focus.clearFocus(); picking = true }, enabled = !busy,
        shape = MaterialTheme.shapes.medium, color = colors.surfaceContainerLow,
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Row(Modifier.fillMaxWidth().padding(Spacing.inset), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                model?.getString("supplier")?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                }
                Text(model?.getString("alias") ?: Strings.text(R.string.select_model),
                    style = MaterialTheme.typography.titleMedium)
            }
            Text(if (model == null) "›" else Strings.text(R.string.change), Modifier.padding(start = Spacing.item),
                style = MaterialTheme.typography.labelLarge, color = colors.primary)
        }
    }
    if (picking) modelPicker { picking = false }
    setupField(Strings.text(R.string.api_key), token, !busy, true) { token = it; error = "" }
    setupField(Strings.text(R.string.api_url), address, !busy) { address = it; error = "" }
}

@Composable
private fun SetupForm.actions(complete: () -> Unit) {
    val scope = rememberCoroutineScope()
    Button(onClick = {
        error = validate()
        if (error.isEmpty() && !busy) {
            if (!second) second = true else {
                busy = true
                scope.launch { save(complete) }
            }
        }
    }, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
        shape = MaterialTheme.shapes.medium, enabled = !busy && (!second || model != null),
    ) {
        Text(when {
            busy -> Strings.text(R.string.saving)
            second -> Strings.text(R.string.finish_setup)
            else -> Strings.text(R.string.next)
        }, style = MaterialTheme.typography.titleMedium)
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

private class FilterGroup<T : Any>(val choices: List<T>, val wrap: Boolean) {
    var active by mutableStateOf<T?>(null)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T : Any> SetupForm.filters(
    title: String, group: FilterGroup<T>, label: (T) -> String,
) {
    val chip: @Composable (T?) -> Unit = { choice ->
        FilterChip(group.active == choice, { group.active = if (group.active == choice) null else choice }, {
            Text(if (choice == null) Strings.text(R.string.all) else label(choice))
        })
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.padding(end = Spacing.item), style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        val spacing = Arrangement.spacedBy(Spacing.item)
        if (group.wrap) {
            FlowRow(Modifier.weight(1f), horizontalArrangement = spacing) {
                chip(null)
                group.choices.forEach { chip(it) }
            }
        } else {
            LazyRow(horizontalArrangement = spacing) {
                item { chip(null) }
                items(group.choices) { chip(it) }
            }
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
    val providers = remember(index) { FilterGroup(index.providers, wrap = true) }
    val capabilities = remember(index) { FilterGroup(index.capabilities, wrap = false) }
    var provider by providers::active
    var capability by capabilities::active
    val matches = remember(index, query, provider, capability) {
        index.matches(query, provider, capability)
    }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterEnd) {
        Column(Modifier.widthIn(max = 520.dp).fillMaxWidth().fillMaxHeight()
            .background(MaterialTheme.colorScheme.surface).safeDrawingPadding().imePadding()
            .padding(horizontal = Spacing.inset),
            verticalArrangement = Arrangement.spacedBy(Spacing.item)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(Strings.text(R.string.choose_model), Modifier.weight(1f),
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                TextButton(close) { Text(Strings.text(R.string.cancel)) }
            }
            OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), singleLine = true,
                shape = MaterialTheme.shapes.large,
                placeholder = { Text(Strings.text(R.string.search_models)) },
                trailingIcon = if (query.isEmpty()) null else {
                    { TextButton({ query = "" }) { Text(Strings.text(R.string.clear)) } }
                })
            BoxWithConstraints {
                Column(Modifier.heightIn(max = maxHeight / 2).verticalScroll(rememberScrollState())) {
                    filters(Strings.text(R.string.provider), providers) {
                        it.ifBlank { Strings.text(R.string.unknown) }
                    }
                    if (capabilities.choices.isNotEmpty()) {
                        filters(Strings.text(R.string.capability), capabilities) { Strings.text(it.label) }
                    }
                }
            }
            key(query, provider, capability) {
                val start = if (query.isBlank() && provider == null && capability == null) {
                    matches.indexOf(model).coerceAtLeast(0)
                } else 0
                LazyColumn(Modifier.fillMaxWidth().selectableGroup(), state = rememberLazyListState(start),
                    verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                    if (matches.isEmpty()) item {
                        Text(Strings.text(R.string.no_models), Modifier.padding(Spacing.group))
                        TextButton({ query = ""; provider = null; capability = null }) {
                            Text(Strings.text(R.string.reset_filters))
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
}

@Composable
private fun SetupForm.modelRow(item: JSONObject, close: () -> Unit) {
    val selected = model == item
    val colors = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.large,
        color = if (selected) colors.secondaryContainer else colors.surfaceContainerLow,
        border = BorderStroke(1.dp, if (selected) colors.primary else colors.outlineVariant)) {
        Row(Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton) {
            if (!selected) {
                model = item
                token = ""
                address = item.getString("url")
                error = ""
            }
            close()
        }.padding(Spacing.inset), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end = Spacing.item),
                verticalArrangement = Arrangement.spacedBy(Spacing.compact)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(item.getString("alias"), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold)
                    if (selected) Text("✓", color = colors.primary, style = MaterialTheme.typography.titleLarge)
                }
                val supplier = item.getString("supplier")
                val name = item.getString("model")
                Text(if (supplier.isBlank()) name else "$supplier  ·  $name",
                    style = MaterialTheme.typography.labelMedium, color = colors.primary)
                val description = item.getString("description")
                if (description.isNotBlank()) {
                    Text(description, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                }
                val badges = Capability.entries.filter { it.supports(item) }
                    .joinToString("   ·   ") { Strings.text(it.label) }
                if (badges.isNotEmpty()) {
                    Text(badges, style = MaterialTheme.typography.labelSmall, color = colors.secondary)
                }
            }
        }
    }
}

private fun validEndpoint(value: String) = try {
    val uri = URI(value)
    uri.scheme?.lowercase() in listOf("http", "https") && uri.host != null &&
        uri.userInfo == null && uri.port <= MAX_PORT
} catch (_: java.net.URISyntaxException) {
    false
}

@Composable
private fun SetupForm.setupField(
    label: String, value: String, enabled: Boolean, secret: Boolean = false, change: (String) -> Unit,
) {
    var revealed by remember(label, model, enabled) { mutableStateOf(false) }
    OutlinedTextField(
        value, change, Modifier.fillMaxWidth(), enabled = enabled, singleLine = true,
        shape = MaterialTheme.shapes.medium,
        label = { Text(label) },
        trailingIcon = if (secret) {
            {
                TextButton({ revealed = !revealed }, enabled = enabled) {
                    Text(if (revealed) Strings.text(R.string.hide) else Strings.text(R.string.show))
                }
            }
        } else null,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else KeyboardType.Ascii),
        visualTransformation = if (secret && !revealed) PasswordVisualTransformation() else VisualTransformation.None,
    )
}
