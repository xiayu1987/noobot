/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class AccessibilityLauncherTest {
    @Test fun resolutionDeniedDoesNotStart() {
        val result = dispatchLaunch(false, { true }) { throw SecurityException() }
        assertEquals(LaunchDispatch.DENIED, result)
    }

    @Test fun platformDenialIsTerminal() {
        var attempts = 0
        val result = dispatchLaunch(false, { true }) {
            { attempts++; throw SecurityException() }
        }
        assertEquals(LaunchDispatch.DENIED, result)
        assertEquals(1, attempts)
    }

    @Test(expected = IllegalStateException::class)
    fun unexpectedFailureIsNotAPermissionDecision() {
        dispatchLaunch(false, { true }) { { error("unexpected") } }
    }
}
