/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

public class ExecutionSelectionTest {
    @Rule public final TemporaryFolder temporary = new TemporaryFolder();

    @Test public void firstRunNeedsNoExternalProvider() throws IOException {
        Path directory = temporary.getRoot().toPath();
        assertSame(ExecutionSelection.ANDROID, ExecutionSelection.read(directory));
        assertFalse(Files.exists(directory.resolve("execution-provider")));
        assertThrows(IOException.class, () -> ExecutionSelection.read(directory.resolve("missing")));
    }

    @Test public void persistsEveryDirectedSwitch() throws IOException {
        Path directory = temporary.getRoot().toPath();
        for (ExecutionSelection from : ExecutionSelection.values()) {
            for (ExecutionSelection to : ExecutionSelection.values()) {
                from.save(directory);
                assertSame(from, ExecutionSelection.read(directory));
                to.save(directory);
                assertSame(to, ExecutionSelection.read(directory));
                assertArrayEquals(to.id.getBytes(StandardCharsets.UTF_8),
                        Files.readAllBytes(directory.resolve("execution-provider")));
            }
        }
    }

    @Test public void migratesLegacyAdbOnce() throws IOException {
        Path directory = temporary.getRoot().toPath();
        Path file = directory.resolve("execution-provider");
        Files.write(file, "adb".getBytes(StandardCharsets.UTF_8));
        assertSame(ExecutionSelection.ANDROID, ExecutionSelection.read(directory));
        assertArrayEquals("android".getBytes(StandardCharsets.UTF_8), Files.readAllBytes(file));
        ExecutionSelection.UBUNTU.save(directory);
        assertSame(ExecutionSelection.UBUNTU, ExecutionSelection.read(directory));
    }

    @Test public void rejectsCorruptSelection() throws IOException {
        Path directory = temporary.getRoot().toPath();
        for (String invalid : new String[] {"", "Termux", "ubuntu\n", "local"}) {
            Files.write(directory.resolve("execution-provider"), invalid.getBytes(StandardCharsets.UTF_8));
            assertThrows(IOException.class, () -> ExecutionSelection.read(directory));
        }
    }

    @Test public void failedReplacementRemovesStagingFile() throws IOException {
        Path directory = temporary.getRoot().toPath();
        Files.createDirectory(directory.resolve("execution-provider"));
        assertThrows(IOException.class, () -> ExecutionSelection.TERMUX.save(directory));
        try (var entries = Files.list(directory)) { assertEquals(1, entries.count()); }
    }
}
