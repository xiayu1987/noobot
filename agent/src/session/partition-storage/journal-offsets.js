/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { PARTITION_JOURNAL_FRAME } from "@noobot/session-protocol/partition-journal";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import {
  journalPartitionRuntime,
  journalPartitionPath,
  openCommittedJournalFile,
} from "./journal-io.js";
import { groupPartitionWrites } from "./journal-write-groups.js";

const { offsetBytes } = PARTITION_JOURNAL_FRAME;

export function journalOffsetsPath(root, partition) {
  return path.join(path.dirname(journalPartitionPath(root, partition)), "offsets.idx");
}

async function writePartitionOffsets(root, { previous, partition, writes, work }) {
  const extending = partition === previous.tail.partition && previous.partitionRecords > 0;
  const committedBytes = extending ? previous.partitionRecords * offsetBytes : 0;
  const file = journalOffsetsPath(root, partition);
  const bytes = journalPartitionRuntime.encodeOffsets(
    writes.map(({ receipt }) => receipt.cursor.offset),
    offsetBytes,
  );
  return journalPartitionRuntime.append(file, {
    extending,
    committedBytes,
    buffers: [{ bytes, offset: committedBytes }],
    work,
    description: "index",
  });
}

export async function writeJournalOffsets(root, previous, writes, work) {
  for (const [partition, group] of groupPartitionWrites(writes))
    await writePartitionOffsets(root, { previous, partition, writes: group, work });
}

export function openJournalOffsetFile(root, partition) {
  return openCommittedJournalFile(journalOffsetsPath(root, partition), "index");
}

async function withJournalOffsetFile(root, partition, operation) {
  const handle = await openJournalOffsetFile(root, partition);
  return withStorageCleanup(
    () => operation(handle),
    () => handle.close(),
  );
}

export async function readJournalOffsets({
  root,
  entry,
  sequence,
  count,
  work,
  readBudget,
  withOffsetFile = withJournalOffsetFile,
}) {
  const ordinal = sequence - entry.firstSequence;
  return journalPartitionRuntime.readOffsets({
    ordinal,
    count,
    records: entry.lastSequence - entry.firstSequence + 1,
    committedBytes: entry.committedBytes,
    offsetBytes,
    work,
    readBudget,
    withFile: (operation) => withOffsetFile(root, entry.partition, operation),
  });
}

export async function readJournalOffset(options) {
  const [offset] = await readJournalOffsets({ ...options, count: 1 });
  return offset;
}
