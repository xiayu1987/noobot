/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.UUID

private val packageSeparator = Regex("[,，\\s]+")
internal fun packageNames(raw: String) = raw.split(packageSeparator).filter { it.isNotBlank() }.toSet()

internal data class AccessibilityScope(val deadline: Long, val categories: Set<String>) {
    fun allows(operation: String) = AccessibilityContract.categories[operation] in categories
}

internal class AccessibilityConsentStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("ui_access", Context.MODE_PRIVATE)
    var paused: Boolean
        get() = prefs.getBoolean("paused", false)
        set(value) { prefs.edit().putBoolean("paused", value).apply() }
    val apps: Set<String> get() = prefs.getStringSet("persistent_apps", emptySet()).orEmpty().toSet()
    val scopes: Map<String, AccessibilityScope> get() = apps.filter(::allowed).associateWith {
        AccessibilityScope(Long.MAX_VALUE, prefs.getStringSet("capabilities:$it", emptySet()).orEmpty().toSet())
    }.filterValues { it.categories.isNotEmpty() }

    fun allowed(app: String) = app.matches(packageName) &&
        app != context.packageName && !app.startsWith("dev.noobot.")

    fun remember(apps: Set<String>, categories: Set<String>) {
        val edit = prefs.edit().putStringSet("persistent_apps", this.apps + apps)
        apps.forEach { edit.putStringSet("capabilities:$it", categories) }
        edit.apply()
    }

    fun remove(app: String) {
        prefs.edit().putStringSet("persistent_apps", apps - app).remove("capabilities:$app").apply()
    }

    fun clear() { prefs.edit().clear().putBoolean("paused", true).apply() }

    private companion object {
        val packageName = Regex("[a-zA-Z][a-zA-Z0-9_]*(?:[.][a-zA-Z][a-zA-Z0-9_]*)+")
    }
}

internal class AccessibilityConsent(
    context: Context, private val unlocked: () -> Boolean, private val reset: () -> Unit
) {
    data class Grant(val scopes: Map<String, AccessibilityScope>, val id: String, val deadline: Long)
    val store = AccessibilityConsentStore(context)
    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var grant: Grant? = null
    val active: Grant? get() = grant?.takeIf { SystemClock.elapsedRealtime() < it.deadline }
    private val expire = Runnable { replace(grant?.scopes.orEmpty()) }

    fun suspend() {
        grant = null
        handler.removeCallbacks(expire)
        reset()
    }

    private fun replace(scopes: Map<String, AccessibilityScope>) {
        suspend()
        val now = SystemClock.elapsedRealtime()
        val live = scopes.filterValues { it.deadline > now }
        val deadline = live.values.minOfOrNull { it.deadline } ?: return
        grant = Grant(live, UUID.randomUUID().toString(), deadline)
        if (deadline != Long.MAX_VALUE) handler.postDelayed(expire, deadline - now)
    }

    fun restore() {
        if (unlocked() && !store.paused) replace(store.scopes)
    }

    fun resume(chosen: Set<String>): Boolean {
        val scopes = store.scopes
        val allowed = chosen.isNotEmpty() && scopes.keys.containsAll(chosen)
        return if (unlocked() && allowed) {
            store.paused = false
            replace(grant?.scopes.orEmpty() + scopes.filterKeys { it in chosen })
            true
        } else false
    }

    fun authorize(raw: String, permanent: Boolean, categories: Set<String>): Boolean {
        val apps = packageNames(raw)
        val validApps = apps.size in 1..maxApps && apps.all(store::allowed)
        val validCategories = categories.isNotEmpty() &&
            categories.all { it in AccessibilityContract.categories.values }
        return if (unlocked() && validApps && validCategories) {
            store.paused = false
            if (permanent) store.remember(apps, categories)
            val deadline = if (permanent) Long.MAX_VALUE else SystemClock.elapsedRealtime() + temporaryMs
            replace(grant?.scopes.orEmpty() + apps.associateWith { AccessibilityScope(deadline, categories.toSet()) })
            true
        } else false
    }

    fun revoke(app: String) {
        store.remove(app)
        replace(grant?.scopes.orEmpty() - app)
    }

    private companion object {
        const val maxApps = 32
        const val temporaryMs = 300_000L
    }
}
