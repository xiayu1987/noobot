/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.json.JSONArray
import org.json.JSONObject

internal class AccessibilityEvents {
    private val buffer = AccessibilityEventBuffer()
    fun clear() = buffer.clear()
    fun add(app: String, window: Int, type: Int, time: Long) {
        if (type !in AccessibilityContract.eventTypes) return
        buffer.add(app, window, type, time)
    }
    fun read(app: String, cursor: Long?, types: Set<Int>): JSONObject {
        val batch = buffer.read(app, cursor, types)
        return JSONObject().put("exitCode", 0).put("cursor", batch.cursor).put("hasMore", batch.hasMore)
            .put("lost", batch.lost).put("events", JSONArray().apply {
                batch.entries.forEach { put(JSONObject().put("cursor", it.cursor).put("packageName", it.app)
                    .put("windowId", it.window).put("eventType", it.type).put("eventTime", it.time)) }
            })
    }
}

internal class AccessibilityEventBuffer {
    data class Entry(val cursor: Long, val app: String, val window: Int, val type: Int, val time: Long)
    data class Batch(val cursor: Long, val hasMore: Boolean, val lost: Boolean, val entries: List<Entry>)
    private val entries = ArrayDeque<Entry>()
    private var sequence = 0L
    fun clear() { entries.clear(); sequence = 0L }
    fun add(app: String, window: Int, type: Int, time: Long) {
        entries.addLast(Entry(++sequence, app, window, type, time))
        while (entries.size > AccessibilityContract.eventBuffer) entries.removeFirst()
    }
    fun read(app: String, cursor: Long?, types: Set<Int>): Batch {
        val from = cursor ?: sequence
        require(from in 0..sequence)
        val oldest = entries.firstOrNull()?.cursor ?: (sequence + 1)
        val matches = entries.filter { it.cursor > from && it.app == app && (types.isEmpty() || it.type in types) }
        val batch = matches.take(AccessibilityContract.eventBatch)
        val more = matches.size > batch.size
        return Batch(if (more) batch.last().cursor else sequence, more, from < oldest - 1, batch)
    }
}
