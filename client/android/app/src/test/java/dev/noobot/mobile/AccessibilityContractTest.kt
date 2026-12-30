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

class AccessibilityContractTest {
    private val examples: Map<String, Any> = mapOf(
        "packageName" to "com.alibaba.android.rimet",
        "snapshotId" to UUID.randomUUID().toString(), "nodeId" to 1, "direction" to "forward",
        "text" to "上海天气", "selectionStart" to 0, "selectionEnd" to 2,
        "granularity" to 1, "progress" to 1.5, "actionId" to 3
    )
    @Test fun generatedOperationShapes() {
        for ((op, required) in AccessibilityContract.required.filterKeys { it != "gesture" }) {
            val fields = examples.filterKeys { it in required } + uiEnvelope(op)
            assertTrue(op, UiRequest.accepts(op, fields))
            assertFalse(op, UiRequest.accepts(op, fields + ("unexpected" to true)))
            for (key in required) assertFalse("$op/$key", UiRequest.accepts(op, fields - key))
        }
    }
    @Test fun launchFields() {
        val request = uiEnvelope("launchApp") + ("packageName" to "org.example")
        assertTrue(UiRequest.accepts("launchApp", request + ("timeoutMs" to 5000)))
        assertFalse(UiRequest.accepts("launchApp", request + ("timeoutMs" to 0)))
        val longest = "org." + "x".repeat(AccessibilityContract.packageNameLength - 4)
        assertTrue(UiRequest.validPackageName(longest))
        for (name in listOf("org..example", "org.example ", "org", "", longest + "x")) {
            assertFalse(UiRequest.accepts("launchApp", request + ("packageName" to name)))
        }
    }
    @Test fun launchBindingIsLimitedToWindowReads() {
        for (op in listOf("snapshot", "windows", "events")) {
            assertTrue(UiRequest.accepts(op, uiEnvelope(op) + ("expectedPackageName" to "org.example")))
            assertFalse(UiRequest.accepts(op, uiEnvelope(op) + ("expectedPackageName" to "org..example")))
        }
        val op = "capabilities"
        assertFalse(UiRequest.accepts(op, uiEnvelope(op) + ("expectedPackageName" to "org.example")))
    }
    @Test fun typedControlBounds() {
        val ref = mapOf("snapshotId" to examples.getValue("snapshotId"))
        fun valid(op: String, args: Map<String, Any>) = UiRequest.accepts(op, ref + args + uiEnvelope(op))
        assertFalse(valid("magnification", mapOf("scale" to Double.NaN)))
        assertFalse(valid("magnification", mapOf("centerX" to 1)))
        assertFalse(valid("magnification", mapOf("reset" to true, "scale" to 2)))
        assertTrue(valid("magnification", mapOf("reset" to true)))
        assertFalse(valid("softKeyboard", mapOf("mode" to 3)))
        assertTrue(valid("softKeyboard", mapOf("mode" to 2)))
        assertFalse(valid("selectText", mapOf("nodeId" to 1, "selectionStart" to 4, "selectionEnd" to 1)))
    }
}
