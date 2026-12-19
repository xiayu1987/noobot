/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

import java.io.File;
import java.nio.file.Files;
import java.util.Set;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static dev.noobot.mobile.Ubuntu.Action.*;
import static org.junit.Assert.*;

public class UbuntuTest {
    @Rule public final TemporaryFolder temporary = new TemporaryFolder();

    @Test public void onlySelectedPackagesAreRequested() {
        assertTrue(Ubuntu.packageCommand(EXTRAS, Set.of("jq")).endsWith("install jq"));
        String install = Ubuntu.packageCommand(INSTALL, Set.of());
        for (String name : Ubuntu.OPTIONAL) assertFalse(install.contains(" " + name));
        assertThrows(IllegalArgumentException.class, () -> Ubuntu.packageCommand(EXTRAS, Set.of()));
        assertThrows(IllegalArgumentException.class, () -> Ubuntu.packageCommand(REMOVE_EXTRAS, Set.of("nodejs")));
        assertThrows(IllegalArgumentException.class, () -> Ubuntu.packageCommand(EXTRAS, Set.of("jq; exit")));
    }

    @Test public void packageStateReflectsDpkgIncludingLastRecord() throws Exception {
        File status = temporary.newFile();
        String records = "Package: git\nStatus: hold ok installed\n\n"
                + "Package: jq\nStatus: install ok unpacked\n\nPackage: curl\nStatus: install ok installed";
        Files.write(status.toPath(), records.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertEquals(Set.of("git", "curl"), Ubuntu.readInstalled(status));
    }
}
