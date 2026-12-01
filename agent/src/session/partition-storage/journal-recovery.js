/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import {
  PARTITION_JOURNAL_FRAME,
  partitionEntityUnpublishedSegmentBudget,
} from "@noobot/session-protocol/partition-journal";
import { discardStorageDirectoryRange } from "@noobot/storage-engine/recovery-cleanup";
import {
  journalCatalogDirectory,
  journalPartitionPath,
  journalPartitionRuntime,
  restoreDurableTail,
} from "./journal-io.js";
import { journalOffsetsPath } from "./journal-offsets.js";
import { entityDirectoryPath } from "./entity-directory-io.js";
import { discardJournalFileStage } from "./journal-file-publication.js";
import { journalDirectoryPath } from "./journal-directory.js";

async function discardEntityDirectorySuffix(root, head) {
  const { segment, offset } = head.entityDirectory;
  await restoreDurableTail(entityDirectoryPath(root, segment), offset, "entity directory segment");

  const first = segment + (offset > 0 ? 1 : 0);
  const end = segment + partitionEntityUnpublishedSegmentBudget(head) + 1;
  await journalPartitionRuntime.discardSegmentSuffix({
    first,
    end,
    filePath: (next) => entityDirectoryPath(root, next),
    directory: journalCatalogDirectory(root),
    description: "entity directory",
  });
}

export async function restorePublishedPartitionTail(root, head) {
  await restoreDurableTail(
    journalPartitionPath(root, head.tail.partition),
    head.tail.offset,
    "body",
  );
  await restoreDurableTail(
    journalOffsetsPath(root, head.tail.partition),
    head.partitionRecords * PARTITION_JOURNAL_FRAME.offsetBytes,
    "index",
  );
}

export async function discardUnpublishedSuffix(root, head) {
  await discardEntityDirectorySuffix(root, head);
  await restorePublishedPartitionTail(root, head);
  if (head.tail.offset > 0)
    await discardJournalFileStage(journalDirectoryPath(root, head.tail.partition));
  const first = head.tail.offset === 0 ? 0 : 1;
  const last = Math.min(
    head.limits.batchRecords,
    head.limits.quotaPartitions - head.tail.partition - 1,
  );
  await discardStorageDirectoryRange({
    first,
    end: Math.max(first, last + 1),
    directoryPath: (ahead) => path.dirname(journalPartitionPath(root, head.tail.partition + ahead)),
  });
}
