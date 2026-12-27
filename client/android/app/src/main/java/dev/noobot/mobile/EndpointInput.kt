/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import java.net.URI
import java.net.URISyntaxException

private const val MAX_PORT = 65535

internal fun endpointInput(raw: String): String {
    if ('\n' !in raw && '\r' !in raw) return raw
    val lines = raw.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.distinct().toList()
    return when (lines.size) {
        0 -> ""
        1 -> lines.single().let { if (validEndpoint(it)) it else raw }
        else -> raw
    }
}

internal fun validEndpoint(value: String) = try {
    val uri = URI(value)
    uri.scheme?.lowercase() in listOf("http", "https") && uri.host != null &&
        uri.userInfo == null && uri.port <= MAX_PORT
} catch (_: URISyntaxException) {
    false
}
