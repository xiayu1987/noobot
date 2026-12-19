/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collections;
import java.util.Set;

public final class UbuntuLifecycle extends Instrumentation {
    private String provider;
    private boolean benchmark;
    private boolean probeWindow;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        provider = arguments == null ? null : arguments.getString("provider");
        benchmark = arguments != null && "true".equals(arguments.getString("benchmark"));
        probeWindow = arguments != null && "true".equals(arguments.getString("probeWindow"));
        start();
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new IllegalStateException(message);
    }

    private void check(Context context, Bundle report) throws Exception {
        require(context.getPackageName().equals("dev.noobot.mobile.lifecycle"), "Use the isolated lifecycle APK");
        require(Ubuntu.bundled(context), "Ubuntu resources missing");
        Path directory = context.getFilesDir().toPath();
        require(Files.notExists(directory.resolve("global.config.json")), "Configured app rejected");
        require(ExecutionSelection.current(context) == ExecutionSelection.ANDROID, "Expected built-in environment");
        String[] artifacts = {"ubuntu", "ubuntu.stage", "ubuntu.trash", "ubuntu.ready", "ubuntu.gz"};
        for (String name : artifacts) require(Files.notExists(directory.resolve(name)), "Existing " + name);
        Ubuntu.manage(context, Ubuntu.Action.INSTALL, Collections.emptySet());
        require(Ubuntu.ready(context), "Install did not publish readiness");
        Set<String> installed = Ubuntu.installedPackages(context);
        require(installed.containsAll(Set.of("nodejs", "bash", "ca-certificates")), "Missing base packages");
        report.putInt("installedPackages", installed.size());
        Ubuntu.manage(context, Ubuntu.Action.ENABLE, Collections.emptySet());
        require(ExecutionSelection.current(context) == ExecutionSelection.UBUNTU, "Selection not persisted");
        Ubuntu.manage(context, Ubuntu.Action.UPGRADE, Collections.emptySet());
        require(Ubuntu.ready(context), "Upgrade did not publish readiness");
        Set<String> upgraded = Ubuntu.installedPackages(context);
        require(upgraded.containsAll(installed), "Upgrade removed packages");
        for (String name : Ubuntu.OPTIONAL)
            require(installed.contains(name) == upgraded.contains(name), "Changed selection: " + name);
        report.putInt("upgradedEnvironmentPackages", upgraded.size());
        Ubuntu.manage(context, Ubuntu.Action.UNINSTALL, Collections.emptySet());
        require(!Ubuntu.ready(context), "Stale readiness");
        require(ExecutionSelection.current(context) == ExecutionSelection.ANDROID, "Selection not reset");
        for (String name : artifacts) require(Files.notExists(directory.resolve(name)), "Remaining " + name);
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if (getTargetContext().getPackageName().equals("dev.noobot.mobile.revcheck")) {
                Context target = getTargetContext();
                if ("revoke-termux".equals(provider) && android.os.Build.VERSION.SDK_INT >= 33) {
                    target.revokeSelfPermissionOnKill(ExecutionBridge.PERMISSION);
                    android.os.SystemClock.sleep(java.time.Duration.ofSeconds(3).toMillis());
                    result.putBoolean("revocationRequested", true);
                    finish(Activity.RESULT_OK, result);
                    return;
                }
                if (benchmark) {
                    io.github.muntashirakon.adb.PairingCheck.benchmark(result);
                    finish(Activity.RESULT_OK, result);
                    return;
                }
                if (provider != null) {
                    ExecutionSelection selection = ExecutionSelection.valueOf(provider.toUpperCase(java.util.Locale.ROOT));
                    if (selection == ExecutionSelection.UBUNTU && !Ubuntu.ready(target)) {
                        require(Ubuntu.bundled(target), "Full APK required");
                        Ubuntu.manage(target, Ubuntu.Action.INSTALL, Collections.emptySet());
                        require(Ubuntu.ready(target), "Ubuntu installation failed");
                    }
                    selection.save(target.getFilesDir().toPath());
                }
                long started = System.currentTimeMillis();
                Path bridge = ExecutionBridge.root(target).toPath().resolve("status.json");
                Intent page = new Intent(target, AdbActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if ("termux".equals(provider) && target.checkSelfPermission(ExecutionBridge.PERMISSION)
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    Activity activity = startActivitySync(new Intent(target, Main.class)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    runOnMainSync(() -> activity.requestPermissions(new String[]{ExecutionBridge.PERMISSION}, 101));
                    long until = android.os.SystemClock.elapsedRealtime() + 90000;
                    while (target.checkSelfPermission(ExecutionBridge.PERMISSION)
                            != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        require(android.os.SystemClock.elapsedRealtime() < until, "Termux permission not granted");
                        android.os.SystemClock.sleep(250);
                    }
                }
                target.startActivity(page);
                target.startForegroundService(new Intent(target, RuntimeService.class));
                long deadline = android.os.SystemClock.elapsedRealtime() + java.time.Duration.ofMinutes(10).toMillis();
                while (true) {
                    require(android.os.SystemClock.elapsedRealtime() < deadline, "Pairing timed out");
                    if (AdbTransport.Companion.hasPeerPin(target) && Files.isRegularFile(bridge)) {
                        org.json.JSONObject state = new org.json.JSONObject(
                                new String(Files.readAllBytes(bridge), java.nio.charset.StandardCharsets.UTF_8));
                        if (state.getLong("updatedAt") > started && state.getBoolean("adbReady")
                                && !state.getString("adbSession").isEmpty()
                                && (provider == null || provider.equals(state.getString("provider")))) break;
                    }
                    android.os.SystemClock.sleep(500);
                }
                result.putBoolean("peerPinPresent", true);
                result.putBoolean("adbReady", true);
                if (probeWindow) android.os.SystemClock.sleep(java.time.Duration.ofSeconds(45).toMillis());
                finish(Activity.RESULT_OK, result);
                return;
            }
            if (getTargetContext().getPackageName().equals("dev.noobot.mobile.paircheck"))
                io.github.muntashirakon.adb.PairingCheck.run(result);
            else if (getTargetContext().getPackageName().equals("dev.noobot.mobile.securitytest"))
                IdentityCheck.run(getTargetContext(), result);
            else check(getTargetContext(), result);
            result.putBoolean("passed", true);
            finish(Activity.RESULT_OK, result);
        } catch (Exception failure) {
            result.putBoolean("passed", false);
            result.putString("error", android.util.Log.getStackTraceString(failure));
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
