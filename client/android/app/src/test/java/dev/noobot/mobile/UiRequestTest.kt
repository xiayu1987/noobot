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
    "policyVersion" to AccessibilityContract.policyVersion,
    "operation" to op, "riskLevel" to "critical", "taskScope" to "a".repeat(64)
)

class UiRequestTest {
    private val ref = mapOf("snapshotId" to UUID.randomUUID().toString())
    private val node = ref + ("nodeId" to 1)
    private fun valid(op: String, args: Map<String, Any>) = UiRequest.accepts(op, args + uiEnvelope(op))

    @Test fun leasesAreBoundedByOperationAndRejectCoercion() {
        val now = 1_800_000_000_000L
        for ((op, limit) in mapOf(
            AccessibilityContract.presentationOperation to AccessibilityContract.userInteractionTimeoutMs,
            "snapshot" to AccessibilityContract.accessibilityExecutionLeaseMs
        )) {
            assertTrue(UiRequest.validLease(op, now + 1, now))
            assertTrue(UiRequest.validLease(op, now + limit, now))
            assertFalse(UiRequest.validLease(op, now + limit + 1, now))
            assertFalse(UiRequest.validLease(op, now, now))
            assertFalse(UiRequest.validLease(op, now - 1, now))
            assertFalse(UiRequest.validLease(op, (now + 1).toString(), now))
            assertFalse(UiRequest.validLease(op, null, now))
        }
        assertFalse(UiRequest.validLease("unknown", now + 1, now))
    }

    @Test fun presentationIsVersionedAndSeparateFromExecution() {
        val op = AccessibilityContract.presentationOperation
        val request = mapOf("operation" to op, "policyVersion" to AccessibilityContract.policyVersion,
            "requestId" to "request", "interactionId" to "interaction", "app" to "org.example", "content" to "review")
        assertTrue(UiRequest.accepts(op, request))
        assertFalse(UiRequest.accepts(op, request - "interactionId"))
        assertFalse(UiRequest.accepts(op, request + ("nodeId" to 1)))
        assertFalse(UiRequest.accepts(op, request + ("app" to "")))
        assertFalse(UiRequest.accepts(op, request - "policyVersion"))
    }

    @Test fun requiresExplicitScopeAndRisk() {
        val fields = uiEnvelope("snapshot")
        assertFalse(UiRequest.accepts("snapshot", fields - "policyVersion"))
        assertFalse(UiRequest.accepts("snapshot", fields - "riskLevel"))
        assertFalse(UiRequest.accepts("snapshot", fields - "taskScope"))
        for (level in listOf("low", "medium", "high", "critical"))
            assertTrue(UiRequest.accepts("snapshot", fields + ("riskLevel" to level)))
        assertFalse(UiRequest.accepts("snapshot", fields + ("riskLevel" to "unknown")))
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
