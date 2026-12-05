/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { FileReaders } from "@noobot/storage-engine/file-readers";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import {
  partitionJournalError,
  requireCapturedPartitionJournalSnapshot,
  requirePartitionJournalReference,
} from "@noobot/session-protocol/partition-journal";
import { findSequencePartition, readPartitionEntry } from "./journal-directory.js";
import { journalOffsetsPath, openJournalOffsetFile, readJournalOffset } from "./journal-offsets.js";
import {
  CommittedJournalDamage,
  journalPartitionPath,
  openCommittedJournalFile,
  readJournalCollectionFrame,
  readJournalFrame,
  readJournalFrameSlots,
} from "./journal-io.js";

const recordReaders = new AsyncLocalStorage();

function activeRecordReader(root, head) {
  const reader = recordReaders.getStore();
  return reader && !reader.closed && reader.root === root && reader.head === head ? reader : null;
}

export function withJournalRecordReader(root, head, operation) {
  if (activeRecordReader(root, head) !== null) return operation();
  const reader = {
    root,
    head,
    files: new FileReaders(QUANTITY_THRESHOLDS.partitionStorage.retainedReadFiles),
    frames: new Map(),
    closed: false,
  };
  return withStorageCleanup(
    () => recordReaders.run(reader, operation),
    async () => {
      reader.closed = true;
      await reader.files.close();
    },
  );
}

export function withJournalCatalogFile({ root, head, file }, operation) {
  const reader = activeRecordReader(root, head);
  if (reader === null)
    return withJournalRecordReader(root, head, () =>
      withJournalCatalogFile({ root, head, file }, operation),
    );
  return reader.files.read(
    file,
    () => openCommittedJournalFile(file, "entity directory segment"),
    operation,
  );
}

async function openRecordBody(file, work) {
  const handle = await openCommittedJournalFile(file, "body");
  work.partitionOpens += 1;
  return handle;
}

export async function readJournalRecord(options) {
  return readReferencedRecord(options);
}

export async function readJournalRecordSlots(options) {
  const { head } = options;
  if (head.publication !== "collections")
    throw partitionJournalError(
      "SESSION_PUBLICATION_CONTRACT",
      "Slots require a collection journal",
    );
  return readReferencedRecord(options);
}

async function readReferencedRecord(options) {
  const { root, head, reference, work, readBudget, slots } = options;
  requireCapturedPartitionJournalSnapshot(head);
  requirePartitionJournalReference(reference, head);
  if (activeRecordReader(root, head) === null)
    return withJournalRecordReader(root, head, () => readReferencedRecord(options));
  const { partition, sequence } = reference;
  const cached = slots
    ? await readQueryFrame({ root, head, partition, sequence, work, readBudget })
    : null;
  const entry =
    cached?.entry ?? (await readPartitionEntry({ root, head, partition, work, readBudget }));
  const record = await readRecordInPartition({
    root,
    head,
    entry,
    sequence,
    work,
    readBudget,
    slots,
    cached,
  });
  if (!slots) return record;
  return record.slotRecords;
}

async function readQueryFrame(options) {
  const { root, head, partition, sequence, work, readBudget } = options;
  const frames = activeRecordReader(root, head).frames;
  const key = JSON.stringify([root, partition, sequence]);
  let pending = frames.get(key);
  if (pending === undefined) {
    pending = withJournalRecordReader(root, head, async () => {
      const entry = await readPartitionEntry({ root, head, partition, work, readBudget });
      const files = activeRecordReader(root, head).files;
      const offset = await readJournalOffset({
        root,
        entry,
        sequence,
        work,
        readBudget,
        withOffsetFile: (journalRoot, partitionId, operation) =>
          files.read(
            journalOffsetsPath(journalRoot, partitionId),
            () => openJournalOffsetFile(journalRoot, partitionId),
            operation,
          ),
      });
      const frame = await files.read(
        journalPartitionPath(root, partition),
        () => openRecordBody(journalPartitionPath(root, partition), work),
        (handle) =>
          readJournalCollectionFrame(handle, {
            offset,
            end: entry.committedBytes,
            limits: head.limits,
            work,
            readBudget,
            remainingBytes: head.limits.transactionBytes,
          }),
      );
      if (frame === null)
        throw partitionJournalError(
          "SESSION_QUERY_BUDGET",
          "Query exceeds journal frame byte budget",
        );
      if (
        (offset + frame.frameBytes === entry.committedBytes) !==
        (sequence === entry.lastSequence)
      )
        throw new CommittedJournalDamage("Record disagrees with partition boundary");
      return { entry, offset, frame };
    });
    frames.set(key, pending);
    if (frames.size > head.limits.pageRecords) frames.delete(frames.keys().next().value);
  }
  try {
    return await pending;
  } catch (error) {
    if (frames.get(key) === pending) frames.delete(key);
    throw error;
  }
}

export async function readJournalSequenceRecord({ root, head, sequence, work }) {
  const entry = await findSequencePartition(root, head, sequence, work);
  return readRecordInPartition({ root, head, entry, sequence, work });
}

async function readRecordInPartition({
  root,
  head,
  entry,
  sequence,
  work,
  readBudget,
  slots,
  cached,
}) {
  const scoped = activeRecordReader(root, head);
  if (scoped === null)
    return withJournalRecordReader(root, head, () =>
      readRecordInPartition({ root, head, entry, sequence, work, readBudget, slots, cached }),
    );
  return readPartitionRecord(
    { root, head, entry, sequence, work, readBudget, slots, cached },
    scoped.files,
  );
}

async function readPartitionRecord(
  { root, head, entry, sequence, work, readBudget, slots, cached },
  files,
) {
  const { partition } = entry;
  const offset =
    cached?.offset ??
    (await readJournalOffset({
      root,
      entry,
      sequence,
      work,
      readBudget,
      withOffsetFile: (journalRoot, partitionId, operation) => {
        return files.read(
          journalOffsetsPath(journalRoot, partitionId),
          () => openJournalOffsetFile(journalRoot, partitionId),
          operation,
        );
      },
    }));
  const file = journalPartitionPath(root, partition);
  return files.read(
    file,
    () => openRecordBody(file, work),
    async (handle) => {
      const end = entry.committedBytes;
      const range = {
        offset,
        end,
        limits: head.limits,
        work,
        remainingBytes: head.limits.transactionBytes,
        readBudget,
      };
      const record = slots
        ? await readJournalFrameSlots(handle, {
            range,
            position: { epoch: head.epoch, sequence },
            slots,
            validatedFrame: cached?.frame,
          })
        : await readJournalFrame(handle, { ...range, publication: head.publication });
      if (record === null)
        throw partitionJournalError(
          "SESSION_QUERY_BUDGET",
          "Query exceeds journal frame byte budget",
        );
      if (!slots && (record.request.epoch !== head.epoch || record.request.sequence !== sequence))
        throw new CommittedJournalDamage("Record handle identity mismatch");
      if ((offset + record.bytes === end) !== (sequence === entry.lastSequence))
        throw new CommittedJournalDamage("Record disagrees with partition boundary");
      if (slots) return { ...record, offset };
      return {
        ...record,
        cursor: { partition, offset, sequence: sequence - 1 },
        end: { partition, offset: offset + record.bytes, sequence },
      };
    },
  );
}
