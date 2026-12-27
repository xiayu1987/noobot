/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.view.accessibility.AccessibilityEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityEventPolicyTest {
    @Test fun overlayWindowEventsDoNotInvalidateAppSnapshot() {
        assertFalse(AccessibilityEventPolicy.invalidatesSnapshot(AccessibilityEvent.TYPE_WINDOWS_CHANGED))
        assertFalse(AccessibilityEventPolicy.invalidatesSnapshot(AccessibilityEvent.TYPE_VIEW_CLICKED))
        assertTrue(AccessibilityEventPolicy.invalidatesSnapshot(AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED))
        assertTrue(AccessibilityEventPolicy.invalidatesSnapshot(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED))
        assertTrue(AccessibilityEventPolicy.invalidatesSnapshot(AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED))
    }
}
