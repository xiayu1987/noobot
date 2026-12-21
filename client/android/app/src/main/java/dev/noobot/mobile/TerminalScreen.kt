/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ClipData
import android.content.ClipboardManager
import android.view.inputmethod.InputMethodManager
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.json.JSONArray
import org.json.JSONObject

private val keys = linkedMapOf(
    "Esc" to "\u001b", "Tab" to "\t", "Ctrl" to "Ctrl", "^C" to "\u0003", "↵" to "\r",
    "↑" to "\u001b[A", "↓" to "\u001b[B", "←" to "\u001b[D", "→" to "\u001b[C",
    "Alt" to "Alt", "Home" to "\u001b[H", "End" to "\u001b[F", "|" to "|", "~" to "~", "/" to "/",
)

@Composable
internal fun terminalScreen(session: TerminalSession, back: () -> Unit) {
    BackHandler(onBack = back)
    val context = LocalContext.current
    val clipboard = context.getSystemService(ClipboardManager::class.java)
    val web = session.view
    var close by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    fun key(value: String) = web.evaluateJavascript("key(${JSONObject.quote(value)})", null)
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().imePadding()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = back) { Text(Strings.text(R.string.back)) }
                Text("Ubuntu", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = {
                    val text = clipboard.primaryClip?.getItemAt(0)?.text?.toString() ?: return@TextButton
                    if (text.length <= MAX_TERMINAL_INPUT_CHARS) {
                        web.evaluateJavascript("term.paste(${JSONObject.quote(text)})", null)
                    } else {
                        Toast.makeText(context, Strings.text(R.string.input_full), Toast.LENGTH_SHORT).show()
                    }
                }) { Text(Strings.text(R.string.terminal_paste)) }
                Box {
                    TextButton(onClick = { menu = true }) { Text("⋮", style = MaterialTheme.typography.titleLarge) }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem({ Text(Strings.text(R.string.terminal_copy)) }, {
                            menu = false
                            web.evaluateJavascript("copyText()") {
                                val text = JSONArray("[$it]").getString(0)
                                clipboard.setPrimaryClip(ClipData.newPlainText("Ubuntu", text))
                            }
                        })
                        DropdownMenuItem({ Text(Strings.text(R.string.terminal_clear)) }, {
                            menu = false
                            key("Clear")
                        })
                        Row {
                            TextButton(onClick = { key("-") }) { Text("A−") }
                            TextButton(onClick = { key("+") }) { Text("A+") }
                        }
                        DropdownMenuItem({
                            Text(Strings.text(R.string.close_terminal), color = MaterialTheme.colorScheme.error)
                        }, { menu = false; close = true })
                    }
                }
            }
            AndroidView(factory = { session.attach(context) }, modifier = Modifier.fillMaxWidth().weight(1f),
                onRelease = { session.detach() }, update = {})
            terminalKeyboard(web, ::key)
        }
    }
    if (close) {
        val label = Strings.text(R.string.close_terminal)
        confirmAction(Confirmation(label, Strings.text(R.string.stop_shell)), label,
            destructive = true, dismiss = { close = false }) { session.stop() }
    }
}

@Composable
private fun terminalKeyboard(web: android.webkit.WebView, key: (String) -> Unit) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        TextButton(onClick = {
            web.requestFocus()
            web.evaluateJavascript("term.focus()") {
                context.getSystemService(InputMethodManager::class.java).showSoftInput(web, 0)
            }
        }) { Text(Strings.text(R.string.terminal_keyboard)) }
        keys.forEach { (label, value) ->
            TextButton(
                onClick = { key(value) }, modifier = Modifier.width(48.dp),
                contentPadding = PaddingValues(0.dp),
            ) { Text(label) }
        }
    }
}
