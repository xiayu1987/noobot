/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.AccessibilityService
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

internal class AccessibilityControls(private val service: AccessibilityService) {
    private val touchExploration get() = service
        .getSystemService(android.view.accessibility.AccessibilityManager::class.java).isTouchExplorationEnabled
    fun unavailable(op: String): JSONObject? = when {
        op in setOf("accessibilityFocus", "clearAccessibilityFocus") && !touchExploration ->
            uiError("UI_TOUCH_EXPLORATION_REQUIRED")
        op == "screenshot" && Build.VERSION.SDK_INT < captureApi -> uiError("UI_CAPTURE_UNSUPPORTED")
        else -> null
    }

    fun capabilities(scopes: Map<String, AccessibilityScope>): JSONObject = JSONObject()
        .put("exitCode", 0).put("apiLevel", Build.VERSION.SDK_INT)
        .put("authorization", JSONObject().apply {
            val now = android.os.SystemClock.elapsedRealtime()
            scopes.forEach { (app, scope) ->
                val persistent = scope.deadline == Long.MAX_VALUE
                put(app, JSONObject().put("categories", JSONArray(scope.categories.toList()))
                    .put("persistent", persistent)
                    .put("remainingMs", if (persistent) JSONObject.NULL else scope.deadline - now))
            }
        })
        .put("touchExplorationEnabled", touchExploration)
        .put("conditions", JSONObject().put("launchApp", "requires_active_window_or_exported_launcher")
            .put("accessibilityFocus", "requires_touch_exploration")
            .put("nodeActions", "must_be_advertised_and_accepted_by_app")
            .put("magnification", "controller_may_reject_changes")
            .put("softKeyboard", "controller_may_reject_changes"))
        .put("operations", JSONArray(AccessibilityContract.required.keys.toList()))
        .put("globalActions", JSONArray().apply {
            service.systemActions.filter { it.id != AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT }.forEach {
                put(JSONObject().put("id", it.id).put("label", it.label?.toString()?.take(labelLength)))
            }
        }).put("windowScreenshot", JSONObject().put("supported", Build.VERSION.SDK_INT >= captureApi)
            .put("reason", if (Build.VERSION.SDK_INT >= captureApi) "secure_windows_may_deny" else "requires_api_34"))
        .put("events", JSONObject().put("buffer", AccessibilityContract.eventBuffer)
            .put("batch", AccessibilityContract.eventBatch)
            .put("eventTypes", JSONArray(AccessibilityContract.eventTypes.toList())))
        .put("limitations", JSONArray(listOf("no_shell_or_file_access", "no_cross_window_gestures",
            "no_continued_stroke_between_requests", "no_sensitive_node_actions",
            "custom_actions_without_arguments_only",
            "no_key_filter_or_fingerprint_capture", "auxiliary_controls_require_local_review")))

    fun run(op: String, request: JSONObject): JSONObject = when (op) {
        "back", "home", "globalAction" -> global(op, request)
        "magnification" -> magnification(request)
        "softKeyboard" -> keyboard(request)
        else -> uiError("UI_OPERATION_UNSUPPORTED")
    }

    private fun global(op: String, request: JSONObject): JSONObject {
        val id = when (op) {
            "back" -> AccessibilityService.GLOBAL_ACTION_BACK
            "home" -> AccessibilityService.GLOBAL_ACTION_HOME
            else -> request.getInt("actionId")
        }
        return when {
            id == AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT || service.systemActions.none { it.id == id } ->
                uiError("UI_ACTION_UNSUPPORTED")
            service.performGlobalAction(id) ->
                JSONObject().put("exitCode", 0).put("accepted", true).put("verified", false)
            else -> uiError("UI_ACTION_FAILED")
        }
    }

    private fun magnification(request: JSONObject): JSONObject {
        val control = service.magnificationController
        val changed = request.has("scale") || request.has("centerX") || request.optBoolean("reset")
        val accepted = when {
            request.optBoolean("reset") -> control.reset(false)
            !changed -> true
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> control.setMagnificationConfig(
                android.accessibilityservice.MagnificationConfig.Builder().apply {
                    if (request.has("scale")) setScale(request.getDouble("scale").toFloat())
                    if (request.has("centerX")) setCenterX(request.getDouble("centerX").toFloat())
                    if (request.has("centerY")) setCenterY(request.getDouble("centerY").toFloat())
                }.build(), false
            )
            else -> legacyMagnification(request)
        }
        return controlResult(accepted).put("verified", !changed)
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val state = control.magnificationConfig
                    put("scale", state?.scale).put("centerX", state?.centerX).put("centerY", state?.centerY)
                } else {
                    put("scale", control.scale).put("centerX", control.centerX).put("centerY", control.centerY)
                }
            }
    }

    private fun legacyMagnification(request: JSONObject): Boolean {
        val control = service.magnificationController
        val scale = !request.has("scale") || control.setScale(request.getDouble("scale").toFloat(), false)
        val center = !request.has("centerX") || control.setCenter(
            request.getDouble("centerX").toFloat(), request.getDouble("centerY").toFloat(), false
        )
        return scale && center
    }

    private fun keyboard(request: JSONObject): JSONObject {
        val control = service.softKeyboardController
        val accepted = !request.has("mode") || control.setShowMode(request.getInt("mode"))
        return controlResult(accepted).put("mode", control.showMode)
            .put("verified", !request.has("mode") || control.showMode == request.getInt("mode"))
    }

    private fun controlResult(accepted: Boolean) = JSONObject()
        .put("exitCode", if (accepted) 0 else 1).put("accepted", accepted)
        .apply { if (!accepted) put("error", "UI_CONTROL_FAILED") }

    private companion object {
        const val labelLength = 160
        const val captureApi = Build.VERSION_CODES.UPSIDE_DOWN_CAKE
    }
}
