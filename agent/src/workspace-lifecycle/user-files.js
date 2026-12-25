/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { lstat, mkdir, readdir, rename } from "node:fs/promises";
import { writeDurableJsonFile } from "@noobot/storage-engine/durable-file";
import { filePath as path } from "@noobot/path-resolver";
import { isAtomicWriteTemporaryFile } from "@noobot/platform-compatibility/atomic-file-write";
import {
  WORKSPACE_LAYOUT,
  WORKSPACE_SECTION,
  WORKSPACE_MANAGED_ROOTS,
} from "@noobot/workspace-protocol";

async function inspectResetEntry(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

export async function assertResetDirectories(base, backupBase) {
  for (const dir of [
    path.join(base, WORKSPACE_LAYOUT.RUNTIME_DIR),
    path.dirname(backupBase),
    backupBase,
  ]) {
    const entry = await inspectResetEntry(dir);
    if (!entry) return;
    if (!entry.isDirectory() || dir === backupBase)
      throw new Error(`Unsafe reset destination: ${dir}`);
  }
}

export async function listResetEntries(directory, protectedNames) {
  const names = new Set(await readdir(directory));
  const aliases = new Map();
  for (const name of protectedNames) {
    if (!names.delete(name)) aliases.set(name.toLowerCase(), name);
  }
  for (const name of names) {
    if (!aliases.size) break;
    const key = name.toLowerCase();
    const canonical = aliases.get(key);
    if (!canonical) continue;
    if (await inspectResetEntry(path.join(directory, canonical))) names.delete(name);
    aliases.delete(key);
  }
  return [...names];
}

async function listUserFiles(base) {
  const entries = await listResetEntries(base, WORKSPACE_MANAGED_ROOTS);
  return entries.filter((name) => !isAtomicWriteTemporaryFile(name));
}

async function moveEntry(base, destination, name) {
  try {
    await rename(path.join(base, name), path.join(destination, name));
    return null;
  } catch (error) {
    if (!error.code) throw error;
    return error.code;
  }
}

export async function moveUserFilesToBackup(base, backupBase) {
  const names = await listUserFiles(base);
  const report = { matched: names.length, removed: 0, failed: 0, backupPath: null, failures: [] };
  if (!names.length) return report;
  const destination = path.join(backupBase, WORKSPACE_SECTION.USER_FILES);
  await mkdir(backupBase, { recursive: true });
  await mkdir(destination);
  report.backupPath = path.relative(base, destination).split(path.sep).join("/");
  await writeDurableJsonFile(
    path.join(backupBase, `${WORKSPACE_SECTION.USER_FILES}.json`),
    JSON.stringify(names),
  );
  const failures = new Map();
  for (const name of names) {
    const code = await moveEntry(base, destination, name);
    if (code) failures.set(name, code);
    else report.removed++;
  }
  for (const name of await listUserFiles(base)) {
    if (!failures.has(name)) failures.set(name, "WORKSPACE_ENTRY_RECREATED");
  }
  report.failures = Array.from(failures, ([name, code]) => ({ name, code }));
  report.failed = failures.size;
  return report;
}
