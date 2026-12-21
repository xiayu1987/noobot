/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.app.Application
import android.content.Context
import android.content.res.Configuration
import android.os.FileObserver
import android.os.Handler
import android.os.Looper
import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.File
import java.io.IOException
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

class NoobotApplication : Application() {
    private lateinit var observer: FileObserver

    override fun onCreate() {
        super.onCreate()
        if (getProcessName() == "$packageName:runtime") android.webkit.WebView.setDataDirectorySuffix("runtime")
        val config = File(filesDir, "global.config.json")
        val main = Handler(Looper.getMainLooper())
        observer = object : FileObserver(filesDir, CLOSE_WRITE or MOVED_TO) {
            override fun onEvent(event: Int, path: String?) {
                if (path != config.name) return
                val language = readLanguage(config) ?: return
                main.post { Strings.select(language) }
            }
        }
        observer.startWatching()
        Strings.initialize(this, readLanguage(config))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        Strings.updateDefault(newConfig)
    }

    private fun readLanguage(config: File): String? = try {
        JSONObject(config.readText()).optJSONObject("preferences")?.optString("language")
            ?.takeIf { it == "zh-CN" || it == "en-US" }
    } catch (_: IOException) {
        null
    } catch (_: JSONException) {
        null
    }
}

internal object Strings {
    private lateinit var app: Application
    private var localized by mutableStateOf<Context?>(null)
    var language by mutableStateOf("")
        private set
    @JvmField var onChanged: Runnable? = null
    private var followsSystem = true

    fun initialize(context: Application, saved: String?) {
        app = context
        if (saved == null) updateDefault(context.resources.configuration) else select(saved)
    }

    fun updateDefault(configuration: Configuration) {
        if (!followsSystem) return
        val locales = configuration.locales
        val preferred = (0 until locales.size()).firstOrNull {
            val language = locales[it].language
            language == "zh" || language == "en"
        }
        applyLanguage(if (preferred != null && locales[preferred].language == "zh") "zh-CN" else "en-US")
    }

    fun select(tag: String) {
        followsSystem = false
        applyLanguage(tag)
    }

    private fun applyLanguage(tag: String) {
        if (language == tag) return
        localized = app.createConfigurationContext(Configuration().apply { setLocale(Locale.forLanguageTag(tag)) })
        language = tag
        onChanged?.run()
    }

    @JvmStatic fun text(@StringRes id: Int, vararg args: Any?): String =
        checkNotNull(localized).getString(id, *args)
}
