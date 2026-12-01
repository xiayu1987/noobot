/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { tryAcquireDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import { requireRetentionOwnership } from "@noobot/storage-protocol";
import { fsOpen, fsReaddir } from "./fs-adapter.js";
import { prepareDurableDirectory } from "./durable-directory.js";
import { syncStorageDirectory, withStorageCleanup } from "./durable-file.js";

async function listEntries(directory) {
  try {
    return await fsReaddir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export function createRetentionOwnership(contract) {
  const operations = requireRetentionOwnership(contract);
  async function assertOwnersDrained(root) {
    const directory = operations.ownershipDirectory(root);
    const owners = new Set(await listEntries(directory));
    const retentions = await listEntries(operations.retentionsDirectory(root));
    for (const file of retentions) {
      const owner = operations.retentionOwnerFile(file);
      if (owner !== null && !owners.has(owner)) throw operations.missingError();
    }
    for (const file of owners) {
      const handle = await fsOpen(path.join(directory, file), "r+");
      await withStorageCleanup(
        async () => {
          if (!(await tryAcquireDescriptorLock(handle))) throw operations.busyError();
        },
        () => handle.close(),
      );
    }
  }
  async function tryLockOwner(root, slot, { slotHasRetention }) {
    const directory = operations.ownershipDirectory(root);
    const file = path.join(directory, operations.ownerFile(slot));
    let handle;
    let created = false;
    try {
      handle = await fsOpen(file, "r+");
    } catch (cause) {
      if (cause.code !== "ENOENT") throw cause;
      if (slotHasRetention) throw operations.missingError(cause);
      await prepareDurableDirectory(root, directory);
      handle = await fsOpen(file, "wx+");
      created = true;
    }
    let locked;
    try {
      if (created) await handle.sync();
      locked = await tryAcquireDescriptorLock(handle);
      if (locked && !slotHasRetention) await syncStorageDirectory(directory);
    } catch (error) {
      return withStorageCleanup(
        () => {
          throw error;
        },
        () => handle.close(),
      );
    }
    if (locked) return handle;
    await handle.close();
    return null;
  }
  return Object.freeze({ assertOwnersDrained, tryLockOwner });
}
