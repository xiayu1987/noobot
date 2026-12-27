/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilitySnapshotPolicyTest {
    @Test fun onlyFocusIndependentActionsTolerateInputFocusChange() {
        assertTrue(AccessibilitySnapshotPolicy.ignoresInputFocus("click"))
        for (op in listOf("focus", "clearFocus", "setText", "selectText", "moveText", "nodeAction", "screenshot")) {
            assertFalse(AccessibilitySnapshotPolicy.ignoresInputFocus(op))
            assertTrue(AccessibilitySnapshotPolicy.retainsAction(op, 1))
        }
    }
    @Test fun allOtherActionsAndAccessibilityFocusRemainSignificant() {
        assertFalse(AccessibilitySnapshotPolicy.retainsAction("click", 1))
        assertFalse(AccessibilitySnapshotPolicy.retainsAction("click", 2))
        for (action in listOf(16, 32, 64, 128, 4096)) {
            assertTrue(AccessibilitySnapshotPolicy.retainsAction("click", action))
        }
    }
}
