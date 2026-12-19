/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.MediaStore.Downloads;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.IOException;
import java.io.OutputStream;
import org.json.JSONObject;

final class DownloadChannel extends WebMessagePort.WebMessageCallback {
    private final Context context;
    private final ContentResolver resolver;
    private final WebMessagePort channel;
    private final HandlerThread worker = new HandlerThread("download-writer");
    private final Handler io;
    private final Handler ui = new Handler(android.os.Looper.getMainLooper());
    private boolean closed;
    private Uri pending;
    private OutputStream output;
    private String name;
    private long remaining;
    private final Runnable expire = this::discard;

    DownloadChannel(WebView web, String base) {
        context = web.getContext().getApplicationContext();
        resolver = context.getContentResolver();
        worker.start();
        io = new Handler(worker.getLooper());
        WebMessagePort[] ports = web.createWebMessageChannel();
        channel = ports[0];
        channel.setWebMessageCallback(this, io);
        web.postWebMessage(new WebMessage("noobot.download", new WebMessagePort[]{ports[1]}), Uri.parse(base));
    }

    @Override public void onMessage(WebMessagePort port, WebMessage message) {
        io.removeCallbacks(expire);
        long sequence = 0;
        try {
            String frame = message.getData();
            int separator = frame.indexOf(':');
            if (separator <= 0) throw new IOException("Missing frame sequence");
            sequence = Long.parseLong(frame.substring(0, separator));
            if (sequence <= 0) throw new IOException("Invalid frame sequence");
            String data = frame.substring(separator + 1);
            if (data.startsWith("{")) {
                discard();
                JSONObject header = new JSONObject(data);
                name = header.getString("name").replaceAll("[\\p{Cntrl}/\\\\]", "_");
                remaining = header.getLong("size");
                if (remaining < 0 || name.isBlank()) throw new IOException("Invalid download");
                ContentValues values = new ContentValues();
                values.put(Downloads.DISPLAY_NAME, name);
                String type = header.getString("type").split(";", 2)[0];
                values.put(Downloads.MIME_TYPE, type.isEmpty() ? "application/octet-stream" : type);
                values.put(Downloads.IS_PENDING, 1);
                pending = resolver.insert(Downloads.EXTERNAL_CONTENT_URI, values);
                if (pending == null) throw new IOException("Cannot create download");
                output = resolver.openOutputStream(pending);
                if (output == null) throw new IOException("Cannot open download");
            } else {
                byte[] bytes = Base64.decode(data, Base64.NO_WRAP);
                if (output == null || bytes.length == 0 || bytes.length > remaining) throw new IOException("Invalid chunk");
                output.write(bytes);
                remaining -= bytes.length;
            }
            String notice = null;
            if (remaining == 0) {
                output.close();
                output = null;
                ContentValues values = new ContentValues();
                values.put(Downloads.IS_PENDING, 0);
                if (resolver.update(pending, values, null, null) != 1) throw new IOException("Cannot publish download");
                pending = null;
                notice = context.getString(R.string.download_saved, name);
            } else io.postDelayed(expire, 30000);
            reply(sequence + ":ok", notice);
        } catch (Exception failure) {
            android.util.Log.w("NoobotDownload", "Download frame failed", failure);
            discard();
            reply(sequence + ":error", context.getString(R.string.download_failed));
        }
    }

    private void reply(String result, String notice) {
        ui.post(() -> {
            if (closed) return;
            if (notice != null) Toast.makeText(context, notice, Toast.LENGTH_SHORT).show();
            channel.postMessage(new WebMessage(result));
        });
    }

    private void discard() {
        if (output != null) try { output.close(); }
        catch (IOException failure) { android.util.Log.w("NoobotDownload", "Cannot close download", failure); }
        output = null;
        if (pending != null) try { resolver.delete(pending, null, null); }
        catch (RuntimeException e) { android.util.Log.w("NoobotDownload", "Cannot remove pending download", e); }
        pending = null;
    }

    void close() {
        closed = true;
        channel.close();
        io.post(this::discard);
        worker.quitSafely();
    }
}
