/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { requireStorageRemovalRange } from "@noobot/storage-protocol";
import { fsRm, fsStat } from "./fs-adapter.js";
import { syncStorageDirectory } from "./durable-file.js";

async function syncExistingDirectory(directory) {
  try {
    await fsStat(directory);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  await syncStorageDirectory(directory);
}

export async function discardStorageStage(file) {
  await fsRm(file, { force: true });
  await syncStorageDirectory(path.dirname(file));
}

export async function discardStorageDirectoryRange(range) {
  requireStorageRemovalRange(range);
  const parents = new Set();
  for (let index = range.first; index < range.end; index += 1) {
    const directory = range.directoryPath(index);
    await fsRm(directory, { recursive: true, force: true });
    parents.add(path.dirname(directory));
  }
  for (const parent of parents) await syncExistingDirectory(parent);
}
