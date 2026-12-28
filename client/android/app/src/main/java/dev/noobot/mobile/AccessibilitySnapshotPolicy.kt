/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

internal data class AccessibilityPage<Content>(
    val id: String, val app: String, val taskScope: String, val version: Long, val content: Content?
) {
    fun matches(snapshotId: String, target: String, scope: String) =
        id == snapshotId && app == target && taskScope == scope
}

internal object AccessibilitySnapshotPolicy {
    private val focusIndependent = setOf(
        "click", "longClick", "tap", "swipe", "scroll", "gesture", "showOnScreen", "setProgress"
    )
    fun ignoresScreenBounds(operation: String) = operation == "magnification"
    fun ignoresInputFocus(operation: String) = operation in focusIndependent
    fun retainsAction(operation: String, action: Int) = !ignoresInputFocus(operation) || action !in setOf(1, 2)
}
