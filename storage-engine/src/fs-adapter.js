/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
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

export async function fsOpen(...args) {
  return activeFsAdapter.open(...args);
}
