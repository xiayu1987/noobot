/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

internal class UiTaskApproval {
    private var task = ""
    private val deadlines = mutableMapOf<String, Long>()

    fun select(scope: String) {
        if (task != scope) deadlines.clear()
        task = scope
    }

    fun approve(app: String, now: Long) {
        if (task.isNotEmpty()) deadlines[app] = now + approvalMs
    }

    fun covers(app: String, now: Long) = now < (deadlines[app] ?: 0L)

    fun eligible(op: String, target: String, page: String): Boolean {
        if (task.isEmpty() || risky.containsMatchIn(page)) return false
        return when (op) {
            "scroll", "setText" -> true
            "click" -> ordinary.matches(target.trim())
            else -> false
        }
    }

    private val ordinary = Regex(
        "搜索|查询|查找|下一页|上一页|展开|收起|Search|Find|Next page|Previous page|Expand|Collapse", RegexOption.IGNORE_CASE
    )
    private val risky = Regex(
        "发送|删除|提交|确认|下单|购买|同意|发布|清空|移除|分享|" +
            "send|delete|submit|confirm|order|purchase|agree|publish|remove|share", RegexOption.IGNORE_CASE
    )
    private companion object { const val approvalMs = 300_000L }
}
