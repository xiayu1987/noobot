/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityMagnificationSnapshotPolicyTest {
    @Test fun onlyMagnificationControllerIgnoresViewportTransforms() {
        assertTrue(AccessibilitySnapshotPolicy.ignoresScreenBounds("magnification"))
        for (operation in AccessibilityContract.required.keys - "magnification") {
            assertFalse(operation, AccessibilitySnapshotPolicy.ignoresScreenBounds(operation))
        }
        assertFalse(AccessibilitySnapshotPolicy.ignoresInputFocus("magnification"))
    }
}
