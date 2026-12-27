/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityEventBufferTest {
    private val buffer = AccessibilityEventBuffer()
    private fun add(count: Int, app: String = "fixture.a", type: Int = 1) {
        repeat(count) { buffer.add(app, 1, type, it.toLong()) }
    }

    @Test fun overflowIsBoundedAndReportsLoss() {
        add(AccessibilityContract.eventBuffer + 1)
        val first = buffer.read("fixture.a", 0, emptySet())
        assertTrue(first.lost)
        assertTrue(first.hasMore)
        assertEquals(2L, first.entries.first().cursor)
        assertEquals(AccessibilityContract.eventBatch, first.entries.size)
        val next = buffer.read("fixture.a", first.cursor, emptySet())
        assertFalse(next.lost)
        assertFalse(next.hasMore)
        assertEquals(AccessibilityContract.eventBuffer, first.entries.size + next.entries.size)
    }

    @Test fun filtersNeverReturnOtherAppsOrTypes() {
        add(1)
        add(1, "fixture.b")
        add(1, type = 2)
        val result = buffer.read("fixture.a", 0, setOf(2))
        assertEquals(listOf(2), result.entries.map { it.type })
        assertTrue(result.entries.all { it.app == "fixture.a" })
        assertEquals(3L, result.cursor)
        assertFalse(result.hasMore)
    }

    @Test fun omittedCursorStartsAtCurrentPosition() {
        add(1)
        val result = buffer.read("fixture.a", null, emptySet())
        assertTrue(result.entries.isEmpty())
        assertEquals(1L, result.cursor)
        assertFalse(result.lost)
    }

    @Test fun clearDiscardsPriorSessionMetadata() {
        add(1)
        buffer.clear()
        assertTrue(buffer.read("fixture.a", 0, emptySet()).entries.isEmpty())
        assertEquals(0L, buffer.read("fixture.a", null, emptySet()).cursor)
    }

    @Test(expected = IllegalArgumentException::class)
    fun futureCursorIsRejected() { buffer.read("fixture.a", 1, emptySet()) }

    @Test(expected = IllegalArgumentException::class)
    fun negativeCursorIsRejected() { buffer.read("fixture.a", -1, emptySet()) }
}
