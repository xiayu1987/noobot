/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID

internal fun uiEnvelope(op: String) = mapOf(
    "operation" to op, "riskLevel" to "critical", "taskScope" to "a".repeat(64)
)

class UiRequestTest {
    private val ref = mapOf("snapshotId" to UUID.randomUUID().toString())
    private val node = ref + ("nodeId" to 1)
    private fun valid(op: String, args: Map<String, Any>) = UiRequest.accepts(op, args + uiEnvelope(op))

    @Test fun requiresExplicitScopeAndRisk() {
        val fields = uiEnvelope("snapshot")
        assertFalse(UiRequest.accepts("snapshot", fields - "riskLevel"))
        assertFalse(UiRequest.accepts("snapshot", fields - "taskScope"))
        assertFalse(UiRequest.accepts("snapshot", fields + ("riskLevel" to "low")))
        assertFalse(UiRequest.accepts("snapshot", fields + ("taskScope" to "bad")))
    }

    @Test fun allOperations() {
        for (op in listOf("snapshot", "windows")) assertTrue(valid(op, emptyMap()))
        for (op in listOf("home", "back", "wait", "screenshot")) assertTrue(valid(op, ref))
        for (op in listOf("tap", "click", "longClick")) assertTrue(valid(op, node))
        for (op in listOf("scroll", "swipe")) assertTrue(valid(op, node + ("direction" to "forward")))
        assertTrue(valid("setText", node + ("text" to "上海天气")))
    }

    @Test fun rejectsUnexpectedOrCoercedArguments() {
        assertFalse(valid("magnification", ref + ("reset" to false)))
        assertTrue(valid("magnification", ref + ("reset" to true)))
        assertFalse(valid("snapshot", ref))
        assertFalse(valid("click", node + ("nodeId" to "1")))
        assertFalse(valid("click", node + ("nodeId" to 1.5)))
        assertFalse(valid("setText", node + ("text" to 123)))
        assertFalse(valid("wait", ref + ("timeoutMs" to 10001)))
        assertFalse(valid("swipe", node))
        assertFalse(valid("tap", node + ("x" to 40)))
        assertFalse(valid("home", emptyMap()))
        assertFalse(valid("other", node))
    }
}
