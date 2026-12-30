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

    @Test fun everyGrantRequiresReadAndWindowActionsRequireASnapshot() {
        val read = AccessibilityScope.snapshotCategory
        val categories = AccessibilityContract.categories
        assertTrue(AccessibilityScope.validCategories(setOf(read)))
        assertFalse(AccessibilityScope.validCategories(emptySet()))
        assertFalse(AccessibilityScope.validCategories(setOf(read, "unknown")))
        for ((operation, category) in categories.filterValues { it != read }) {
            val required = AccessibilityContract.required.getValue(operation)
            assertTrue(operation, "snapshotId" in required)
            assertFalse(AccessibilityScope.validCategories(setOf(category)))
            assertTrue(AccessibilityScope.validCategories(setOf(read, category)))
        }
    }

    @Test fun basicAccessOpensAndReadsWithoutGrantingNodeActionsOrCapture() {
        val scope = AccessibilityScope(Long.MAX_VALUE, setOf("read"))
        assertTrue(scope.allows("snapshot"))
        assertTrue(scope.allows("launchApp"))
        assertTrue(AccessibilityScope.snapshotCategory in AccessibilityCategories.initial)
        assertFalse(AccessibilityScope.snapshotCategory in AccessibilityCategories.optional)
        assertFalse(AccessibilityScope(Long.MAX_VALUE, setOf("system")).allows("launchApp"))
        assertFalse(scope.allows("home"))
        assertFalse(scope.allows("back"))
        assertTrue(scope.allows("events"))
        assertFalse(scope.allows("click"))
        assertFalse(scope.allows("screenshot"))
        assertFalse(scope.allows("globalAction"))
        assertFalse(scope.allows("unknown"))
    }

    @Test fun foregroundLaunchChecksConsentWithoutResolvingAnActivity() {
        for (allowed in listOf(true, false)) {
            val result = dispatchLaunch(true, { allowed }) { error("Unexpected launcher resolution") }
            assertEquals(if (allowed) LaunchDispatch.ACTIVE else LaunchDispatch.DENIED, result)
        }
    }

    @Test fun launchRechecksConsentAfterResolutionAndDispatchesOnlyOnce() {
        var allowed = true
        var starts = 0
        val start = { starts += 1 }
        val revoked = dispatchLaunch(false, { allowed }) {
            allowed = false
            start
        }
        assertEquals(LaunchDispatch.DENIED, revoked)
        assertEquals(0, starts)
        assertEquals(LaunchDispatch.UNAVAILABLE, dispatchLaunch(false, { true }) { null })
        assertEquals(LaunchDispatch.STARTED, dispatchLaunch(false, { true }) { start })
        assertEquals(1, starts)
    }

    @Test fun capabilitiesStayIndependentAndUnclassifiedConsentIsEmpty() {
        assertTrue(AccessibilityScope(Long.MAX_VALUE, setOf("text")).allows("selectText"))
        assertFalse(AccessibilityScope(Long.MAX_VALUE, setOf("nodes")).allows("gesture"))
        assertFalse(AccessibilityScope(Long.MAX_VALUE, emptySet()).allows("snapshot"))
    }
}
