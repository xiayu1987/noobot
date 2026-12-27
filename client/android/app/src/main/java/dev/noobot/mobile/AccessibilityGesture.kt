/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.graphics.Region
import org.json.JSONArray
import org.json.JSONObject

internal object AccessibilityGesture {
    fun accepts(value: Any): Boolean {
        val strokes = value as? JSONArray ?: return false
        return strokes.length() in 1..AccessibilityContract.strokes && (0 until strokes.length()).all { i ->
            val stroke = strokes.optJSONObject(i) ?: return@all false
            stroke.keys().asSequence().toSet() == setOf("startMs", "durationMs", "points") && stroke(stroke)
        }
    }

    private fun stroke(stroke: JSONObject): Boolean {
        val start = stroke.opt("startMs")
        val duration = stroke.opt("durationMs")
        val points = stroke.optJSONArray("points")
        val time = start is Int && duration is Int && start >= 0 &&
            duration in 1..AccessibilityContract.gestureMs &&
            start.toLong() + duration <= AccessibilityContract.gestureMs
        return time && points != null && points.length() in 1..AccessibilityContract.points &&
            (0 until points.length()).all { n -> point(points.optJSONObject(n)) }
    }

    private fun point(point: JSONObject?): Boolean = point != null &&
        point.keys().asSequence().toSet() == setOf("x", "y") && listOf("x", "y").all { axis ->
            UiRequest.number(point.get(axis))?.let { it in 0.0..1.0 } == true
        }

    fun build(strokes: JSONArray, bounds: Rect, region: Region): GestureDescription {
        require(accepts(strokes) && bounds.width() > 1 && bounds.height() > 1)
        val builder = GestureDescription.Builder()
        for (i in 0 until strokes.length()) {
            val stroke = strokes.getJSONObject(i)
            val points = stroke.getJSONArray("points")
            val path = Path()
            var previous: Pair<Float, Float>? = null
            for (n in 0 until points.length()) {
                val p: JSONObject = points.getJSONObject(n)
                val x = bounds.left + p.getDouble("x").toFloat() * (bounds.width() - 1)
                val y = bounds.top + p.getDouble("y").toFloat() * (bounds.height() - 1)
                val from = previous
                if (from == null) path.moveTo(x, y) else path.lineTo(x, y)
                val area = Region(kotlin.math.min(from?.first ?: x, x).toInt(),
                    kotlin.math.min(from?.second ?: y, y).toInt(),
                    kotlin.math.max(from?.first ?: x, x).toInt() + 1,
                    kotlin.math.max(from?.second ?: y, y).toInt() + 1)
                require(!area.op(region, Region.Op.DIFFERENCE))
                previous = x to y
            }
            builder.addStroke(GestureDescription.StrokeDescription(path,
                stroke.getLong("startMs"), stroke.getLong("durationMs")))
        }
        return builder.build()
    }
}
