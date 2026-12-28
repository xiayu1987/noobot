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

    companion object {
        val snapshotCategory = AccessibilityContract.categories.getValue("snapshot")
        fun validCategories(selection: Set<String>) =
            snapshotCategory in selection && selection.all { it in AccessibilityContract.categories.values }
    }
}

internal fun effectiveScopes(
    persistent: Map<String, AccessibilityScope>, enabled: Set<String>,
    temporary: Map<String, AccessibilityScope>, now: Long
): Map<String, AccessibilityScope> =
    persistent.filterKeys { it in enabled } + temporary.filterValues { it.deadline > now }

internal class AccessibilityConsentStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("ui_access", Context.MODE_PRIVATE)
    private val enabled: Set<String> get() = prefs.getStringSet(ENABLED, emptySet()).orEmpty()
    fun pause() { prefs.edit().remove(ENABLED).apply() }
    fun resume(chosen: Set<String>) { prefs.edit().putStringSet(ENABLED, enabled + chosen).apply() }
    fun current(temporary: Map<String, AccessibilityScope>, now: Long) =
        effectiveScopes(scopes, enabled, temporary, now)
    val apps: Set<String> get() = prefs.getStringSet("persistent_apps", emptySet()).orEmpty().toSet()
    val scopes: Map<String, AccessibilityScope> get() = apps.filter(::allowed).associateWith {
        AccessibilityScope(Long.MAX_VALUE, prefs.getStringSet("capabilities:$it", emptySet()).orEmpty().toSet())
    }.filterValues { AccessibilityScope.validCategories(it.categories) }

    fun allowed(app: String) = app.matches(packageName) &&
        app != context.packageName && !app.startsWith("dev.noobot.")

    fun remember(apps: Set<String>, categories: Set<String>) {
        val edit = prefs.edit().putStringSet("persistent_apps", this.apps + apps)
            .putStringSet(ENABLED, enabled + apps)
        apps.forEach { edit.putStringSet("capabilities:$it", categories) }
        edit.apply()
    }

    fun remove(app: String) {
        prefs.edit().putStringSet("persistent_apps", apps - app).putStringSet(ENABLED, enabled - app)
            .remove("capabilities:$app").apply()
    }

    fun clear() { prefs.edit().clear().apply() }

    private companion object {
        const val ENABLED = "enabled_apps"
        val packageName = Regex("[a-zA-Z][a-zA-Z0-9_]*(?:[.][a-zA-Z][a-zA-Z0-9_]*)+")
    }
}

internal class AccessibilityConsent(
    context: Context, private val unlocked: () -> Boolean, private val reset: () -> Unit
) {
    data class Grant(val scopes: Map<String, AccessibilityScope>, val id: String, val deadline: Long)
    private val store = AccessibilityConsentStore(context)
    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var grant: Grant? = null
    val active: Grant? get() = grant?.takeIf { SystemClock.elapsedRealtime() < it.deadline }
    private val temporary get() = grant?.scopes.orEmpty().filterValues { it.deadline != Long.MAX_VALUE }
    private val expire = Runnable { replace(temporary) }

    fun suspend() {
        grant = null
        handler.removeCallbacks(expire)
        reset()
    }

    private fun replace(transientScopes: Map<String, AccessibilityScope>) {
        suspend()
        if (!unlocked()) return
        val now = SystemClock.elapsedRealtime()
        val live = store.current(transientScopes, now)
        val deadline = live.values.minOfOrNull { it.deadline } ?: return
        grant = Grant(live, UUID.randomUUID().toString(), deadline)
        if (deadline != Long.MAX_VALUE) handler.postDelayed(expire, deadline - now)
    }

    fun restore() {
        if (grant == null) replace(emptyMap())
    }

    fun resume(chosen: Set<String>): Boolean {
        val scopes = store.scopes
        val allowed = chosen.isNotEmpty() && scopes.keys.containsAll(chosen)
        return if (unlocked() && allowed) {
            store.resume(chosen)
            replace(temporary - chosen)
            true
        } else false
    }

    fun authorize(raw: String, permanent: Boolean, categories: Set<String>): Boolean {
        val apps = packageNames(raw)
        val validApps = apps.size in 1..maxApps && apps.all(store::allowed)
        return if (unlocked() && validApps && AccessibilityScope.validCategories(categories)) {
            if (permanent) {
                store.remember(apps, categories)
                replace(temporary - apps)
            } else {
                val scope = AccessibilityScope(SystemClock.elapsedRealtime() + temporaryMs, categories.toSet())
                replace(temporary + apps.associateWith { scope })
            }
            true
        } else false
    }

    fun revoke(app: String) {
        store.remove(app)
        replace(temporary - app)
    }

    private companion object {
        const val maxApps = 32
        const val temporaryMs = 300_000L
    }
}
