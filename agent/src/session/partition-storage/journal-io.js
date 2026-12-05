/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { createJournalTransport } from "@noobot/storage-engine/journal-transport";
import { createPartitionRuntime } from "@noobot/storage-engine/partition-runtime";
import { ByteCache } from "@noobot/storage-engine/byte-cache";
import {
  PARTITION_COLLECTION_FRAME,
  PARTITION_JOURNAL_DIRECTORIES,
  PARTITION_JOURNAL_FRAME,
  PARTITION_JOURNAL_HEAD_FILE,
  PARTITION_JOURNAL_PUBLICATION_LOCK,
  decodePartitionCollectionFrameSlot,
  decodePartitionJournalFrameRequest,
  decodePartitionJournalHead,
  encodePartitionJournalControl,
  partitionCollectionFrameBodyStart,
  partitionCollectionSlotOffset,
  partitionJournalBodyDigest,
  partitionJournalError,
  partitionJournalPathParts,
  requirePartitionJournalHead,
  requirePartitionCollectionFrameSlot,
} from "@noobot/session-protocol/partition-journal";
import {
  requirePartitionMutationIdentity,
  requirePartitionTransaction,
} from "@noobot/session-protocol/partition-transaction";
import { fsLstat, fsOpen } from "@noobot/storage-engine/fs-adapter";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import {
  discardJournalFileStage,
  installJournalFile,
  replaceJournalFile,
} from "./journal-file-publication.js";
import {
  initializeJournalPublicationLock,
  withJournalPublicationLock,
} from "./journal-publication-lock.js";

export function journalHeadPath(root) {
  return path.join(root, PARTITION_JOURNAL_HEAD_FILE);
}

const { headerBytes, trailer } = PARTITION_JOURNAL_FRAME;

export class CommittedJournalDamage extends Error {
  constructor(message, options) {
    super(message, options);
    this.code = "SESSION_STORAGE_CORRUPT";
  }
}

const transport = createJournalTransport({
  frame: PARTITION_JOURNAL_FRAME,
  bodyDigest: partitionJournalBodyDigest,
  corruptionError: (message, options) => new CommittedJournalDamage(message, options),
});
export const journalPartitionRuntime = createPartitionRuntime({
  ...transport,
  corruptionError: (message) => new CommittedJournalDamage(message),
  observeAppend(phase, description, work) {
    if (description !== "body") return;
    if (phase === "opened") work.partitionOpens += 1;
    if (phase === "synced") work.dataSyncs += 1;
  },
});
export const {
  encodeFrame: encodeJournalFrame,
  openCommittedFile: openCommittedJournalFile,
  readBytes: readJournalBytes,
  clampTail: clampJournalTail,
  restoreDurableTail,
} = transport;
const { decodeFrameHeader: decodeJournalFrameHeader, readFramePrefix: readJournalFramePrefix } =
  transport;

function journalPartitionsDirectory(root) {
  return path.join(root, PARTITION_JOURNAL_DIRECTORIES.partitions);
}

export function journalCatalogDirectory(root) {
  return path.join(root, PARTITION_JOURNAL_DIRECTORIES.catalog);
}

export function journalRetentionsDirectory(root) {
  return path.join(root, PARTITION_JOURNAL_DIRECTORIES.retentions);
}

export function journalPartitionPath(root, partition) {
  return path.join(
    journalPartitionsDirectory(root),
    ...partitionJournalPathParts(partition),
    "records.log",
  );
}

export async function readJournalFrame(handle, { publication, ...range }) {
  const frame = await transport.readFrame(handle, range);
  if (frame === null) return null;
  const { body, digest, bytes } = frame;
  let request;
  try {
    request = decodePartitionJournalFrameRequest(body, publication);
    if (publication === "collections")
      requirePartitionTransaction(request.payload, request.sequence);
  } catch (cause) {
    throw new CommittedJournalDamage("Invalid committed journal request", { cause });
  }
  return { request, digest, bytes };
}

function decodeSlotEntries(table, { layout, length, previousEnd }) {
  const { slotBytes } = PARTITION_COLLECTION_FRAME;
  const entries = [];
  for (let index = 0; index < table.length / slotBytes; index += 1) {
    const entry = decodeCommittedSlot("Invalid journal slot table", () =>
      requirePartitionCollectionFrameSlot(
        table.subarray(index * slotBytes, (index + 1) * slotBytes),
        layout.envelopeStart,
        length,
      ),
    );
    if (index === 0 ? entry.offset < previousEnd : entry.offset !== previousEnd)
      throw new CommittedJournalDamage("Invalid journal slot order");
    previousEnd = entry.offset + entry.length;
    entries.push(entry);
  }
  return { entries, previousEnd };
}

function decodeCommittedSlot(message, decode) {
  try {
    return decode();
  } catch (cause) {
    throw new CommittedJournalDamage(message, { cause });
  }
}

function decodeSlotRecords(body, { entries, offset, firstSlot, position, layout }, records) {
  for (const [index, entry] of entries.entries()) {
    const slot = firstSlot + index;
    const first = entry.offset - offset;
    const mutation = decodeCommittedSlot("Invalid committed journal mutation", () => {
      const decoded = decodePartitionCollectionFrameSlot({
        bytes: body.subarray(first, first + entry.length),
        request: position,
        layout,
        slot,
        position: entry,
      });
      requirePartitionMutationIdentity(decoded, position.sequence);
      return decoded;
    });
    records.set(slot, { mutation, encodedBytes: entry.length });
  }
}

export async function readJournalCollectionFrame(handle, range) {
  const { countBytes } = PARTITION_COLLECTION_FRAME;
  range.readBudget?.consume(headerBytes + countBytes + trailer.length);
  const prefix = await readJournalFramePrefix(
    handle,
    { ...range, readBudget: undefined },
    headerBytes + countBytes,
  );
  if (prefix === null) return null;
  const header = decodeJournalFrameHeader(prefix, range);
  if (header === null) return null;
  const { length, frameBytes } = header;
  const footer = await readJournalBytes(handle, {
    length: trailer.length,
    offset: range.offset + headerBytes + length,
    work: range.work,
  });
  if (footer.toString("latin1") !== trailer || length < countBytes)
    throw new CommittedJournalDamage("Invalid journal collection boundary");
  const layout = decodeCommittedSlot("Invalid journal collection layout", () =>
    partitionCollectionFrameBodyStart(prefix.subarray(headerBytes), length),
  );
  return { length, frameBytes, layout, slotTables: new ByteCache(range.limits.transactionBytes) };
}

export async function readJournalFrameSlots(handle, { range, position, slots, validatedFrame }) {
  const read = (bytes, offset) =>
    readJournalBytes(handle, {
      length: bytes,
      offset: range.offset + headerBytes + offset,
      work: range.work,
      readBudget: range.readBudget,
    });
  const { slotBytes } = PARTITION_COLLECTION_FRAME;
  const frame = validatedFrame ?? (await readJournalCollectionFrame(handle, range));
  if (frame === null) return null;
  const { length, frameBytes, layout } = frame;
  const selected = [...new Set(slots)].sort((a, b) => a - b);
  for (const slot of selected) {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= layout.count)
      throw partitionJournalError(
        "SESSION_STORAGE_IDENTITY",
        "Entity reference slot exceeds transaction",
      );
  }
  const slotRecords = new Map();
  let previousEnd = layout.envelopeStart;
  for (let start = 0; start < selected.length;) {
    let end = start + 1;
    while (end < selected.length && selected[end] === selected[end - 1] + 1) end += 1;
    const firstSlot = selected[start];
    const tableKey = `${firstSlot}:${end - start}`;
    let table = frame.slotTables.get(tableKey);
    if (table === undefined) {
      table = await read((end - start) * slotBytes, partitionCollectionSlotOffset(firstSlot));
      frame.slotTables.set(tableKey, table, table.length);
    }
    const decoded = decodeSlotEntries(table, { layout, length, previousEnd });
    const { entries } = decoded;
    previousEnd = decoded.previousEnd;
    const offset = entries[0].offset;
    const body = await read(previousEnd - offset, offset);
    decodeSlotRecords(body, { entries, offset, firstSlot, position, layout }, slotRecords);
    frame.slotTables.delete(tableKey);
    start = end;
  }
  return { bytes: frameBytes, slotRecords, frame };
}

export async function readJournalHead(root, work, decode = decodePartitionJournalHead) {
  const handle = await fsOpen(journalHeadPath(root), "r");
  return withStorageCleanup(
    async () => {
      const { size } = await handle.stat();
      if (size > PARTITION_JOURNAL_FRAME.controlBytes)
        throw new CommittedJournalDamage("Journal control file exceeds its bound");
      const bytes = await readJournalBytes(handle, { length: size, offset: 0, work });
      try {
        return decode(bytes);
      } catch (cause) {
        if (cause.code !== "SESSION_STORAGE_CORRUPT") throw cause;
        throw new CommittedJournalDamage("Invalid journal control record", { cause });
      }
    },
    () => handle.close(),
  );
}

async function writeJournalHead(root, head, work, install) {
  requirePartitionJournalHead(head);
  const bytes = Buffer.from(encodePartitionJournalControl(head));
  if (bytes.length > PARTITION_JOURNAL_FRAME.controlBytes)
    throw new RangeError("Journal control file exceeds its protocol budget");
  await install(journalHeadPath(root), bytes);
  work.controlWriteBytes += bytes.length;
  work.publications += 1;
}

async function journalPathExists(file) {
  try {
    await fsLstat(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function initializeJournalHead(root, head, work) {
  const current = journalHeadPath(root);
  await validateEmptyJournal(root, current);
  const lock = path.join(root, PARTITION_JOURNAL_PUBLICATION_LOCK);
  await initializeJournalPublicationLock(root, lock);
  return withJournalPublicationLock(lock, async () => {
    await validateEmptyJournal(root, current);
    await discardJournalFileStage(current);
    return writeJournalHead(root, head, work, installJournalFile);
  });
}

async function validateEmptyJournal(root, current) {
  if (await journalPathExists(current))
    throw partitionJournalError("EEXIST", "Journal CURRENT already exists");
  for (const directory of [
    journalPartitionsDirectory,
    journalCatalogDirectory,
    journalRetentionsDirectory,
  ]) {
    if (!(await journalPathExists(directory(root)))) continue;

    if (await journalPathExists(current))
      throw partitionJournalError("EEXIST", "Journal CURRENT already exists");
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Journal has storage without CURRENT");
  }
}

export function discardUnpublishedJournalHead(root) {
  return discardJournalFileStage(journalHeadPath(root));
}

export function publishJournalHead(journal, head, prepare) {
  return writeJournalHead(journal.root, head, journal.work, (file, bytes) =>
    replaceJournalFile(file, bytes, {
      prepare,
      beforeRename() {
        if (journal.failure) throw journal.failure;
      },
    }),
  );
}
