/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readdir } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { STORAGE_CONSOLIDATION_SUFFIX } from "@noobot/storage-protocol";
import { consolidateFileParts } from "@noobot/storage-engine/file-consolidation";

async function readEntries(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries;
}

function collectTarget(entry, directory, targets, recovering) {
  if (entry.name.endsWith(STORAGE_CONSOLIDATION_SUFFIX)) {
    const target = entry.name.slice(0, -STORAGE_CONSOLIDATION_SUFFIX.length);
    recovering.add(target);
    if (!targets.has(target)) targets.set(target, []);
  }
  const match = /^(.+)\.part([1-9]\d*)$/.exec(entry.name);
  if (!match) return;
  if (!targets.has(match[1])) targets.set(match[1], []);
  targets.get(match[1]).push({ index: Number(match[2]), file: path.join(directory, entry.name) });
}

async function upgradeDirectory(directory, signal) {
  const entries = await readEntries(directory);
  const targets = new Map();
  const recovering = new Set();
  let count = 0;
  for (const entry of entries) {
    signal?.throwIfAborted();
    if (entry.isSymbolicLink())
      throw new TypeError(
        `Memory upgrade refuses symbolic links: ${path.join(directory, entry.name)}`,
      );
    if (entry.isDirectory()) {
      count += await upgradeDirectory(path.join(directory, entry.name), signal);
      continue;
    }
    collectTarget(entry, directory, targets, recovering);
  }
  for (const [name, parts] of targets) {
    signal?.throwIfAborted();
    parts.sort((a, b) => a.index - b.index);
    if (!recovering.has(name) && parts.some((part, index) => part.index !== index + 1))
      throw new Error(`Memory split parts are not contiguous: ${path.join(directory, name)}`);
    await consolidateFileParts(
      path.join(directory, name),
      parts.map(({ file }) => file),
    );
    count += 1;
  }
  return count;
}

export async function upgradeMemoryText({ base, signal }) {
  return {
    consolidatedFiles: await upgradeDirectory(path.join(base, WORKSPACE_LAYOUT.MEMORY_DIR), signal),
  };
}
