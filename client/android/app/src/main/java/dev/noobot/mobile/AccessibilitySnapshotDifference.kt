/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.json.JSONArray

internal object AccessibilitySnapshotDifference {
    fun fields(before: JSONArray, after: JSONArray): Set<String> {
        if (before.length() != after.length()) return setOf("nodeCount")
        val changed = mutableSetOf<String>()
        for (index in 0 until before.length()) {
            val old = before.getJSONObject(index)
            val fresh = after.getJSONObject(index)
            val keys = old.keys().asSequence().toSet() + fresh.keys().asSequence().toSet()
            for (key in keys) if (old.opt(key)?.toString() != fresh.opt(key)?.toString()) changed.add(key)
        }
        return changed
    }
}
