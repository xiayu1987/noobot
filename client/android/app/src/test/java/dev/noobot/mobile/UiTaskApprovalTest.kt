/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UiTaskApprovalTest {
    @Test fun scopeAndExpiry() {
        val grant = UiTaskApproval()
        grant.approve("a", 10)
        assertFalse(grant.covers("a", 11))
        grant.select("turn")
        grant.approve("a", 10)
        assertTrue(grant.covers("a", 300009))
        assertFalse(grant.covers("b", 11))
        assertFalse(grant.covers("a", 300010))
        grant.select("other")
        assertFalse(grant.covers("a", 12))
    }

    @Test fun reviewBoundary() {
        val grant = UiTaskApproval()
        grant.select("turn")
        for (op in listOf("setText", "click", "scroll")) {
            assertTrue(grant.eligible(op, "搜索", "搜索"))
            assertFalse(grant.eligible(op, "搜索", "发送"))
        }
        assertFalse(grant.eligible("click", "未知", ""))
        assertFalse(grant.eligible("screenshot", "搜索", ""))
    }
}
