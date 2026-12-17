package dev.noobot.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.json.JSONArray;
import org.json.JSONObject;

/** Private application mailbox for the embedded Node runtime. */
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

    private static void markOrphanedExecutions(File directory) {
        File[] states = directory.listFiles((parent, name) -> name.endsWith(".state.json"));
        if (states == null) return;
        for (File state : states) {
            try {
                JSONObject value = new JSONObject(new String(Files.readAllBytes(state.toPath()),
                        java.nio.charset.StandardCharsets.UTF_8));
                if ("running".equals(value.optString("state"))) {
                    value.put("state", "unknown").put("detail", "app_process_restarted")
                            .put("updatedAt", System.currentTimeMillis());
                    write(state, value);
                }
            } catch (Exception failure) {
                android.util.Log.e("NoobotExecution", "cannot recover execution state", failure);
            }
        }
    }

    public static synchronized void start(Context source) {
        if (started) return;
        started = true;
        Context context = source.getApplicationContext();
        new Thread(() -> {
            File directory = root(context);
            directory.mkdirs();
            markOrphanedExecutions(directory);
            while (!Thread.currentThread().isInterrupted()) {
                try {
                    boolean installed;
                    try {
                        context.getPackageManager().getPackageInfo("com.termux", 0);
                        installed = true;
                    } catch (PackageManager.NameNotFoundException missing) {
                        installed = false;
                    }
                    write(new File(directory, "status.json"), new JSONObject()
                            .put("installed", installed)
                            .put("provider", context.getSharedPreferences("execution", Context.MODE_PRIVATE)
                                    .getString("provider", "android"))
                            .put("authorized", context.checkSelfPermission(PERMISSION)
                                    == PackageManager.PERMISSION_GRANTED)
                            .put("updatedAt", System.currentTimeMillis()));
                    File[] requests = directory.listFiles((parent, name) -> name.endsWith(".request.json"));
                    if (requests != null) for (File request : requests) {
                        JSONObject value = new JSONObject(new String(Files.readAllBytes(request.toPath()),
                                java.nio.charset.StandardCharsets.UTF_8));
                        String id = value.getString("id");
                        if (!id.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException("invalid execution id");
                        // A persisted state means dispatch may already have happened before a crash.
                        if (new File(directory, id + ".state.json").isFile()
                                || new File(directory, id + ".result.json").isFile()) {
                            Files.delete(request.toPath());
                            continue;
                        }
                        writeState(directory, id, "running", null);
                        Files.delete(request.toPath());
                        try {
                            if (!"termux".equals(context.getSharedPreferences("execution", Context.MODE_PRIVATE).getString("provider", "android"))
                                    || value.optLong("expiresAt", 0) < System.currentTimeMillis()
                                    || !installed || context.checkSelfPermission(PERMISSION)
                                    != PackageManager.PERMISSION_GRANTED) {
                                throw new SecurityException("Termux is unavailable or not authorized");
                            }
                            Intent callback = new Intent(context, TermuxResultReceiver.class)
                                    .setAction("dev.noobot.mobile.EXECUTION_RESULT." + id)
                                    .putExtra("executionId", id);
                            PendingIntent pending = PendingIntent.getBroadcast(context, 0, callback,
                                    PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_MUTABLE);
                            JSONArray arguments = value.getJSONArray("arguments");
                            String[] commandArguments = new String[arguments.length()];
                            for (int index = 0; index < arguments.length(); index++) {
                                commandArguments[index] = arguments.getString(index);
                            }
                            Intent command = new Intent("com.termux.RUN_COMMAND")
                                    .setClassName("com.termux", "com.termux.app.RunCommandService")
                                    .putExtra("com.termux.RUN_COMMAND_PATH", value.getString("executable"))
                                    .putExtra("com.termux.RUN_COMMAND_ARGUMENTS", commandArguments)
                                    .putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
                                    .putExtra("com.termux.RUN_COMMAND_PENDING_INTENT", pending);
                            writeState(directory, id, "running", "termux_service_started");
                            context.startService(command);
                        } catch (Exception failure) {
                            write(new File(directory, id + ".result.json"),
                                    new JSONObject().put("error", failure.toString()));
                            writeState(directory, id, "failed", failure.toString());
                        }
                    }
                    Thread.sleep(250);
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                } catch (Exception failure) {
                    android.util.Log.e("NoobotExecution", "bridge failure", failure);
                    try { Thread.sleep(1000); }
                    catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
                }
            }
        }, "execution-bridge").start();
    }
}
