/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import {
  publishFileExclusive,
  renameFileAtomic,
} from "@noobot/platform-compatibility/atomic-file-write";
import { createdDirectoryDepth } from "@noobot/platform-compatibility/file-system";
import { requireStorageFileBatch } from "@noobot/storage-protocol";
import {
  fsLink,
  fsMkdir,
  fsOpen,
  fsReaddir,
  fsRename,
  fsRm,
  fsSyncDirectory,
} from "./fs-adapter.js";

export async function withStorageCleanup(operation, cleanup) {
  let failed = false;
  let failure;
  let result;
  try {
    result = await operation();
  } catch (error) {
    failed = true;
    failure = error;
  }
  try {
    await cleanup();
  } catch (error) {
    if (failed)
      throw new AggregateError([failure, error], "Storage operation and cleanup failed", {
        cause: failure,
      });
    throw error;
  }
  if (failed) throw failure;
  return result;
}

export function syncStorageDirectory(directory) {
  return fsSyncDirectory(directory);
}

export async function writeDurableFileBatch(directory, entries) {
  requireStorageFileBatch(directory, entries);
  if (entries.length === 0) return;
  for (const { file, bytes } of entries) {
    const handle = await fsOpen(file, "wx");
    await withStorageCleanup(
      async () => {
        await handle.writeFile(bytes);
        await handle.sync();
      },
      () => handle.close(),
    );
  }
  await syncStorageDirectory(directory);
}

export async function ensureDurableStorageDirectory(directory) {
  const target = path.resolve(directory);
  const firstCreated = await fsMkdir(target, { recursive: true });
  if (firstCreated === undefined) return;
  const depth = createdDirectoryDepth(target, firstCreated);
  let parent = path.dirname(target);
  for (let index = 0; index < depth; index += 1) {
    await syncStorageDirectory(parent);
    parent = path.dirname(parent);
  }
}

async function prepareFilePublication(syncStage, prepare) {
  if (prepare === undefined) return syncStage();
  const results = await Promise.allSettled([syncStage(), Promise.resolve().then(prepare)]);
  const failures = results.filter(({ status }) => status === "rejected");
  if (failures.length === 1) throw failures[0].reason;
  if (failures.length > 1)
    throw new AggregateError(
      failures.map(({ reason }) => reason),
      "File staging and publication preparation failed",
    );
}

export function createDurableFilePublisher(temporaryFile, { exclusiveStage = false, mode } = {}) {
  async function installSyncedFile(file, write, install, { onFileSync, prepare } = {}) {
    const temporary = exclusiveStage ? temporaryFile(file) : temporaryFile(file, randomUUID());
    let handle;
    try {
      handle = await fsOpen(temporary, "wx", mode);
    } catch (cause) {
      if (!exclusiveStage || cause.code !== "EEXIST") throw cause;

      await fsRm(temporary);
      handle = await fsOpen(temporary, "wx", mode);
    }
    const syncStage = () =>
      withStorageCleanup(
        async () => {
          await write(handle);
          await handle.sync();
          onFileSync?.();
        },
        () => handle.close(),
      );
    try {
      await prepareFilePublication(syncStage, prepare);
      await install(temporary, file);
    } catch (error) {
      await withStorageCleanup(
        async () => {
          throw error;
        },
        () => fsRm(temporary, { force: true }),
      );
    }
  }

  function publishSyncedFile(file, write, { onFileSync, beforeRename, prepare } = {}) {
    return installSyncedFile(
      file,
      write,
      (source, filePath) =>
        renameFileAtomic({
          source,
          filePath,
          rename: (from, to) => {
            beforeRename?.();
            return fsRename(from, to);
          },
        }),
      { onFileSync, prepare },
    );
  }

  function replaceSyncedFile(file, bytes, beforeRename, prepare) {
    return publishSyncedFile(file, (handle) => handle.writeFile(bytes), { beforeRename, prepare });
  }

  async function writeDurableNewFile(file, bytes) {
    await installSyncedFile(
      file,
      (handle) => handle.writeFile(bytes),
      (source, target) => publishFileExclusive(source, target, { link: fsLink, remove: fsRm }),
    );
    return syncStorageDirectory(path.dirname(file));
  }

  async function writeDurableReplacement(file, bytes, beforeRename) {
    await replaceSyncedFile(file, Buffer.from(bytes), beforeRename);
    return syncStorageDirectory(path.dirname(file));
  }

  return { publishSyncedFile, replaceSyncedFile, writeDurableNewFile, writeDurableReplacement };
}

const jsonStagePrefix = (file) => `${file}.publication-`;
const jsonStageSuffix = ".tmp";
const publicationId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const jsonTemporaryFile = (file, id) => `${jsonStagePrefix(file)}${id}${jsonStageSuffix}`;
const jsonPublisher = createDurableFilePublisher(jsonTemporaryFile);

export function durableJsonPublicationTarget(name) {
  const suffixStart = name.lastIndexOf(".publication-");
  if (suffixStart <= 0 || !name.endsWith(jsonStageSuffix)) return null;
  const file = name.slice(0, suffixStart);
  const id = name.slice(jsonStagePrefix(file).length, -jsonStageSuffix.length);
  return publicationId.test(id) ? file : null;
}

export async function recoverDurableJsonPublication(file) {
  const directory = path.dirname(file);
  const basename = path.basename(file);
  const entries = await fsReaddir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const { name } = entry;
    if (entry.isFile() && durableJsonPublicationTarget(name) === basename)
      await fsRm(path.join(directory, name));
  }
  await syncStorageDirectory(directory);
}

export function writeDurableJsonFile(file, json, mode) {
  const publisher =
    mode === undefined ? jsonPublisher : createDurableFilePublisher(jsonTemporaryFile, { mode });
  return publisher.writeDurableReplacement(file, json);
}
