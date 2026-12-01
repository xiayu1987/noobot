/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { requireStorageRotation } from "@noobot/storage-protocol";
import { fsStat, fsReaddir, fsRename, fsUnlink } from "./fs-adapter.js";
import { isFunction } from "@noobot/shared/value";

export async function readStorageFileState(file) {
  try {
    const stat = await fsStat(file);
    if (!stat.isFile()) throw new TypeError(`Storage target is not a regular file: ${file}`);
    return {
      bytes: stat.size,
      exists: true,
      identity: `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`,
    };
  } catch (error) {
    if (error.code === "ENOENT") return { bytes: 0, exists: false };
    throw error;
  }
}

export async function rotateStorageFile({ file, state, appendBytes, maxBytes, archive }) {
  requireStorageRotation({ file, archive, currentBytes: state.bytes, appendBytes, maxBytes });
  if (!maxBytes || !state.exists || !state.bytes || appendBytes <= maxBytes - state.bytes)
    return null;
  const target = await archive(file);
  if (
    typeof target !== "string" ||
    path.resolve(target) === path.resolve(file) ||
    path.dirname(path.resolve(target)) !== path.dirname(path.resolve(file))
  )
    throw new TypeError("Rotation archive must be a distinct sibling file");
  await fsRename(file, target);
  state.bytes = 0;
  state.exists = false;
  delete state.identity;
  return target;
}

async function readArchive(file) {
  try {
    const stat = await fsStat(file);
    return stat.isFile() ? { file, mtimeMs: stat.mtimeMs } : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function listStorageArchives(file, matches) {
  if (!isFunction(matches)) throw new TypeError("Archive matching contract required");
  const directory = path.dirname(file);
  let entries;
  try {
    entries = await fsReaddir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const archives = [];
  for (const name of entries) {
    const candidate = path.join(directory, name);
    if (candidate === file || !matches(candidate)) continue;
    const archive = await readArchive(candidate);
    if (archive) archives.push(archive);
  }
  return archives.sort((a, b) => a.mtimeMs - b.mtimeMs || a.file.localeCompare(b.file));
}

async function removeArchive(file) {
  try {
    await fsUnlink(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function removeStorageArchives(files) {
  const deletedFiles = [];
  for (const file of new Set(files)) {
    if (await removeArchive(file)) deletedFiles.push(file);
  }
  return { deletedFiles };
}
