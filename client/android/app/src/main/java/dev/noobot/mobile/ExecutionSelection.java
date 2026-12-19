/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import android.content.Context;
import android.widget.Toast;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

enum ExecutionSelection {
    ANDROID("android"), UBUNTU("ubuntu"), TERMUX("termux");

    final String id;
    private static final String FILE = "execution-provider";

    ExecutionSelection(String id) { this.id = id; }

    static synchronized ExecutionSelection read(Path directory) throws IOException {
        byte[] bytes;
        try { bytes = Files.readAllBytes(directory.resolve(FILE)); }
        catch (NoSuchFileException missing) {
            if (!Files.isDirectory(directory)) throw missing;
            return ANDROID;
        }
        String id = new String(bytes, StandardCharsets.UTF_8);
        if ("adb".equals(id)) {
            ANDROID.save(directory);
            return ANDROID;
        }
        for (ExecutionSelection candidate : values()) if (candidate.id.equals(id)) return candidate;
        throw new IOException("invalid_provider");
    }

    static ExecutionSelection current(Context context) {
        try { return read(context.getFilesDir().toPath()); }
        catch (IOException failure) {
            throw new UncheckedIOException(Strings.text(R.string.invalid_provider), failure);
        }
    }

    void save(Path directory) throws IOException {
        persist(directory, id);
    }

    private static synchronized void persist(Path directory, String id) throws IOException {
        Path temp = Files.createTempFile(directory, "provider", ".tmp");
        try {
            Files.write(temp, id.getBytes(StandardCharsets.UTF_8));
            Files.move(temp, directory.resolve(FILE), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(temp); }
    }

    boolean select(Context context) {
        try { save(context.getFilesDir().toPath()); return true; }
        catch (IOException failure) {
            android.util.Log.e("NoobotExecution", "Cannot persist execution selection", failure);
            Toast.makeText(context, Strings.text(R.string.save_env), Toast.LENGTH_LONG).show();
            return false;
        }
    }
}
