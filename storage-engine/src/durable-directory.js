/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { fsMkdir } from "./fs-adapter.js";
import { syncStorageDirectory } from "./durable-file.js";
import { createdDirectoryDepth } from "@noobot/platform-compatibility/file-system";
import { requireStorageDirectoryPreparation } from "@noobot/storage-protocol";
import { syncBatchedStorageDirectory } from "./directory-sync.js";

export async function prepareDurableDirectory(durableAncestor, directory) {
  const relative = path.relative(durableAncestor, directory);
  if (relative === "") return;
  const entries = relative.split(path.sep);
  if (entries[0] === ".." || path.isAbsolute(relative))
    throw new TypeError("Storage directory must be inside its durable ancestor");
  await fsMkdir(directory, { recursive: true });
  let parent = path.dirname(directory);
  for (let depth = 0; depth < entries.length; depth += 1) {
    await syncStorageDirectory(parent);
    parent = path.dirname(parent);
  }
}

export function createStorageDirectoryPreparer(contract) {
  const { capacity, capacityError } = requireStorageDirectoryPreparation(contract);
  const states = new Map();
  function trim(limit) {
    for (const [directory, state] of states) {
      if (states.size <= limit) break;
      if (state.ready) states.delete(directory);
    }
  }
  async function prepare(directory, state) {
    if (state.syncDepth === null) {
      const firstCreated = await fsMkdir(directory, { recursive: true });
      if (firstCreated === undefined) return;
      state.syncDepth = createdDirectoryDepth(directory, firstCreated);
    }
    let current = directory;
    for (let index = 0; index <= state.syncDepth; index += 1) {
      await syncBatchedStorageDirectory(current);
      current = path.dirname(current);
    }
  }
  return async function ensureDirectory(directory) {
    directory = path.resolve(directory);
    let state = states.get(directory);
    if (!state) {
      trim(capacity - 1);
      if (states.size >= capacity) throw capacityError();
      state = { pending: null, syncDepth: null, ready: false };
      states.set(directory, state);
    }
    if (!state.pending)
      state.pending = prepare(directory, state).then(
        () => {
          state.ready = true;
        },
        (error) => {
          state.pending = null;
          throw error;
        },
      );
    await state.pending;
  };
}
