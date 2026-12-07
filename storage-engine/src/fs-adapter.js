/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { filePath as path } from "@noobot/path-resolver";
import {
  access as nodeAccess,
  readFile as nodeReadFile,
  stat as nodeStat,
  readdir as nodeReaddir,
  realpath as nodeRealpath,
  lstat as nodeLstat,
  open as nodeOpen,
  unlink as nodeUnlink,
} from "@noobot/shared/file-system";
import nativeFs from "node:fs/promises";
import { syncDirectory } from "@noobot/platform-compatibility/file-system";
import { requireStorageFilesystem } from "@noobot/storage-protocol";
function createDefaultFsAdapter() {
  return {
    access: (...args) => nodeAccess(...args),
    link: (...args) => nativeFs.link(...args),
    mkdir: (...args) => nativeFs.mkdir(...args),
    readFile: (...args) => nodeReadFile(...args),
    writeFile: (...args) => nativeFs.writeFile(...args),
    rename: (...args) => nativeFs.rename(...args),
    rm: (...args) => nativeFs.rm(...args),
    unlink: (...args) => nodeUnlink(...args),
    stat: (...args) => nodeStat(...args),
    readdir: (...args) => nodeReaddir(...args),
    realpath: (...args) => nodeRealpath(...args),
    lstat: (...args) => nodeLstat(...args),
    open: (...args) => nodeOpen(...args),
    syncDirectory: (directory) => syncDirectory({ directory, open: fsOpen }),
  };
}

const defaultFsAdapter = requireStorageFilesystem(createDefaultFsAdapter());
const containedFileReads = new AsyncLocalStorage();
let activeFsAdapter = defaultFsAdapter;

export function setFsAdapter(adapter) {
  activeFsAdapter = requireStorageFilesystem(adapter);
  return activeFsAdapter;
}

export function getFsAdapter() {
  return activeFsAdapter;
}

export function resetFsAdapter() {
  activeFsAdapter = defaultFsAdapter;
  return activeFsAdapter;
}

export async function fsAccess(...args) {
  return activeFsAdapter.access(...args);
}

export async function fsLink(...args) {
  return activeFsAdapter.link(...args);
}

export async function fsMkdir(...args) {
  return activeFsAdapter.mkdir(...args);
}

export async function fsReadFile(...args) {
  return activeFsAdapter.readFile(...args);
}

export async function fsWriteFile(...args) {
  return activeFsAdapter.writeFile(...args);
}

export async function fsRename(...args) {
  return activeFsAdapter.rename(...args);
}

export async function fsRm(...args) {
  return activeFsAdapter.rm(...args);
}

export async function fsUnlink(...args) {
  return activeFsAdapter.unlink(...args);
}

export async function fsStat(...args) {
  return activeFsAdapter.stat(...args);
}

export async function fsReaddir(...args) {
  return activeFsAdapter.readdir(...args);
}

export async function fsRealpath(...args) {
  return activeFsAdapter.realpath(...args);
}

export async function fsLstat(...args) {
  return activeFsAdapter.lstat(...args);
}

export function fsSyncDirectory(directory) {
  return activeFsAdapter.syncDirectory(directory);
}

export function withContainedStorageFileReads(root, operation) {
  return containedFileReads.run(root, operation);
}

export async function fsOpen(...args) {
  const root = containedFileReads.getStore();
  if (root !== undefined) {
    const [file, flags] = args;
    const resolved = path.resolve(file);
    const relative = path.relative(root, resolved);
    if (
      flags !== "r" ||
      !relative ||
      relative.split(path.sep)[0] === ".." ||
      path.isAbsolute(relative) ||
      path.relative(resolved, await fsRealpath(resolved)) ||
      !(await fsLstat(resolved)).isFile()
    )
      throw Object.assign(new Error("Expected a regular file within the storage read root"), {
        code: "EACCES",
      });
  }
  return activeFsAdapter.open(...args);
}
