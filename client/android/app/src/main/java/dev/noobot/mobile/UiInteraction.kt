/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.util.Base64
import java.io.ByteArrayOutputStream
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo as Node
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun uiError(code: String) = JSONObject().put("error", code).put("exitCode", 1)
private fun success() = JSONObject().put("exitCode", 0).put("accepted", true).put("verified", false)
private object UiLimits {
    val nodes = AccessibilityContract.integerRanges.getValue("nodeId").last.toInt()
    const val depth = 24
    const val label = 160
    const val captureApi = 34
    const val waitMs = 3000L
    val minWaitMs = AccessibilityContract.integerRanges.getValue("timeoutMs").first.toInt()
    const val leasePollMs = 200L
    const val eventPollMs = 50L
    const val minSwipeHeight = 40
    const val swipeFraction = 4
    const val tapMs = 60L
    const val swipeMs = 350L
    const val thumbnail = 640.0
    const val jpegQuality = 65
    const val jpegBytes = 98304
}
private val sensitive = Regex(
    "password|passcode|verification code|credit card|otp|pin code|密码|验证码|银行卡", RegexOption.IGNORE_CASE
)

private class UiTree(private val app: String) {
    val nodes = mutableListOf<Node>()
    val rows = JSONArray()
    val restricted = mutableSetOf<Int>()
    var hasSensitive = false
        private set
    private var count = 0
    private val reviewContext = StringBuilder()
    fun eligible(approval: UiTaskApproval, op: String, index: Int): Boolean {
        val target = rows.optJSONObject(index) ?: return false
        val label = target.optString("label")
        val node = nodes[index]
        val ordinary = when {
            op == "click" && node.isEditable && searchField.matches(label.trim()) -> "setText"
            else -> op
        }
        return !target.optBoolean("labelTruncated") && approval.eligible(ordinary, label, reviewContext.toString())
    }
    private val searchField = Regex("搜索框|请输入搜索内容|请输入关键词|搜索关键词|Search field|Search box", RegexOption.IGNORE_CASE)
    fun fingerprint(operation: String): String {
        val result = JSONArray(rows.toString())
        if (AccessibilitySnapshotPolicy.ignoresScreenBounds(operation)) for (n in 0 until result.length()) {
            result.getJSONObject(n).remove("bounds")
        }
        if (AccessibilitySnapshotPolicy.ignoresInputFocus(operation)) for (n in 0 until result.length()) {
            val row = result.getJSONObject(n)
            row.remove("focused")
            val actions = row.getJSONArray("actions")
            row.put("actions", JSONArray().apply {
                for (i in 0 until actions.length()) {
                    val action = actions.getJSONObject(i)
                    if (AccessibilitySnapshotPolicy.retainsAction(operation, action.getInt("id"))) put(action)
                }
            })
        }
        return result.toString()
    }
    fun visit(node: Node, depth: Int = 0, parent: Int = 0): Boolean {
        require(++count <= UiLimits.nodes && depth <= UiLimits.depth && node.packageName?.toString() == app)
        val label = if (node.isEditable) node.hintText else node.text ?: node.contentDescription
        val text = label?.toString().orEmpty()
        if (privateNode(node, text)) {
            hasSensitive = true
            nodes.add(node)
            restricted.add(nodes.lastIndex)
            rows.put(JSONObject().put("id", nodes.size).put("parentId", parent).put("redacted", true)
                .put("label", "").put("enabled", false).put("actions", JSONArray()))
            return false
        }
        if (node.isVisibleToUser) {
            reviewContext.append(text).append(' ').append(node.contentDescription).append(' ')
                .append(node.hintText).append(' ').append(node.viewIdResourceName).append('\n')
        }
        var ancestor = parent
        var ownIndex = -1
        if (visible(node, text)) {
            nodes.add(node)
            ancestor = nodes.size
            ownIndex = nodes.lastIndex
            rows.put(row(node, text, ancestor, parent))
        }
        var safe = true
        for (i in 0 until node.childCount) {
            if (!visit(requireNotNull(node.getChild(i)), depth + 1, ancestor)) safe = false
        }
        if (!safe && ownIndex >= 0) {
            restricted.add(ownIndex)
            rows.getJSONObject(ownIndex).put("actions", JSONArray()).put("restricted", true)
        }
        return safe
    }
    private fun privateNode(node: Node, text: String): Boolean {
        val platformSensitive = Build.VERSION.SDK_INT >= UiLimits.captureApi && node.isAccessibilityDataSensitive
        val label = "$text ${node.contentDescription} ${node.hintText} ${node.viewIdResourceName}"
        val privateLabel = sensitive.containsMatchIn(label)
        return node.isPassword || platformSensitive || privateLabel
    }
    private fun visible(node: Node, text: String): Boolean {
        val interactive = node.isClickable || node.isEditable || node.isScrollable || node.isLongClickable
        return node.isVisibleToUser && (text.isNotBlank() || interactive || node.actionList.isNotEmpty())
    }
    private fun row(node: Node, text: String, id: Int, parent: Int): JSONObject {
        val rect = Rect().also { node.getBoundsInScreen(it) }
        return JSONObject().put("id", id).put("parentId", parent).put("label", text.take(UiLimits.label))
                .put("labelTruncated", text.length > UiLimits.label).put("selected", node.isSelected)
                .put("checked", if (node.isCheckable) node.isChecked else null)
                .put("role", node.className?.toString()).put("viewId", node.viewIdResourceName)
                .put("bounds", rect.flattenToString()).put("enabled", node.isEnabled)
                .put("clickable", node.isClickable).put("editable", node.isEditable)
                .put("scrollable", node.isScrollable).put("longClickable", node.isLongClickable)
                .put("focused", node.isFocused).put("accessibilityFocused", node.isAccessibilityFocused)
                .put("selectionStart", node.textSelectionStart).put("selectionEnd", node.textSelectionEnd)
                .put("movementGranularities", node.movementGranularities)
                .put("actions", JSONArray().apply { node.actionList.forEach {
                    put(JSONObject().put("id", it.id).put("label", it.label?.toString()?.take(UiLimits.label)))
                } })
    }
}

private fun AccessibilityService.targetPackage(request: JSONObject): String? = when {
    request.has("packageName") -> request.getString("packageName")
    request.has("windowId") -> windows.singleOrNull { it.id == request.getInt("windowId") }
        ?.root?.packageName?.toString()
    else -> rootInActiveWindow?.packageName?.toString()
}

internal class UiInteraction(private val service: AccessibilityService) {
    private val handler = Handler(Looper.getMainLooper())
    private val manager by lazy { service.getSystemService(WindowManager::class.java) }
    private val approval = UiTaskApproval()
    private val events = AccessibilityEvents()
    private val controls = AccessibilityControls(service)
    private var version = 0L
    private data class Snapshot(val version: Long, val window: Int, val tree: UiTree)
    private var page: AccessibilityPage<Snapshot>? = null
    private var cancel: (() -> Unit)? = null
    private var wake: Runnable? = null
    fun changed() {
        version++
        if (page?.content != null) page = page?.copy(content = null)
        wake?.run()
    }
    fun event(app: String, window: Int, type: Int, time: Long) {
        events.add(app, window, type, time)
        if (AccessibilityEventPolicy.invalidatesSnapshot(type)) changed()
    }
    fun reset() {
        approval.select("")
        events.clear()
        page = null
        cancel?.invoke()
        changed()
    }
    private fun read(app: String, window: Int? = null): Snapshot {
        val root = requireNotNull(if (window == null) service.rootInActiveWindow
            else service.windows.singleOrNull { it.id == window }?.root)
        require(root.refresh())
        val tree = UiTree(app)
        tree.visit(root)
        return Snapshot(version, root.windowId, tree)
    }
    fun run(
        scopes: Map<String, AccessibilityScope>, request: JSONObject,
        valid: () -> Boolean, finish: (JSONObject) -> Unit
    ) {
        if (cancel != null) return finish(uiError("UI_BUSY"))
        val op = request.getString("operation")
        fun denied() = finish(uiError("UI_CAPABILITY_DENIED")
            .put("requiredCategory", AccessibilityContract.categories.getValue(op)))
        try {
            approval.select(request.getString("taskScope"))
            if (op == "capabilities") {
                if (scopes.values.any { it.allows(op) }) finish(controls.capabilities(scopes)) else denied()
                return
            }
            val app = service.targetPackage(request)
            val scope = scopes[app]
            when {
                app == null -> finish(uiError("UI_UNAVAILABLE_OR_RESTRICTED"))
                scope == null -> finish(uiError("UI_ACCESS_DENIED"))
                !scope.allows(op) -> denied()
                request.has("expectedPackageName") && request.getString("expectedPackageName") != app ->
                    finish(uiError("UI_APP_NOT_FOREGROUND"))
                else -> Request(app, request, valid, finish).run()
            }
        } catch (_: Exception) { finish(uiError("UI_UNAVAILABLE_OR_RESTRICTED")) }
    }
    private inner class Request(
        val app: String, val request: JSONObject, val valid: () -> Boolean, val finish: (JSONObject) -> Unit
    ) {
        val op = request.getString("operation")
        fun run() {
            if (!valid()) return finish(uiError("UI_ACCESS_DENIED"))
            val unavailable = controls.unavailable(op)
            when {
                unavailable != null -> finish(unavailable)
                op == "launchApp" -> WindowWait(this).launchApp()
                op == "events" -> waitEvents()
                op == "windows" -> windows()
                op == "snapshot" -> snapshot()
                op == "wait" -> WindowWait(this).waitForChange(boundPage()?.version)
                else -> action()
            }
        }
        private fun windows() {
                val rows = JSONArray()
                for (w in service.windows) {
                    if (w.root?.packageName?.toString() != app) continue
                    rows.put(JSONObject().put("windowId", w.id).put("active", w.isActive)
                        .put("focused", w.isFocused).put("type", w.type).put("displayId", w.displayId)
                        .put("bounds", Rect().also { w.getBoundsInScreen(it) }.flattenToString()))
                }
                require(valid())
                finish(success().put("windows", rows))
        }
        private fun snapshot() {
            page = null
            val snap = read(app, if (request.has("windowId")) request.getInt("windowId") else null)
            require(valid())
            val id = UUID.randomUUID().toString()
            page = AccessibilityPage(id, app, request.getString("taskScope"), snap.version, snap)
            finish(success().put("snapshotId", id).put("windowId", snap.window)
                .put("packageName", app).put("nodes", snap.tree.rows))
        }
        private fun boundPage() = page?.takeIf {
            it.matches(request.getString("snapshotId"), app, request.getString("taskScope"))
        }
        private fun action() {
            val old = boundPage()?.content
            if (old == null || old.version != version)
                return finish(uiError("UI_SNAPSHOT_STALE").put("stage", "lookup"))
            if (AccessibilityControlPolicy.isQuery(op, request.keys().asSequence().toSet())) {
                finish(controls.run(op, request))
            } else {
                page = null
                val global = op in setOf("home", "back", "globalAction", "magnification", "softKeyboard", "gesture")
                val capture = op == "screenshot"
                val index = if (global || capture) -1 else request.getInt("nodeId") - 1
                if (index in old.tree.restricted) finish(uiError("UI_NODE_RESTRICTED")) else review(old, index)
            }
        }
        private fun review(old: Snapshot, index: Int) {
            val capture = op == "screenshot"
            val label = when {
                capture -> "窗口截图将发送给模型并可能保存在聊天中 / Image may be sent to AI and stored in chat"
                index < 0 -> ""
                else -> old.tree.rows.getJSONObject(index).toString()
            }
            val preview = read(app, old.window)
            if (preview.window != old.window ||
                preview.tree.rows.toString() != old.tree.rows.toString() || !valid())
                return finish(uiError("UI_SNAPSHOT_STALE").put("stage", "preview"))
            val reusable = index >= 0 && preview.tree.eligible(approval, op, index)
            val arguments = JSONObject(request.toString()).apply {
                listOf("id", "session", "target", "expiresAt", "taskScope").forEach { remove(it) }
            }
            Consent(this, reusable, "$app · $op\n$label\n$arguments") {
                confirmed(old, index, reusable)
            }.show()
        }
        private fun confirmed(old: Snapshot, index: Int, reusable: Boolean): JSONObject? {
            val fresh = read(app, old.window)
            val same = old.version == fresh.version && old.window == fresh.window
            val eligible = !reusable || fresh.tree.eligible(approval, op, index)
            val unchanged = old.tree.fingerprint(op) == fresh.tree.fingerprint(op) && same
            return if (!unchanged || !eligible || !valid())
                uiError("UI_SNAPSHOT_STALE").put("stage", "confirmation")
                    .put("sameVersion", old.version == fresh.version).put("sameWindow", old.window == fresh.window)
                    .put("changedFields", JSONArray(
                        AccessibilitySnapshotDifference.fields(old.tree.rows, fresh.tree.rows)))
            else execute(fresh, index)
        }
        private fun execute(fresh: Snapshot, index: Int): JSONObject? {
            return when (op) {
                "screenshot", "tap", "swipe", "gesture" -> { visual(fresh, index); null }
                "home", "back", "globalAction", "magnification", "softKeyboard" -> controls.run(op, request)
                else -> AccessibilityActions.perform(fresh.tree.nodes[index], op, request)
            }
        }
        private fun visual(fresh: Snapshot, index: Int) {
                    require(!fresh.tree.hasSensitive)
                    if (op == "screenshot") {
                        require(fresh.tree.nodes.none { it.isEditable })
                        if (Build.VERSION.SDK_INT >= UiLimits.captureApi)
                            captureWindow(fresh.window, fresh.version, valid, finish)
                    } else if (op == "gesture") {
                        val window = service.windows.single { it.id == fresh.window && it.isActive && it.isFocused }
                        require(window.displayId == Display.DEFAULT_DISPLAY)
                        val bounds = Rect().also { window.getBoundsInScreen(it) }
                        val region = android.graphics.Region().also { window.getRegionInScreen(it) }
                        val gesture = AccessibilityGesture.build(request.getJSONArray("strokes"), bounds, region)
                        dispatchGesture(gesture, valid, finish)
                    } else {
                        val node = fresh.tree.nodes[index]
                        require(node.isEnabled)
                        gestureInside(node, op, request.optString("direction"), valid, finish)
                    }
        }
        private fun waitEvents() {
            val cursor = if (request.has("cursor")) request.getLong("cursor") else null
            val filter = request.optJSONArray("eventTypes")
            val types = if (filter == null) emptySet() else (0 until filter.length()).map { filter.getInt(it) }.toSet()
            fun available(batch: JSONObject) = batch.getBoolean("lost") || batch.getJSONArray("events").length() > 0
            val initial = try { events.read(app, cursor, types) } catch (_: IllegalArgumentException) {
                return finish(uiError("UI_INVALID_PARAMETERS"))
            }
            if (available(initial)) return finish(initial)
            val from = initial.getLong("cursor")
            val timeout = request.optLong("timeoutMs", UiLimits.minWaitMs.toLong())
            val done = pending(valid, finish, timeout) { events.read(app, from, types) }
            fun poll() {
                if (!valid()) return cancel?.invoke() ?: Unit
                val batch = events.read(app, from, types)
                if (available(batch)) done(batch) else handler.postDelayed(::poll, UiLimits.eventPollMs)
            }
            if (timeout > UiLimits.eventPollMs) handler.postDelayed(::poll, UiLimits.eventPollMs)
        }
    }

    private inner class WindowWait(private val call: Request) {
        fun launchApp() {
            val app = call.app
            fun foreground() = service.rootInActiveWindow?.packageName?.toString() == app
            fun verified() = success().put("verified", true).put("packageName", app)
            page = null
            val dispatch = dispatchLaunch(foreground(), call.valid) { service.resolveLauncher(app) }
            when (dispatch) {
                LaunchDispatch.DENIED -> call.finish(uiError("UI_ACCESS_DENIED"))
                LaunchDispatch.UNAVAILABLE -> call.finish(uiError("UI_APP_NOT_LAUNCHABLE"))
                LaunchDispatch.ACTIVE -> call.finish(verified())
                LaunchDispatch.STARTED -> {
                    val timeout = call.request.optLong("timeoutMs", AccessibilityContract.launchTimeoutMs.toLong())
                    awaitChange(timeout, ::foreground) { active ->
                        if (active) verified() else uiError("UI_APP_NOT_FOREGROUND")
                            .put("accepted", true).put("verified", false).put("packageName", app)
                    }
                }
            }
        }
        fun waitForChange(baseline: Long?) {
            if (baseline == null) return call.finish(uiError("UI_SNAPSHOT_STALE"))
            val timeout = call.request.optLong("timeoutMs", UiLimits.waitMs)
            awaitChange(timeout, { version != baseline }) { changed ->
                if (changed) page = null
                success().put("changed", changed)
            }
        }
        private fun awaitChange(timeout: Long, ready: () -> Boolean, result: (Boolean) -> JSONObject) {
            fun outcome(expired: Boolean): JSONObject? {
                if (!call.valid()) return uiError("UI_RESULT_UNKNOWN")
                val matched = try { ready() } catch (_: RuntimeException) { null }
                return when {
                    matched == null -> uiError("UI_RESULT_UNKNOWN")
                    matched || expired -> result(matched)
                    else -> null
                }
            }
            outcome(false)?.let { return call.finish(it) }
            val done = pending(call.valid, call.finish, timeout) { checkNotNull(outcome(true)) }
            wake = Runnable { outcome(false)?.let(done) }
            monitorLease(call.valid)
        }
    }

    private fun monitorLease(valid: () -> Boolean) {
        fun checkLease() {
            if (!valid()) cancel?.invoke() else handler.postDelayed(::checkLease, UiLimits.leasePollMs)
        }
        handler.postDelayed(::checkLease, UiLimits.leasePollMs)
    }

    private fun pending(
        valid: () -> Boolean, finish: (JSONObject) -> Unit, timeout: Long = UiLimits.waitMs,
        onTimeout: () -> JSONObject = { uiError("UI_RESULT_UNKNOWN") }
    ): (JSONObject) -> Unit {
        var open = true
        val done: (JSONObject) -> Unit = { result ->
            if (open) {
                open = false
                wake = null
                cancel = null
                handler.removeCallbacksAndMessages(null)
                finish(if (valid()) result else uiError("UI_RESULT_UNKNOWN"))
            }
        }
        cancel = { done(uiError("UI_RESULT_UNKNOWN")) }
        handler.postDelayed({ done(onTimeout()) }, timeout)
        return done
    }

    private fun gestureInside(
        node: Node, op: String, direction: String, valid: () -> Boolean, finish: (JSONObject) -> Unit
    ) {
        val bounds = Rect().also { node.getBoundsInScreen(it) }
        val window = service.windows.single { it.id == node.windowId && it.isActive && it.isFocused }
        require(window.displayId == Display.DEFAULT_DISPLAY && !bounds.isEmpty)
        val region = android.graphics.Region().also { window.getRegionInScreen(it) }
        val x = bounds.centerX()
        val y = bounds.centerY()
        val delta = if (op == "tap") 0 else {
            require(direction in listOf("forward", "backward") && bounds.height() >= UiLimits.minSwipeHeight)
            bounds.height() / UiLimits.swipeFraction * (if (direction == "forward") 1 else -1)
        }
        val area = android.graphics.Region(x, y - kotlin.math.abs(delta), x + 1, y + kotlin.math.abs(delta) + 1)
        require(!area.op(region, android.graphics.Region.Op.DIFFERENCE))
        val path = Path().apply {
            moveTo(x.toFloat(), (y + delta).toFloat())
            if (delta != 0) lineTo(x.toFloat(), (y - delta).toFloat())
        }
        val spec = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0,
            if (delta == 0) UiLimits.tapMs else UiLimits.swipeMs)).build()
        dispatchGesture(spec, valid, finish)
    }

    private fun dispatchGesture(spec: GestureDescription, valid: () -> Boolean, finish: (JSONObject) -> Unit) {
        require(valid())
        val duration = (0 until spec.strokeCount).maxOf { spec.getStroke(it).startTime + spec.getStroke(it).duration }
        val done = pending(valid, finish, duration + UiLimits.waitMs)
        try {
            if (!service.dispatchGesture(spec, object : AccessibilityService.GestureResultCallback() {
                override fun onCompleted(g: GestureDescription) = done(success())
                override fun onCancelled(g: GestureDescription) = done(uiError("UI_RESULT_UNKNOWN"))
            }, handler)) done(uiError("UI_ACTION_FAILED"))
        } catch (_: Exception) { done(uiError("UI_RESULT_UNKNOWN")) }
    }

    @android.annotation.TargetApi(UiLimits.captureApi)
    private fun captureWindow(window: Int, baseline: Long, valid: () -> Boolean, finish: (JSONObject) -> Unit) {
        val done = pending(valid, finish)
        try {
            service.takeScreenshotOfWindow(window, service.mainExecutor,
                object : AccessibilityService.TakeScreenshotCallback {
                override fun onFailure(errorCode: Int) = done(uiError("UI_CAPTURE_DENIED"))
                override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
                    try {
                        result.hardwareBuffer.use { buffer ->
                            require(valid() && version == baseline &&
                                service.rootInActiveWindow?.windowId == window)
                            val image = requireNotNull(Bitmap.wrapHardwareBuffer(buffer, result.colorSpace))
                            val scale = minOf(1.0, UiLimits.thumbnail / maxOf(image.width, image.height))
                            val thumb = Bitmap.createScaledBitmap(image,
                                (image.width * scale).toInt(), (image.height * scale).toInt(), true)
                            val bytes = ByteArrayOutputStream()
                            try {
                                require(thumb.compress(Bitmap.CompressFormat.JPEG, UiLimits.jpegQuality, bytes) &&
                                    bytes.size() <= UiLimits.jpegBytes)
                            }
                            finally { thumb.recycle(); if (thumb !== image) image.recycle() }
                            done(success().put("jpegBase64",
                                Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)))
                        }
                    } catch (_: Exception) { done(uiError("UI_CAPTURE_DENIED")) }
                }
            })
        } catch (_: Exception) { done(uiError("UI_CAPTURE_DENIED")) }
    }

    private inner class Consent(
        val call: Request, val reusable: Boolean, val message: String, val execute: () -> JSONObject?
    ) {
        private lateinit var view: android.view.View
        private var awaiting = true
        private fun answer(yes: Boolean, remember: Boolean = false, cancelled: Boolean = false) {
            if (!awaiting) return
            awaiting = false
            cancel = null
            handler.removeCallbacksAndMessages(null)
            val removed = runCatching { manager.removeViewImmediate(view) }.isSuccess
            val outcome = outcome(yes, cancelled, removed)
            val accepted = outcome?.optInt("exitCode", 1) == 0 && call.valid()
            if (remember && accepted) approval.approve(call.app, SystemClock.elapsedRealtime())
            if (!yes) approval.select("")
            outcome?.let(call.finish)
        }
        private fun outcome(yes: Boolean, cancelled: Boolean, removed: Boolean): JSONObject? = when {
            cancelled || !call.valid() -> uiError("UI_CANCELLED")
            !removed -> uiError("UI_OVERLAY_FAILED")
            !yes -> uiError("UI_DENIED")
            else -> try { execute() } catch (_: Exception) { uiError("UI_RESULT_UNKNOWN") }
        }
        fun show() {
            val covered = reusable && approval.covers(call.app, SystemClock.elapsedRealtime())
            if (covered && call.valid()) execute()?.let(call.finish) else render()
        }
        private fun render() {
            view = ApprovalPanel(service).create(message, reusable) { allow, remember -> answer(allow, remember) }
            manager.addView(view, WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SECURE,
                android.graphics.PixelFormat.TRANSLUCENT))
            cancel = { answer(false, cancelled = true) }
            if (call.valid()) monitorLease(call.valid) else cancel?.invoke()
        }
    }
}
