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
    private static boolean booted;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private final Runnable renewWakeLock = new Runnable() {
        @Override public void run() {
            wakeLock.acquire(10 * 60 * 1000L);
            handler.postDelayed(this, 5 * 60 * 1000L);
        }
    };

    private void releaseWakeLock() {
        handler.removeCallbacks(renewWakeLock);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    @Override public void onCreate() {
        super.onCreate();
        Strings.onChanged = this::showNotification;
        showNotification();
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
            } catch (android.system.ErrnoException failure) { throw new IllegalStateException(failure); }
            File directory = getFilesDir();
            new File(directory, "ready").delete();
            new File(directory, "failure").delete();
            if (Ubuntu.bundled(this)) Ubuntu.watchNetwork(getApplicationContext());
            android.content.res.AssetManager assets = getAssets();
            long version = new File(getPackageCodePath()).lastModified();
            ExecutionBridge.start(this, new Thread(null,
                    () -> Main.launch(directory, assets, version), "node", 8388608));
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        releaseWakeLock();
        Strings.onChanged = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
