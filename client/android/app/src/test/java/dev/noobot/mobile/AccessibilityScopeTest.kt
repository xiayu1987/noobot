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
    @Test fun onlyExplicitlyResumedAppsReturnAfterPauseAndReconnect() {
        val permanent = AccessibilityScope(Long.MAX_VALUE, setOf("read", "text"))
        val remembered = mapOf("app.first" to permanent, "app.second" to permanent)
        val temporary = mapOf("app.second" to AccessibilityScope(100, setOf("read")))
        assertEquals(temporary, effectiveScopes(remembered, emptySet(), temporary, 99))
        assertTrue(effectiveScopes(remembered, emptySet(), emptyMap(), 99).isEmpty())
        val selected = setOf("app.first")
        val resumed = mapOf("app.first" to permanent)
        assertEquals(resumed, effectiveScopes(remembered, selected, emptyMap(), 99))
        assertEquals(resumed, effectiveScopes(remembered, selected, temporary, 100))
        assertEquals(temporary, effectiveScopes(remembered, temporary.keys, temporary, 99))
        assertEquals(remembered, effectiveScopes(remembered, remembered.keys, temporary, 100))
        assertTrue(effectiveScopes(emptyMap(), selected, emptyMap(), 100).isEmpty())
    }

    @Test fun snapshotAndWaitReferenceBelongToOneAppAndTurn() {
        val page = AccessibilityPage("snapshot", "app.first", "first", 1L, "tree")
        assertTrue(page.matches("snapshot", "app.first", "first"))
        assertFalse(page.matches("snapshot", "app.second", "first"))
        assertFalse(page.matches("snapshot", "app.first", "second"))
        assertFalse(page.matches("other", "app.first", "first"))
        val changed = page.copy(content = null)
        assertTrue(changed.matches("snapshot", "app.first", "first"))
        assertFalse(changed.matches("snapshot", "app.first", "second"))
    }

    @Test fun everyOperationHasExactlyOneCategory() {
        assertEquals(AccessibilityContract.required.keys, AccessibilityContract.categories.keys)
        assertEquals(setOf("read", "nodes", "text", "gestures", "system", "capture", "assistive"),
            AccessibilityContract.categories.values.toSet())
    }

    @Test fun everyNonReadCategoryDependsOnSnapshots() {
        val read = AccessibilityScope.snapshotCategory
        val categories = AccessibilityContract.categories
        assertTrue(AccessibilityScope.validCategories(setOf(read)))
        assertFalse(AccessibilityScope.validCategories(emptySet()))
        assertFalse(AccessibilityScope.validCategories(setOf(read, "unknown")))
        for ((operation, category) in categories.filterValues { it != read }) {
            assertTrue(operation, "snapshotId" in AccessibilityContract.required.getValue(operation))
            assertFalse(AccessibilityScope.validCategories(setOf(category)))
            assertTrue(AccessibilityScope.validCategories(setOf(read, category)))
        }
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
