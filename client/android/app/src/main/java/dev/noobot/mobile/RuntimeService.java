/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.app.Service;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import java.io.File;

public final class RuntimeService extends Service {
    private static final String CHANNEL = "noobot_runtime";
    private static final String STOP = "dev.noobot.mobile.STOP_RUNTIME";
    static final String RETRY = "dev.noobot.mobile.RETRY_STARTUP";
    private android.os.Messenger observer;
    private String problem, progress;
    private String publishedPayload;
    private final android.os.Messenger connection = new android.os.Messenger(
            new Handler(Looper.getMainLooper(), request -> {
                observer = request.replyTo;
                notifyObserver();
                return true;
            }));
    private static boolean booted;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private final Runnable renewWakeLock = new Runnable() {
        @Override public void run() {
            wakeLock.acquire(10 * 60 * 1000L);
            handler.postDelayed(this, 5 * 60 * 1000L);
        }
    };

    private void notifyObserver() {
        if (observer == null) return;
        android.os.Message message = android.os.Message.obtain();
        message.getData().putString(STARTUP_PROBLEM, problem);
        message.getData().putString(BuildConfig.STARTUP_PROGRESS, progress);
        message.getData().putString(BuildConfig.STARTUP_READY, publishedPayload);
        try {
            observer.send(message);
        } catch (android.os.RemoteException disconnected) {
            observer = null;
            android.util.Log.w("NoobotLocal", "Startup observer disconnected", disconnected);
        }
    }

    static final String STARTUP_PROBLEM = "startupProblem";

    private void publishStartup(String frame) {
        handler.post(() -> {
            if (problem != null) return;
            publishedPayload = null;
            if (frame.startsWith(BuildConfig.STARTUP_PROGRESS)) {
                progress = frame.substring(BuildConfig.STARTUP_PROGRESS.length());
            } else if (BuildConfig.STARTUP_READY.equals(frame) || BuildConfig.STARTUP_SETUP.equals(frame)) {
                publishedPayload = frame;
            } else {
                problem = frame;
                releaseWakeLock();
            }
            notifyObserver();
        });
    }

    private void startupFailed(Throwable failure) {
        android.util.Log.e("NoobotLocal", "Runtime startup", failure);
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof android.system.ErrnoException error &&
                    error.errno == android.system.OsConstants.ENOSPC) {
                publishStartup(BuildConfig.STARTUP_STORAGE);
                return;
            }
        }
        publishStartup(BuildConfig.STARTUP_BACKEND);
    }

    private void launch(File directory, android.content.res.AssetManager assets) {
        try {
            Main.launch(directory, assets, this::publishStartup);
        } catch (Throwable failure) {
            startupFailed(failure);
        }
    }

    private void releaseWakeLock() {
        handler.removeCallbacks(renewWakeLock);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    @Override public void onCreate() {
        super.onCreate();
        Strings.onChanged = this::showNotification;
        showNotification();
        if (!booted) {
            try {
                java.nio.file.Files.deleteIfExists(getFilesDir().toPath().resolve("ready"));
            } catch (java.io.IOException error) {
                android.util.Log.e("NoobotLocal", "Cannot reset runtime state", error);
                booted = true;
                publishStartup(BuildConfig.STARTUP_BACKEND);
            }
        }
        wakeLock = getSystemService(PowerManager.class).newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK, "Noobot:RuntimeService");
        wakeLock.setReferenceCounted(false);
        renewWakeLock.run();
    }

    private void showNotification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                Strings.text(R.string.channel), NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, Main.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, RuntimeService.class).setAction(STOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title = Strings.text(R.string.service_running);
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            title = getPackageName() + " · " + title;
        Notification notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(title)
                .setContentText(Strings.text(R.string.power_usage))
                .setOnlyAlertOnce(true).setContentIntent(open).setOngoing(true)
                .addAction(new Notification.Action.Builder(null, Strings.text(R.string.stop_service), stop).build())
                .build();
        if (Build.VERSION.SDK_INT >= 34)
            startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, notification);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        boolean retry = intent != null && RETRY.equals(intent.getAction());
        if (retry && booted) {
            releaseWakeLock();
            handler.post(() -> android.os.Process.killProcess(android.os.Process.myPid()));
            return START_STICKY;
        }
        if (intent != null && STOP.equals(intent.getAction())) {
            releaseWakeLock();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            android.os.Process.killProcess(android.os.Process.myPid());
            return START_NOT_STICKY;
        }
        if (!booted) {
            booted = true;
            try {
                android.system.Os.setenv("TMPDIR", getCacheDir().getAbsolutePath(), true);
                android.system.Os.setenv("NOOBOT_ANDROID_RIPGREP_PATH", new File(getApplicationInfo().nativeLibraryDir, "libnoobot_rg.so").getAbsolutePath(), true);
                android.system.Os.setenv("NOOBOT_ANDROID_NODE_PATH", new File(getApplicationInfo().nativeLibraryDir, "libnoobot_node.so").getAbsolutePath(), true);
            } catch (android.system.ErrnoException failure) {
                startupFailed(failure);
                return START_NOT_STICKY;
            }
            File directory = getFilesDir();
            if (Ubuntu.bundled(this)) Ubuntu.watchNetwork(getApplicationContext());
            android.content.res.AssetManager assets = getAssets();
            ExecutionBridge.start(this, new Thread(null,
                    () -> launch(directory, assets), "node", 8388608), this::startupFailed);
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        releaseWakeLock();
        Strings.onChanged = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return connection.getBinder(); }
}
