/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readdirSync, lstatSync } from "node:fs";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";

export function discoverPluginFrontendDirectories(pluginRoot) {
  return readdirSync(pluginRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(pluginRoot, entry.name, "frontend"))
    .filter((directory) => lstatSync(directory, { throwIfNoEntry: false })?.isDirectory());
}
