/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.content.MutableContextWrapper
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

internal const val MAX_TERMINAL_INPUT_CHARS = 65536
private const val INPUT_QUEUE_CAPACITY = 128
private const val OUTPUT_WINDOW = 16
private const val COLUMN_SHIFT = 16
private const val MAX_COLUMNS = 1024
private const val MAX_ROWS = 512
private const val LOAD_TIMEOUT_MS = 15000L
private const val STOP_POLL_MS = 100L

internal class TerminalSession(private val app: Context) {
    companion object {
        var current by mutableStateOf<TerminalSession?>(null)
            private set
        var error by mutableStateOf("")
            private set
        fun open(context: Context) {
            if (current != null) return
            error = ""
            current = TerminalSession(context.applicationContext)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayBlockingQueue<ByteArray>(INPUT_QUEUE_CAPACITY)
    private val credits = Semaphore(OUTPUT_WINDOW)
    @Volatile private var size = 0
    @Volatile private var stopped = false
    private var launched = false
    private var attached = false
    private var ended = false
    val wrapper = MutableContextWrapper(app)
    val view: WebView = object : WebView(wrapper) {
        override fun onCreateInputConnection(info: android.view.inputmethod.EditorInfo) =
            super.onCreateInputConnection(info)?.also {
                info.inputType = android.text.InputType.TYPE_CLASS_TEXT or
                    android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
                    android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                info.imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI or
                    android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or
                    android.view.inputmethod.EditorInfo.IME_ACTION_NONE
            }
    }.apply {
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.javaScriptEnabled = true
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse {
                val name = r.url.toString().removePrefix("https://terminal.invalid/")
                val type = when (name) {
                    "index.html" -> "text/html"
                    "xterm.css" -> "text/css"
                    "xterm.js", "addon-fit.js", "terminal.js" -> "application/javascript"
                    else -> return WebResourceResponse("text/plain", "utf-8", null)
                }
                return WebResourceResponse(type, "utf-8", app.assets.open("terminal/$name"))
            }
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                error = Strings.text(R.string.retry)
                stop()
                return true
            }
        }
        addJavascriptInterface(TerminalBridge(), "Pty")
        loadUrl("https://terminal.invalid/index.html")
        main.postDelayed({
            if (!launched && !stopped) {
                error = Strings.text(R.string.retry)
                stop()
            }
        }, LOAD_TIMEOUT_MS)
    }

    fun attach(context: Context): WebView {
        attached = true
        wrapper.baseContext = context
        view.post {
            if (attached && !stopped) {
                view.requestFocus()
                if (launched) view.evaluateJavascript("term.focus()", null)
            }
        }
        return view
    }

    fun detach() {
        attached = false
        wrapper.baseContext = app
        if (ended) view.destroy()
    }

    private inner class TerminalBridge {
        @JavascriptInterface fun resize(cols: Int, rows: Int) {
            size = (cols.coerceIn(2, MAX_COLUMNS) shl COLUMN_SHIFT) or rows.coerceIn(1, MAX_ROWS)
            main.post {
                if (!launched && !stopped) {
                    launched = true
                    thread(name = "Ubuntu-PTY") { runShell() }
                }
            }
        }

        @JavascriptInterface fun send(text: String) {
            if (text.isEmpty() || stopped) return
            if (text.length > MAX_TERMINAL_INPUT_CHARS || !queue.offer(text.toByteArray())) {
                main.post { Toast.makeText(app, Strings.text(R.string.input_full), Toast.LENGTH_SHORT).show() }
            }
        }
        @JavascriptInterface fun ack() = credits.release()
    }

    fun dimensions() = if (stopped) 0 else size
    fun input(): ByteArray? = queue.poll()
    fun output(bytes: ByteArray) {
        while (!stopped && !credits.tryAcquire(STOP_POLL_MS, TimeUnit.MILLISECONDS)) Unit
        if (stopped) return
        val chunk = Base64.encodeToString(bytes, Base64.NO_WRAP)
        main.post { if (!stopped) view.evaluateJavascript("receive('$chunk')", null) }
    }
    private external fun runPty(argv: Array<String>, env: Array<String>): Int

    private fun runShell() {
        var failure = ""
        try {
            System.loadLibrary("noobot_pty")
            Ubuntu.withAccess {
                check(Ubuntu.ready(app)) { Strings.text(R.string.repair) }
                val p = Ubuntu.terminal(app)
                val env = p.environment().map { "${it.key}=${it.value}" }.toTypedArray()
                val code = runPty(p.command().toTypedArray(), env)
                if (!stopped && code != 0) failure = Strings.text(R.string.shell_exit, code)
            }
        } catch (e: java.io.IOException) {
            failure = e.toString()
        } catch (e: IllegalStateException) {
            failure = e.toString()
        } catch (e: UnsatisfiedLinkError) {
            android.util.Log.e("TerminalSession", "PTY linkage failed", e)
            failure = Strings.text(R.string.repair)
        } finally {
            main.post {
                if (failure.isNotEmpty()) error = failure
                finish()
            }
        }
    }

    fun stop() {
        stopped = true
        if (!launched) finish()
    }

    private fun finish() {
        if (ended) return
        stopped = true
        ended = true
        if (current === this) current = null
        if (!attached) view.destroy()
    }
}
