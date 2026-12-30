/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

internal object UiRequest {
    private val snapshot = Regex(AccessibilityContract.snapshotPattern)
    private val transport = setOf("operation", "id", "session", "target", "expiresAt", "policyVersion")
    private val envelope = transport + setOf("riskLevel", "taskScope")
    private val scope = Regex(AccessibilityContract.taskScopePattern)
    private val packageName = Regex(AccessibilityContract.packageNamePattern)

    fun validPackageName(value: String) =
        value.length <= AccessibilityContract.packageNameLength && packageName.matches(value)

    fun validLease(op: String, expiresAt: Any?, now: Long): Boolean {
        if (expiresAt !is Long || expiresAt <= now) return false
        val limit = when (op) {
            AccessibilityContract.presentationOperation -> AccessibilityContract.userInteractionTimeoutMs
            in AccessibilityContract.required -> AccessibilityContract.accessibilityExecutionLeaseMs
            else -> return false
        }
        return expiresAt - now <= limit
    }

    fun accepts(op: String, fields: Map<String, Any>): Boolean {
        if (fields["operation"] != op || fields["policyVersion"] != AccessibilityContract.policyVersion) return false
        if (op == AccessibilityContract.presentationOperation) {
            val app = fields["app"] as? String ?: return false
            return fields.keys - transport == AccessibilityContract.presentationFields &&
                AccessibilityContract.presentationFields.all { (fields[it] as? String)?.isNotBlank() == true } &&
                (app == AccessibilityContract.foregroundTarget || validPackageName(app))
        }
        val required = AccessibilityContract.required[op] ?: return false
        val args = fields.keys - envelope
        val optional = AccessibilityContract.optional.getValue(op)
        val shape = args.containsAll(required) && (args - required - optional).isEmpty()
        return validEnvelope(fields) && shape && args.all { field(it, fields.getValue(it)) } &&
            relationships(op, fields, args)
    }

    private fun validEnvelope(fields: Map<String, Any>): Boolean =
        (fields["riskLevel"] as? String) in AccessibilityContract.riskLevels &&
            (fields["taskScope"] as? String)?.let(scope::matches) == true

    private fun relationships(op: String, fields: Map<String, Any>, args: Set<String>): Boolean {
        val selection = op != "selectText" || (fields["selectionStart"] as Int) <= (fields["selectionEnd"] as Int)
        val centers = ("centerX" in args) == ("centerY" in args)
        val reset = fields["reset"] != true || (args - setOf("snapshotId", "reset")).isEmpty()
        return selection && centers && reset
    }

    private fun field(key: String, value: Any): Boolean = if (key in AccessibilityContract.integerRanges)
        (value is Int || key in AccessibilityContract.longFields && value is Long) &&
            (value as Number).toLong() in AccessibilityContract.integerRanges.getValue(key) else when (key) {
        "snapshotId" -> value is String && snapshot.matches(value)
        "packageName", "expectedPackageName" -> value is String && validPackageName(value)
        "direction" -> value in AccessibilityContract.directions
        "text" -> text(value)
        "strokes" -> AccessibilityGesture.accepts(value)
        "eventTypes" -> eventTypes(value)
        else -> auxiliary(key, value)
    }

    private fun auxiliary(key: String, value: Any): Boolean = if (key in AccessibilityContract.numberRanges)
        number(value)?.let { it in AccessibilityContract.numberRanges.getValue(key) } == true else when (key) {
        "granularity" -> value in AccessibilityContract.granularities
        "extendSelection" -> value is Boolean
        "reset" -> value == true
        "progress" -> number(value) != null
        else -> false
    }

    private fun text(value: Any) = value is String && value.length <= AccessibilityContract.textLength &&
        value.none { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }

    private fun eventTypes(value: Any) = value is org.json.JSONArray &&
        value.length() in 1..AccessibilityContract.eventTypes.size &&
        (0 until value.length()).all { value.get(it) is Int && value.getInt(it) in AccessibilityContract.eventTypes }

    internal fun number(value: Any): Double? = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }
}
