/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package org.noobot.uifixture;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.*;
import org.json.JSONObject;
import java.nio.file.Files;

public final class Probe extends Activity {
    private int clicks;
    private int longs;
    private int customActions;
    private int progress;
    private String value = "";
    private void record() {
        try {
            JSONObject data = new JSONObject().put("clicks", clicks).put("longs", longs).put("value", value)
                .put("customActions", customActions).put("progress", progress);
            Files.write(getFilesDir().toPath().resolve("observed.json"), data.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (Exception failure) { throw new IllegalStateException(failure); }
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        String mode = getIntent().getStringExtra("mode");
        if ("secure".equals(mode)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if ("web".equals(mode)) {
            WebView web = new WebView(this);
            web.loadData("<html><body><h1>Fixture WebView</h1><button>Search</button><p>Static fixture content</p></body></html>", "text/html", "UTF-8");
            setContentView(web);
            return;
        }
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(40, 60, 40, 40);
        TextView result = new TextView(this);
        result.setText("Fixture ready");
        panel.addView(result);
        if ("input".equals(mode) || "sensitive".equals(mode)) {
            EditText edit = new EditText(this);
            edit.setSingleLine(true);
            edit.setHint("Search box");
            if ("sensitive".equals(mode)) edit.setInputType(129);
            edit.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
                @Override public void onTextChanged(CharSequence s, int start, int before, int count) { value = s.toString(); record(); }
                @Override public void afterTextChanged(Editable s) { }
            });
            panel.addView(edit);
        }
        Button search = new Button(this);
        search.setText("Search");
        search.setOnClickListener(v -> { clicks++; result.setText("Search result " + clicks); record(); });
        search.setOnLongClickListener(v -> { longs++; result.setText("Long result " + longs); record(); return true; });
        panel.addView(search);
        Button dialog = new Button(this);
        dialog.setText("Open window");
        dialog.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("Fixture dialog").setPositiveButton("Close", null).show());
        panel.addView(dialog);
        if ("advanced".equals(mode)) {
            SeekBar slider = new SeekBar(this);
            slider.setContentDescription("Fixture progress");
            slider.setMax(100);
            slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                @Override public void onProgressChanged(SeekBar bar, int next, boolean user) { progress = next; record(); }
                @Override public void onStartTrackingTouch(SeekBar bar) { }
                @Override public void onStopTrackingTouch(SeekBar bar) { }
            });
            panel.addView(slider);
            TextView custom = new TextView(this);
            custom.setText("Fixture custom action");
            custom.setAccessibilityDelegate(new android.view.View.AccessibilityDelegate() {
                @Override public void onInitializeAccessibilityNodeInfo(android.view.View view,
                        android.view.accessibility.AccessibilityNodeInfo info) {
                    super.onInitializeAccessibilityNodeInfo(view, info);
                    info.addAction(new android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction(
                        0x01010001, "Fixture increment"));
                }
                @Override public boolean performAccessibilityAction(android.view.View view, int action, Bundle args) {
                    if (action != 0x01010001) return super.performAccessibilityAction(view, action, args);
                    customActions++;
                    record();
                    return true;
                }
            });
            panel.addView(custom);
        }
        ScrollView scroll = new ScrollView(this);
        LinearLayout rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; i < 40; i++) {
            TextView row = new TextView(this);
            row.setText("Fixture row " + i);
            row.setTextSize(24);
            row.setPadding(8, 24, 8, 24);
            rows.addView(row);
        }
        scroll.addView(rows);
        panel.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(panel);
        record();
    }
}
