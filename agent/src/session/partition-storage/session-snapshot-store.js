/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createSnapshotStore } from "@noobot/storage-engine/snapshots";
import { createRetentionOwnership } from "@noobot/storage-engine/retention-ownership";
import { filePath as path } from "@noobot/path-resolver";
import { prepareDurableDirectory } from "@noobot/storage-engine/durable-directory";
import {
  PARTITION_JOURNAL_FRAME,
  PARTITION_JOURNAL_DIRECTORIES,
  PARTITION_SNAPSHOT_OWNERSHIP_DIRECTORY,
  PARTITION_JOURNAL_PUBLICATION_LOCK,
  PARTITION_SNAPSHOT_FORMAT,
  assertCurrentPartitionJournalPublication,
  capturePartitionJournalSnapshot,
  decodePartitionJournalControl,
  encodePartitionJournalControl,
  partitionJournalError,
  partitionSnapshotFailure,
  requirePartitionSnapshotRecord,
} from "@noobot/session-protocol/partition-journal";
import { sessionPageSnapshotError } from "@noobot/session-protocol/message-read-budget";
import { withJournalPublicationLock, withJournalRemovalLock } from "./journal-publication-lock.js";
import { discardJournalFileStage, replaceJournalFile } from "./journal-file-publication.js";
import { journalRetentionsDirectory, readJournalBytes, readJournalHead } from "./journal-io.js";

const snapshotErrors = Object.freeze({
  corrupt: "SESSION_STORAGE_CORRUPT",
  busy: "SESSION_MUTATION_BUSY",
  identity: "SESSION_STORAGE_IDENTITY",
  budget: "SESSION_SNAPSHOT_BUDGET",
  released: "SESSION_SNAPSHOT_RELEASED",
  inUse: "SESSION_SNAPSHOT_IN_USE",
});

const ownership = createRetentionOwnership({
  ownershipDirectory: (root) => path.join(root, PARTITION_SNAPSHOT_OWNERSHIP_DIRECTORY),
  retentionsDirectory: (root) => path.join(root, PARTITION_JOURNAL_DIRECTORIES.retentions),
  ownerFile: (slot) => `${slot}.lock`,
  retentionOwnerFile: (file) => (file.endsWith(".json") ? `${file.slice(0, -5)}.lock` : null),
  missingError: (cause) =>
    Object.assign(
      partitionJournalError("SESSION_STORAGE_CORRUPT", "Snapshot ownership lock is missing"),
      { cause },
    ),
  busyError: () =>
    partitionJournalError(
      "SESSION_MUTATION_BUSY",
      "Session deletion requires journal readers to drain",
    ),
});

export const {
  recoverSnapshotRetentions,
  drainJournalRetentions,
  withUnretainedJournal,
  acquireJournalSnapshot,
  withLockedJournalSnapshot,
  requireRetainedJournalSnapshotId,
  withJournalSnapshot,
  withCurrentJournalSnapshot,
  usingJournalSnapshot,
  releaseUnclaimedJournalSnapshot,
  retryUnclaimedSnapshotReleases,
  releaseJournalSnapshot,
} = createSnapshotStore({
  layout: {
    format: PARTITION_SNAPSHOT_FORMAT,
    publicationLock: PARTITION_JOURNAL_PUBLICATION_LOCK,
    controlBytes: () => PARTITION_JOURNAL_FRAME.controlBytes,
  },
  assertCurrentPublication: assertCurrentPartitionJournalPublication,
  captureSnapshot: capturePartitionJournalSnapshot,
  decodeControl: decodePartitionJournalControl,
  encodeControl: encodePartitionJournalControl,
  error: (kind, message) => {
    if (!Object.hasOwn(snapshotErrors, kind)) throw new TypeError("Unknown snapshot failure kind");
    return partitionJournalError(snapshotErrors[kind], message);
  },
  snapshotFailure: partitionSnapshotFailure,
  isAcquisitionFailure: (error) => error.code === "SESSION_SNAPSHOT_UNCERTAIN",
  requireSnapshotRecord: requirePartitionSnapshotRecord,
  sameIdentity: (left, right) => left?.sessionId === right.sessionId && left?.epoch === right.epoch,
  capacityError: () => sessionPageSnapshotError("capacity"),
  withPublicationLock: withJournalPublicationLock,
  withRemovalLock: withJournalRemovalLock,
  assertOwnersDrained: ownership.assertOwnersDrained,
  tryLockOwner: (journal, slot, options) => ownership.tryLockOwner(journal.root, slot, options),
  discardFileStage: discardJournalFileStage,
  replaceFile: replaceJournalFile,
  retentionsDirectory: journalRetentionsDirectory,
  prepareDirectory: prepareDurableDirectory,
  readBytes: readJournalBytes,
  readHead: readJournalHead,
});
