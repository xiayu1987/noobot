/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ExecutionBridge {
    public static final String PERMISSION = "com.termux.permission.RUN_COMMAND";
    private static boolean started;

    static File root(Context context) {
        return new File(context.getFilesDir(), "execution-bridge");
    }

    static void write(File file, JSONObject value) throws Exception {
        File temporary = new File(file.getParentFile(), file.getName() + ".tmp");
        Files.write(temporary.toPath(), value.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE);
    }

    static void writeState(File directory, String id, String state, String detail) throws Exception {
        JSONObject value = new JSONObject().put("id", id).put("state", state)
                .put("updatedAt", System.currentTimeMillis());
        if (detail != null) value.put("detail", detail);
        write(new File(directory, id + ".state.json"), value);
    }

    private static JSONObject read(File file) throws Exception {
        return new JSONObject(new String(Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8));
    }

    private static boolean hasError(JSONObject result, String key) throws org.json.JSONException {
        return !result.isNull(key) && !"".equals(result.get(key));
    }

    private static void finish(File directory, String id, JSONObject result) throws Exception {
        boolean failed = hasError(result, "error") || hasError(result, "errmsg")
                || !Integer.valueOf(0).equals(result.opt("exitCode"));
        writeState(directory, id, failed ? "failed" : "completed", null);
    }

    static synchronized void complete(File directory, String id, JSONObject result) throws Exception {
        write(new File(directory, id + ".result.json"), result);
        finish(directory, id, result);
    }

    private static synchronized void recover(File directory, File state) throws Exception {
        JSONObject value = read(state);
        if (!"running".equals(value.getString("state"))) return;
        String id = value.getString("id");
        if (!state.getName().equals(id + ".state.json")) throw new IllegalArgumentException("state id mismatch");
        File result = new File(directory, id + ".result.json");
        if (result.isFile()) finish(directory, id, read(result));
        else writeState(directory, id, "unknown", "app_process_restarted");
    }

    private static void markOrphanedExecutions(File directory) {
        File[] states = directory.listFiles((parent, name) -> name.endsWith(".state.json"));
        if (states == null) return;
        for (File state : states) {
            try {
                recover(directory, state);
            } catch (Exception failure) {
                android.util.Log.e("NoobotExecution", "cannot recover execution state", failure);
            }
        }
    }

    private static final String REQUEST = ".request.json";

    private static void consume(Context context, File directory, File request, boolean installed) throws Exception {
        String name = request.getName();
        String id = name.substring(0, name.length() - REQUEST.length());
        if (!id.matches("[a-f0-9-]{36}")) {
            Files.move(request.toPath(), new File(directory, name + ".invalid").toPath(), StandardCopyOption.REPLACE_EXISTING);
            throw new IllegalArgumentException("invalid execution filename");
        }
        if (new File(directory, id + ".state.json").isFile() || new File(directory, id + ".result.json").isFile()) {
            Files.deleteIfExists(request.toPath());
            return;
        }
        JSONObject value;
        String executable;
        String[] args;
        try {
            value = read(request);
            if (!id.equals(value.getString("id"))) throw new IllegalArgumentException("request id mismatch");
            Object target = value.get("target");
            if ("accessibility".equals(target)) {
                writeState(directory, id, "running", "ui_request");
                Files.delete(request.toPath());
                NoobotAccessibilityService.request(directory, id, value);
                return;
            }
            if ("adb".equals(target)) {
                writeState(directory, id, "running", "adb_confirmation");
                Files.delete(request.toPath());
                AdbSession.request(context, id, value);
                return;
            }
            if (!"termux".equals(target)) throw new IllegalArgumentException("invalid execution target");
            executable = value.getString("executable");
            JSONArray arguments = value.getJSONArray("arguments");
            args = new String[arguments.length()];
            for (int index = 0; index < args.length; index++) args[index] = arguments.getString(index);
            if (!(value.get("expiresAt") instanceof Long)) throw new IllegalArgumentException("invalid request expiry");
        } catch (org.json.JSONException | IllegalArgumentException invalid) {
            complete(directory, id, new JSONObject().put("error", invalid.toString()));
            Files.deleteIfExists(request.toPath());
            return;
        }
        writeState(directory, id, "running", null);
        Files.delete(request.toPath());
        synchronized (ExecutionBridge.class) {
            try {
                if (!installed || ExecutionSelection.current(context) != ExecutionSelection.TERMUX
                        || context.checkSelfPermission(PERMISSION) != PackageManager.PERMISSION_GRANTED)
                    throw new SecurityException("Termux is unavailable or not authorized");
                if (value.getLong("expiresAt") <= System.currentTimeMillis())
                    throw new IllegalArgumentException("Termux request expired");
                launchTermux(context, id, executable, args);
            } catch (RuntimeException failure) {
                complete(directory, id, new JSONObject().put("error", failure.toString()));
                return;
            }
            writeState(directory, id, "running", "termux_service_started");
        }
    }

    static synchronized void start(Context source, Thread runtime, java.util.function.Consumer<Throwable> startupError) {
        if (started) return;
        started = true;
        Context context = source.getApplicationContext();
        new Thread(() -> {
            File directory = root(context);
            directory.mkdirs();
            markOrphanedExecutions(directory);
            boolean published = false;
            while (!Thread.currentThread().isInterrupted()) {
                try {
                    boolean installed;
                    try {
                        context.getPackageManager().getPackageInfo("com.termux", 0);
                        installed = true;
                    } catch (PackageManager.NameNotFoundException missing) {
                        installed = false;
                    }
                    ExecutionSelection provider = ExecutionSelection.current(context);
                    String adbSession = AdbSession.connectedSession();
                    String uiSession = NoobotAccessibilityService.session();
                    write(new File(directory, "status.json"), new JSONObject()
                            .put("accessibilitySession", uiSession)
                            .put("accessibilityReady", !uiSession.isEmpty())
                            .put("adbReady", !adbSession.isEmpty())
                            .put("adbSession", adbSession)
                            .put("installed", installed)
                            .put("provider", provider.id)
                            .put("ubuntuReady", provider == ExecutionSelection.UBUNTU && Ubuntu.ready(context))
                            .put("authorized", context.checkSelfPermission(PERMISSION)
                                    == PackageManager.PERMISSION_GRANTED)
                            .put("updatedAt", System.currentTimeMillis()));
                    if (!published) {
                        runtime.start();
                        published = true;
                    }
                    File[] requests = directory.listFiles((parent, name) -> name.endsWith(REQUEST));
                    if (requests == null) throw new java.io.IOException("Cannot read execution queue");
                    for (File request : requests) {
                        try {
                            consume(context, directory, request, installed);
                        } catch (Exception failure) {
                            android.util.Log.e("NoobotExecution", "cannot consume " + request.getName(), failure);
                        }
                    }
                    Thread.sleep(250);
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                } catch (Exception failure) {
                    android.util.Log.e("NoobotExecution", "bridge failure", failure);
                    if (!published) {
                        startupError.accept(failure);
                        return;
                    }
                    try { Thread.sleep(1000); }
                    catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
                }
            }
        }, "execution-bridge").start();
    }

    static PendingIntent launchTermux(Context context, String id, String executable, String[] args) {
        try {
            ApplicationInfo app = context.getPackageManager().getApplicationInfo("com.termux", 0);
            if ((app.flags & ApplicationInfo.FLAG_STOPPED) != 0)
                throw new IllegalStateException("Termux 处于停止状态，请先打开 Termux，再返回 Noobot 重试。");
        } catch (PackageManager.NameNotFoundException missing) {
            throw new IllegalStateException("未找到 Termux，请检查安装状态。", missing);
        }
        Intent callback = new Intent(context, TermuxResultReceiver.class)
                .setAction("dev.noobot.mobile.EXECUTION_RESULT." + id).putExtra("executionId", id);
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, callback,
                PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_MUTABLE);
        Intent command = new Intent("com.termux.RUN_COMMAND")
                .setClassName("com.termux", "com.termux.app.RunCommandService")
                .putExtra("com.termux.RUN_COMMAND_PATH", executable)
                .putExtra("com.termux.RUN_COMMAND_ARGUMENTS", args)
                .putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
                .putExtra("com.termux.RUN_COMMAND_PENDING_INTENT", pending);
        try {
            if (context.startForegroundService(command) == null)
                throw new IllegalStateException("无法启动 Termux 服务，请打开 Termux 后重试。如仍失败，请检查系统关联启动设置。");
            return pending;
        } catch (RuntimeException e) {
            pending.cancel();
            throw e;
        }
    }
}
