/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

internal object AccessibilityControlPolicy {
    fun isQuery(operation: String, fields: Set<String>): Boolean =
        AccessibilityContract.categories[operation] == "assistive" &&
            AccessibilityContract.optional.getValue(operation).none { it in fields }
}
