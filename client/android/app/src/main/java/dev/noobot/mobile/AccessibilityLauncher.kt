/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent

internal fun launcherIntent() = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

internal enum class LaunchDispatch { ACTIVE, DENIED, UNAVAILABLE, STARTED }

internal fun dispatchLaunch(
    foreground: Boolean, valid: () -> Boolean, resolve: () -> (() -> Unit)?
): LaunchDispatch {
    val start = try {
        if (foreground) null else resolve()
    } catch (_: SecurityException) {
        return LaunchDispatch.DENIED
    }
    return when {
        !valid() -> LaunchDispatch.DENIED
        foreground -> LaunchDispatch.ACTIVE
        start == null -> LaunchDispatch.UNAVAILABLE
        else -> try {
            start()
            LaunchDispatch.STARTED
        } catch (_: ActivityNotFoundException) {
            LaunchDispatch.UNAVAILABLE
        } catch (_: SecurityException) {
            LaunchDispatch.DENIED
        }
    }
}

internal fun Context.resolveLauncher(app: String): (() -> Unit)? {
    val intent = launcherIntent().setPackage(app)
    val activity = packageManager.resolveActivity(intent, 0)?.activityInfo
        ?.takeIf { it.packageName == app && it.exported } ?: return null
    intent.setClassName(app, activity.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return { startActivity(intent) }
}
