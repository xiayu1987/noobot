/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package org.noobot.uifixture;

import android.app.Instrumentation;
import android.app.UiAutomation;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.graphics.Rect;
import org.json.JSONArray;
import org.json.JSONObject;

public final class Observer extends Instrumentation {
    private boolean waitForIdle;
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        waitForIdle = "true".equals(args.getString("waitForIdle"));
        start();
    }
    private void visit(AccessibilityNodeInfo node, JSONArray rows, int depth) throws Exception {
        if (node == null || depth > 32 || rows.length() >= 1000) return;
        String app = String.valueOf(node.getPackageName());
        if (!app.equals("dev.noobot.mobile.uicheck") && !app.startsWith("org.noobot.uifixture.")) return;
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        rows.put(new JSONObject().put("text", String.valueOf(node.getText()))
            .put("hint", String.valueOf(node.getHintText())).put("role", String.valueOf(node.getClassName()))
            .put("app", app).put("bounds", bounds.flattenToString()));
        for (int i = 0; i < node.getChildCount(); i++) visit(node.getChild(i), rows, depth + 1);
    }
    @Override public void onStart() {
        Bundle report = new Bundle();
        try {
            UiAutomation ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            android.accessibilityservice.AccessibilityServiceInfo info = ui.getServiceInfo();
            info.flags |= android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
            ui.setServiceInfo(info);
            if (waitForIdle) ui.waitForIdle(1000, 10000);
            JSONArray rows = new JSONArray();
            for (android.view.accessibility.AccessibilityWindowInfo window : ui.getWindows()) visit(window.getRoot(), rows, 0);
            report.putString("rows", rows.toString());
            finish(-1, report);
        } catch (Exception failure) { report.putString("failure", failure.toString()); finish(1, report); }
    }
}
