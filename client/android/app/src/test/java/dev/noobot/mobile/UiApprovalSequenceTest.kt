/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UiApprovalSequenceTest {
    @Test fun ordinarySequenceDoesNotRenewOrTransferApproval() {
        val approval = UiTaskApproval()
        val turn = "a".repeat(64)
        approval.select(turn)
        approval.approve("app.one", 100L)
        for ((op, label) in listOf("setText" to "关键词", "click" to "搜索", "scroll" to "", "click" to "Next page")) {
            approval.select(turn)
            assertTrue(approval.eligible(op, label, "搜索 Search Next page"))
            assertTrue(approval.covers("app.one", 300099L))
            assertFalse(approval.covers("app.two", 300099L))
        }
        assertFalse(approval.covers("app.one", 300100L))
        approval.approve("app.two", 300101L)
        approval.select("")
        approval.select(turn)
        assertFalse(approval.covers("app.two", 300102L))
    }

    @Test fun individualReviewSurvivesTaskApproval() {
        val approval = UiTaskApproval()
        approval.select("b".repeat(64))
        approval.approve("app.one", 0L)
        for (op in listOf("tap", "swipe", "longClick", "back", "home", "screenshot")) {
            assertFalse(approval.eligible(op, "搜索", "搜索"))
        }
        for (page in listOf("确认删除", "发送", "Submit order", "Share")) {
            assertFalse(approval.eligible("click", "搜索", page))
        }
    }
}
