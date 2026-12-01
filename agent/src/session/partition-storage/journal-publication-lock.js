/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { filePath as path } from "@noobot/path-resolver";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { createStorageFileLock } from "@noobot/storage-engine/file-lock";
import { fsRm } from "@noobot/storage-engine/fs-adapter";

function publicationLock() {
  return createStorageFileLock({
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    missingError: (cause) =>
      Object.assign(
        partitionJournalError("SESSION_STORAGE_CORRUPT", "Journal publication lock is missing"),
        { cause },
      ),
    busyError: () =>
      partitionJournalError("SESSION_MUTATION_BUSY", "Journal publication lock is busy"),
    identityError: () =>
      partitionJournalError(
        "SESSION_STORAGE_CORRUPT",
        "Journal removal lock does not match publication lock",
      ),
  });
}

export function initializeJournalPublicationLock(directory, file) {
  return publicationLock().initialize(directory, file);
}
export function withJournalPublicationLock(file, operation) {
  return publicationLock().withLock(file, operation);
}

export function journalRemovalLockPath(sessionDir) {
  return path.join(path.dirname(sessionDir), `.journal-removal-${path.basename(sessionDir)}.lock`);
}

export async function removeJournalRemovalLock(sessionDir) {
  if (process.platform === "win32") await fsRm(journalRemovalLockPath(sessionDir), { force: true });
}

export async function withJournalRemovalLock(sessionDir, lockPath, operation) {
  return publicationLock().withRemovalLock(lockPath, journalRemovalLockPath(sessionDir), operation);
}
