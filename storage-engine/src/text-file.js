/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import {
  requireStorageLock,
  requireStorageTextAppendIntent,
  STORAGE_TEXT_LAYOUT,
} from "@noobot/storage-protocol";
import { fsReadFile, fsStat, fsLstat } from "./fs-adapter.js";
import { withStorageTargetLocks } from "./file-lock.js";
import { createRecoverableAppendStore } from "./recoverable-append.js";
import { writeDurableJsonFile, syncStorageDirectory } from "./durable-file.js";

const appendStore = createRecoverableAppendStore({
  pendingFile: (file) => `${file}${STORAGE_TEXT_LAYOUT.appendIntentSuffix}`,
  encode: (value) => Buffer.from(JSON.stringify(requireStorageTextAppendIntent(value))),
  decode: (bytes) => requireStorageTextAppendIntent(JSON.parse(bytes.toString("utf8"))),
  describeIntent: ({ offset, payload }) => ({ offset, payload, publications: [] }),
  unconfirmedPublications: async () => [],
  maxRecordBytes: () => Number.MAX_SAFE_INTEGER,
});

async function optionalStat(file) {
  try {
    const stat = await fsLstat(file);
    if (!stat.isFile() || stat.nlink !== 1)
      throw new TypeError(`Text target must be a single-link regular file: ${file}`);
    return stat;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function read(file, fallback) {
  try {
    return await fsReadFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

export async function recoverTextFileAppend(file) {
  if (await appendStore.recover(file)) await syncStorageDirectory(path.dirname(file));
}

export function createTextFileStore(lockContract) {
  const lock = requireStorageLock(lockContract);
  async function run(file, operation) {
    return withStorageTargetLocks([file], lock, async ([canonical]) => {
      await optionalStat(canonical);
      await recoverTextFileAppend(canonical);
      return operation(canonical);
    });
  }
  function prepareAppend(file, content) {
    const payload = String(content);
    let offset;
    return () =>
      run(file, async (target) => {
        if (!payload) return;
        if (offset === undefined) offset = (await optionalStat(target))?.size ?? 0;
        await appendStore.publish(target, {
          version: STORAGE_TEXT_LAYOUT.version,
          offset,
          payload,
        });
        await syncStorageDirectory(path.dirname(target));
      });
  }
  return Object.freeze({
    recover(file) {
      return run(file, () => undefined);
    },
    async read(file, fallback = "") {
      try {
        await fsStat(path.dirname(file));
      } catch (error) {
        if (error.code === "ENOENT") return fallback;
        throw error;
      }
      return run(file, (target) => read(target, fallback));
    },
    write(file, content) {
      return run(file, (target) => writeDurableJsonFile(target, String(content)));
    },
    append(file, content) {
      return prepareAppend(file, content)();
    },
    prepareAppend,
    update(file, transform) {
      return run(file, async (target) => {
        const content = await transform(await read(target, ""));
        if (content === null) return false;
        if (typeof content !== "string") {
          throw new TypeError("Text transform must return a string or null");
        }
        await writeDurableJsonFile(target, content);
        return true;
      });
    },
  });
}
