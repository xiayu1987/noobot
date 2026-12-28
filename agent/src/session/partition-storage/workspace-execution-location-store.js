/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { EXECUTION_LOCATION_STORE } from "@noobot/session-protocol/execution-location-index";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  withRecordStore,
  StorageRecordMissing,
  StorageRecordCorrupt,
  StorageRecordCommitUncertain,
} from "@noobot/storage-engine/record-store";
import { isWorkspacePathSegment } from "@noobot/workspace-protocol";
import {
  assertExecutionPublicationSettled,
  createExecutionBatchPublisher,
  readExecutionPublication,
  recoverExecutionPublication,
} from "./partition-execution-publication.js";
import { planPartitionExecutionLocations } from "./partition-execution-location-index.js";

const lockErrors = {
  missingError: (cause) =>
    Object.assign(
      partitionJournalError("SESSION_STORAGE_CORRUPT", "Execution locator lock missing"),
      { cause },
    ),
  identityError: () =>
    partitionJournalError("SESSION_STORAGE_CORRUPT", "Execution locator lock identity changed"),
  busyError: () => partitionJournalError("SESSION_MUTATION_BUSY", "Execution locator is busy"),
};

export function executionLocationStoreRoot(base) {
  return path.join(base, EXECUTION_LOCATION_STORE.relativePath);
}

export async function withExecutionLocationStore(root, options, run) {
  const { initialize, writable } = options;
  const lock = {
    ...lockErrors,
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
  };
  try {
    return await withRecordStore(
      root,
      { lock, writable, initialize: initialize ? EXECUTION_LOCATION_STORE.collections : undefined },
      run,
    );
  } catch (cause) {
    if (cause instanceof StorageRecordMissing)
      throw Object.assign(
        partitionJournalError("SESSION_STORAGE_MISSING", "Execution locator is missing"),
        { cause },
      );
    if (cause instanceof StorageRecordCorrupt)
      throw Object.assign(
        partitionJournalError("SESSION_STORAGE_CORRUPT", "Execution locator is corrupt"),
        { cause },
      );
    if (cause instanceof StorageRecordCommitUncertain)
      throw Object.assign(
        partitionJournalError(
          "SESSION_COMMIT_UNCERTAIN",
          "Execution locator commit requires recovery",
        ),
        { cause },
      );
    throw cause;
  }
}

export async function withWorkspaceExecutionLocations(base, run) {
  const root = executionLocationStoreRoot(base);
  const withStore = (operation) => withExecutionLocationStore(root, { writable: true }, operation);
  for (;;) {
    const intent = await withStore(readExecutionPublication);
    if (intent === null)
      return withStore(async (store) => {
        await assertExecutionPublicationSettled(store);
        return run(store);
      });
    await recoverExecutionPublication({
      intent,
      workspaceDir: base,
      withStore,
      planLocationMutations: planPartitionExecutionLocations,
    });
  }
}

export async function createWorkspaceExecutionPublisher(workspaceRoot, sessionDir) {
  const [userId, ...directory] = path.relative(workspaceRoot, sessionDir).split(path.sep);
  if (!isWorkspacePathSegment(userId) || directory.length === 0)
    throw new TypeError("Execution publication requires a workspace-owned session");
  const base = path.join(workspaceRoot, userId);
  const recoverPendingPublication = () => withWorkspaceExecutionLocations(base, async () => {});
  await recoverPendingPublication();
  const publish = createExecutionBatchPublisher({
    workspaceDir: base,
    sessionDirectory: directory.join("/"),
    withStore: (run) =>
      withExecutionLocationStore(executionLocationStoreRoot(base), { writable: true }, run),
    planLocationMutations: planPartitionExecutionLocations,
  });
  return Object.assign(publish, { recoverPendingPublication });
}
