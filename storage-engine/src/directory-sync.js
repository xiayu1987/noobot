/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { syncStorageDirectory } from "./durable-file.js";

const pendingSyncs = new Map();

export function syncBatchedStorageDirectory(directory) {
  directory = path.resolve(directory);
  const pending = pendingSyncs.get(directory);
  if (pending) return pending;
  const { promise, resolve, reject } = Promise.withResolvers();
  pendingSyncs.set(directory, promise);
  setImmediate(() => {
    pendingSyncs.delete(directory);
    syncStorageDirectory(directory).then(resolve, reject);
  });
  return promise;
}
