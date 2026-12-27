/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityControlPolicyTest {
    private val envelope = setOf(
        "operation", "snapshotId", "session", "id", "target", "expiresAt", "riskLevel", "taskScope"
    )

    @Test fun queriesDoNotRequireDisplayChangingOverlay() {
        assertTrue(AccessibilityControlPolicy.isQuery("magnification", envelope))
        assertTrue(AccessibilityControlPolicy.isQuery("softKeyboard", envelope))
    }

    @Test fun everyControllerMutationStillRequiresReview() {
        for (field in setOf("scale", "centerX", "centerY", "reset")) {
            assertFalse(AccessibilityControlPolicy.isQuery("magnification", envelope + field))
        }
        assertFalse(AccessibilityControlPolicy.isQuery("softKeyboard", envelope + "mode"))
        assertFalse(AccessibilityControlPolicy.isQuery("globalAction", envelope))
        assertFalse(AccessibilityControlPolicy.isQuery("screenshot", envelope))
        assertFalse(AccessibilityControlPolicy.isQuery("click", envelope))
    }
}
