/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { hash } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import {
  STORAGE_RECORD_STORE,
  requireStorageRecordHead,
  requireStorageRecordEntry,
  requireStorageRecordKey,
  requireStorageRecordMutations,
  requireStorageRecordIntent,
} from "@noobot/storage-protocol";
import { fsReadFile, fsReaddir, fsRm, fsOpen } from "./fs-adapter.js";
import {
  ensureDurableStorageDirectory,
  writeDurableJsonFile,
  syncStorageDirectory,
  withStorageCleanup,
  recoverDurableJsonPublication,
} from "./durable-file.js";
import { withStorageTargetLocks } from "./file-lock.js";

export class StorageRecordConflict extends Error {}
export class StorageRecordCommitUncertain extends Error {}
export class StorageRecordMissing extends Error {}
export class StorageRecordCorrupt extends Error {}

async function optionalRecord(file, validate) {
  let bytes;
  try {
    bytes = await fsReadFile(file, "utf8");
  } catch (cause) {
    if (cause.code === "ENOENT") return undefined;
    throw cause;
  }
  let raw;
  try {
    raw = JSON.parse(bytes);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;
    throw new StorageRecordCorrupt(`Invalid record store JSON: ${file}`, { cause });
  }
  try {
    return validate(raw);
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    throw new StorageRecordCorrupt(`Invalid record store data: ${file}`, { cause });
  }
}

export function storageRecordPath(root, collection, key) {
  requireStorageRecordKey(collection, key);
  return path.join(root, collection, `${hash("sha256", key)}.json`);
}

async function readEntry(root, collection, key) {
  const entry = await optionalRecord(
    storageRecordPath(root, collection, key),
    requireStorageRecordEntry,
  );
  if (entry === undefined) return null;
  if (entry.collection !== collection || entry.key !== key)
    throw new StorageRecordCorrupt("Record store identity mismatch");
  return entry;
}

async function applyIntent(root, intent) {
  const directories = new Set();
  for (const { collection, key, entry } of intent.entries) {
    const file = storageRecordPath(root, collection, key);
    if (entry === null) await fsRm(file, { force: true });
    else {
      const handle = await fsOpen(file, "w", 0o600);
      await withStorageCleanup(
        async () => {
          await handle.writeFile(JSON.stringify(entry));
          await handle.sync();
        },
        () => handle.close(),
      );
    }
    directories.add(path.dirname(file));
  }
  for (const directory of directories) await syncStorageDirectory(directory);
  await writeDurableJsonFile(
    path.join(root, STORAGE_RECORD_STORE.head),
    JSON.stringify(intent.head),
    0o600,
  );
  await fsRm(path.join(root, STORAGE_RECORD_STORE.intent));
  await syncStorageDirectory(root);
}

async function recover(root, head) {
  const intent = await optionalRecord(
    path.join(root, STORAGE_RECORD_STORE.intent),
    requireStorageRecordIntent,
  );
  if (intent === undefined) return head;
  if (
    ![intent.previousSequence, intent.head.sequence].includes(head.sequence) ||
    JSON.stringify(head.collections) !== JSON.stringify(intent.head.collections)
  )
    throw new StorageRecordCorrupt("Record store recovery sequence mismatch");
  await recoverDurableJsonPublication(path.join(root, STORAGE_RECORD_STORE.head));
  await applyIntent(root, intent);
  return intent.head;
}

async function initializeRecordStore(root, collections) {
  const head = requireStorageRecordHead({
    version: STORAGE_RECORD_STORE.version,
    sequence: 0,
    collections,
  });
  await ensureDurableStorageDirectory(root);
  const names = await fsReaddir(root);
  if (names.includes(STORAGE_RECORD_STORE.head))
    throw new StorageRecordConflict("Record store is already initialized");
  if (names.some((name) => !head.collections.includes(name)))
    throw new StorageRecordCorrupt("Record store initialization requires an empty root");
  for (const name of names) {
    if ((await fsReaddir(path.join(root, name))).length)
      throw new StorageRecordCorrupt("Record store head missing with existing collection data");
  }
  for (const collection of head.collections)
    await ensureDurableStorageDirectory(path.join(root, collection));
  await writeDurableJsonFile(
    path.join(root, STORAGE_RECORD_STORE.head),
    JSON.stringify(head),
    0o600,
  );
}

export function withRecordStore(root, { lock, initialize, writable }, run) {
  return withStorageTargetLocks([root], lock, async () => {
    const headFile = path.join(root, STORAGE_RECORD_STORE.head);
    if (initialize !== undefined) await initializeRecordStore(root, initialize);
    const storedHead = await optionalRecord(headFile, requireStorageRecordHead);
    if (storedHead === undefined)
      throw new StorageRecordMissing(`Record store head missing: ${headFile}`);
    let head = await recover(root, storedHead);
    let failed = false;
    const assertActive = () => {
      if (failed) throw new Error("Record store transaction requires recovery");
    };
    const assertCollection = (collection, key) => {
      assertActive();
      requireStorageRecordKey(collection, key);
      if (!head.collections.includes(collection)) throw new TypeError("Unknown record collection");
    };
    const store = {
      async get(collection, key) {
        assertCollection(collection, key);
        return (await readEntry(root, collection, key))?.value ?? null;
      },
      async entries(collection) {
        assertCollection(collection, "key");
        const entries = [];
        for (const name of await fsReaddir(path.join(root, collection))) {
          if (!/^[a-f0-9]{64}\.json$/.test(name))
            throw new StorageRecordCorrupt("Unexpected record store file");
          const entry = await optionalRecord(
            path.join(root, collection, name),
            requireStorageRecordEntry,
          );
          if (entry === undefined)
            throw new StorageRecordCorrupt("Record store entry disappeared while locked");
          if (
            entry.collection !== collection ||
            path.basename(storageRecordPath(root, collection, entry.key)) !== name
          )
            throw new StorageRecordCorrupt("Record store entry identity mismatch");
          entries.push(entry);
        }
        entries.sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1]);
        return entries.map(({ key, value }) => [key, value]);
      },
      async commit(mutations) {
        assertActive();
        if (!writable) throw new Error("Record store is read only");
        requireStorageRecordMutations(mutations, head.collections);
        const nextHead = requireStorageRecordHead({ ...head, sequence: head.sequence + 1 });
        const entries = [];
        for (const [index, { collection, key, type, value }] of mutations.entries()) {
          const before = await readEntry(root, collection, key);
          if ((type === "insert") !== (before === null))
            throw new StorageRecordConflict(`Record store ${type} conflict: ${collection}/${key}`);
          entries.push({
            collection,
            key,
            entry:
              type === "delete"
                ? null
                : {
                    collection,
                    key,
                    position: before?.position ?? [nextHead.sequence, index],
                    value,
                  },
          });
        }
        const intent = requireStorageRecordIntent({
          previousSequence: head.sequence,
          head: nextHead,
          entries,
        });
        const intentFile = path.join(root, STORAGE_RECORD_STORE.intent);
        try {
          await recoverDurableJsonPublication(intentFile);
          await writeDurableJsonFile(intentFile, JSON.stringify(intent), 0o600);
          await applyIntent(root, intent);
        } catch (cause) {
          failed = true;
          throw new StorageRecordCommitUncertain("Record store commit requires recovery", {
            cause,
          });
        }
        head = nextHead;
      },
    };
    let accepting = true;
    let tail = Promise.resolve();
    const schedule =
      (operation) =>
      (...args) => {
        if (!accepting) return Promise.reject(new Error("Record store scope is closed"));
        const previous = tail;
        const released = Promise.withResolvers();
        tail = previous.then(() => released.promise);
        return previous.then(() => operation(...args)).finally(() => released.resolve());
      };
    const scoped = Object.fromEntries(
      Object.entries(store).map(([name, operation]) => [name, schedule(operation)]),
    );
    try {
      return await run(scoped);
    } finally {
      accepting = false;
      await tail;
    }
  });
}
