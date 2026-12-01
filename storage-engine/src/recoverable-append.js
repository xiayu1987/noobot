/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import {
  requireRecoverableAppend,
  requireStorageAppendIntent,
  requireStoragePublicationIndexes,
} from "@noobot/storage-protocol";
import { fsOpen, fsWriteFile, fsRename, fsUnlink } from "./fs-adapter.js";
import { withStorageCleanup } from "./durable-file.js";
import { syncBatchedStorageDirectory } from "./directory-sync.js";

async function withHandle(file, flags, operation) {
  const handle = await fsOpen(file, flags);
  return withStorageCleanup(
    () => operation(handle),
    () => handle.close(),
  );
}

async function settleOperations(operations) {
  const results = await Promise.allSettled(operations);
  const errors = results.filter(({ status }) => status === "rejected").map(({ reason }) => reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, "Append publication failed");
}

async function completeBytes(handle, { offset, payload }) {
  const bytes = Buffer.from(payload, "utf8");
  const stat = await handle.stat();
  if (stat.size < offset || stat.size > offset + bytes.length)
    throw new Error("Append output is outside its pending write boundary");
  const present = Buffer.alloc(stat.size - offset);
  let position = 0;
  while (position < present.length) {
    const { bytesRead } = await handle.read(
      present,
      position,
      present.length - position,
      offset + position,
    );
    if (!bytesRead) throw new Error("Append output ended inside pending bytes");
    position += bytesRead;
  }
  if (!present.equals(bytes.subarray(0, present.length)))
    throw new Error("Append output differs from its durable intent");
  if (present.length < bytes.length) await handle.writeFile(bytes.subarray(present.length));
  await handle.sync();
}

export function createRecoverableAppendStore(contract) {
  const { pendingFile, encode, decode, describeIntent, unconfirmedPublications, maxRecordBytes } =
    requireRecoverableAppend(contract);
  async function readRecord(file) {
    let handle;
    try {
      handle = await fsOpen(file, "r");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    return withStorageCleanup(
      async () => {
        if ((await handle.stat()).size > maxRecordBytes())
          throw new RangeError("Append record exceeds its byte budget");
        return decode(await handle.readFile());
      },
      () => handle.close(),
    );
  }
  const describe = (intent) => requireStorageAppendIntent(describeIntent(intent));
  const prepare = (publication) =>
    fsWriteFile(`${publication.file}.tmp`, publication.bytes, { flush: true });
  const install = (publication) => fsRename(`${publication.file}.tmp`, publication.file);
  function syncAppendDirectories(file) {
    const directories = new Set([path.dirname(file), path.dirname(pendingFile(file))]);
    return settleOperations([...directories].map(syncBatchedStorageDirectory));
  }

  async function complete(file, intent, publications, write) {
    if (publications.length || intent.publications.length === 0) {
      await settleOperations([write(), ...publications.map(prepare)]);
      await settleOperations(publications.map(install));
    }
    const directories = new Set(intent.publications.map(({ file }) => path.dirname(file)));
    await settleOperations([...directories].map(syncBatchedStorageDirectory));
    await fsUnlink(pendingFile(file));
  }

  async function publish(file, value) {
    const intent = describe(value);
    await withHandle(file, "a+", async (handle) => {
      const pending = { file: pendingFile(file), bytes: encode(value) };
      await prepare(pending);
      await install(pending);
      await syncAppendDirectories(file);
      await complete(file, intent, intent.publications, () => completeBytes(handle, intent));
    });
  }
  async function recover(file) {
    const value = await readRecord(pendingFile(file));
    if (value === null) return false;
    const intent = describe(value);
    const indexes = requireStoragePublicationIndexes(
      await unconfirmedPublications(value, readRecord),
      intent.publications.length,
    );
    await complete(
      file,
      intent,
      indexes.map((index) => intent.publications[index]),
      () =>
        withHandle(file, "a+", async (handle) => {
          await syncAppendDirectories(file);
          await completeBytes(handle, intent);
        }),
    );
    return true;
  }
  return Object.freeze({ readRecord, publish, recover });
}
