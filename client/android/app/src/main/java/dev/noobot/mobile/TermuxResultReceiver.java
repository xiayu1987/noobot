/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import org.json.JSONObject;

public final class TermuxResultReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("executionId");
        if (id == null || !id.matches("[a-f0-9-]{36}")) return;
        try {
            Bundle result = intent.getBundleExtra("result");
            JSONObject value = new JSONObject();
            if (result == null) value.put("error", "Termux result bundle missing");
            else for (String key : result.keySet()) value.put(key, JSONObject.wrap(result.get(key)));
            ExecutionBridge.complete(ExecutionBridge.root(context), id, value);
        } catch (Exception failure) {
            android.util.Log.e("NoobotExecution", "result delivery failure", failure);
        }
    }
}
