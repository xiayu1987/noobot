/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo as Node
import org.json.JSONObject

internal object AccessibilityActions {
    private const val customActionStart = 0x01000000
    private val standard = mapOf(
        "click" to Node.ACTION_CLICK, "longClick" to Node.ACTION_LONG_CLICK,
        "setText" to Node.ACTION_SET_TEXT, "focus" to Node.ACTION_FOCUS,
        "clearFocus" to Node.ACTION_CLEAR_FOCUS, "accessibilityFocus" to Node.ACTION_ACCESSIBILITY_FOCUS,
        "clearAccessibilityFocus" to Node.ACTION_CLEAR_ACCESSIBILITY_FOCUS,
        "selectText" to Node.ACTION_SET_SELECTION,
        "showOnScreen" to Node.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id,
        "setProgress" to Node.AccessibilityAction.ACTION_SET_PROGRESS.id
    )
    private fun actionId(op: String, request: JSONObject): Int? = when (op) {
        "scroll" -> if (request.getString("direction") == "forward")
            Node.ACTION_SCROLL_FORWARD else Node.ACTION_SCROLL_BACKWARD
        "moveText" -> if (request.getString("direction") == "forward")
            Node.ACTION_NEXT_AT_MOVEMENT_GRANULARITY else Node.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY
        "nodeAction" -> request.getInt("actionId").also { require(it >= customActionStart) }
        else -> standard[op]
    }

    fun perform(node: Node, op: String, request: JSONObject): JSONObject {
        val action = actionId(op, request) ?: return uiError("UI_OPERATION_UNSUPPORTED")
        return if (!node.isEnabled || node.actionList.none { it.id == action }) uiError("UI_ACTION_UNSUPPORTED")
        else if (node.performAction(action, arguments(node, op, request)))
            JSONObject().put("exitCode", 0).put("accepted", true).put("verified", false)
        else uiError("UI_ACTION_FAILED")
    }

    private fun arguments(node: Node, op: String, request: JSONObject): Bundle {
        val args = Bundle()
        when (op) {
            "setText" -> {
                require(node.isEditable)
                args.putCharSequence(Node.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, request.getString("text"))
            }
            "selectText" -> {
                require(request.getInt("selectionEnd") <= (node.text?.length ?: 0))
                args.putInt(Node.ACTION_ARGUMENT_SELECTION_START_INT, request.getInt("selectionStart"))
                args.putInt(Node.ACTION_ARGUMENT_SELECTION_END_INT, request.getInt("selectionEnd"))
            }
            "moveText" -> {
                val granularity = request.getInt("granularity")
                require(node.movementGranularities and granularity != 0)
                args.putInt(Node.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT, granularity)
                args.putBoolean(Node.ACTION_ARGUMENT_EXTEND_SELECTION_BOOLEAN, request.optBoolean("extendSelection"))
            }
            "setProgress" -> {
                val range = requireNotNull(node.rangeInfo)
                val value = request.getDouble("progress").toFloat()
                require(value.isFinite() && value >= range.min && value <= range.max)
                args.putFloat(Node.ACTION_ARGUMENT_PROGRESS_VALUE, value)
            }
        }
        return args
    }
}
