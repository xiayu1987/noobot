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

class AccessibilityScopeTest {
    @Test fun everyOperationHasExactlyOneCategory() {
        assertEquals(AccessibilityContract.required.keys, AccessibilityContract.categories.keys)
        assertEquals(setOf("read", "nodes", "text", "gestures", "system", "capture", "assistive"),
            AccessibilityContract.categories.values.toSet())
    }

    @Test fun readDoesNotAuthorizeMutationOrCapture() {
        val scope = AccessibilityScope(Long.MAX_VALUE, setOf("read"))
        assertTrue(scope.allows("snapshot"))
        assertTrue(scope.allows("events"))
        assertFalse(scope.allows("click"))
        assertFalse(scope.allows("screenshot"))
        assertFalse(scope.allows("globalAction"))
        assertFalse(scope.allows("unknown"))
    }

    @Test fun capabilitiesStayIndependentAndUnclassifiedConsentIsEmpty() {
        assertTrue(AccessibilityScope(Long.MAX_VALUE, setOf("text")).allows("selectText"))
        assertFalse(AccessibilityScope(Long.MAX_VALUE, setOf("nodes")).allows("gesture"))
        assertFalse(AccessibilityScope(Long.MAX_VALUE, emptySet()).allows("snapshot"))
    }
}
