/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";
import {
  FILE_MUTATION_ERROR_CODE,
  createFileMutationError,
  describeFileMutationFailure,
} from "@noobot/file-mutation-protocol";
import {
  fileMutationRecoveryFile,
  assertFileMutationRecoveryScope,
} from "@noobot/file-mutation-protocol/recovery-node";
import { ensureDurableStorageDirectory } from "@noobot/storage-engine/durable-file";
import {
  commitStorageReplacement,
  readStorageReplacementIntent,
  recoverStorageReplacement,
  stageStorageReplacementBytes,
  StorageReplacementConflict,
  StorageReplacementFailure,
} from "@noobot/storage-engine/recoverable-replacement";

import { canonicalFilePath } from "./file-mutation-state.js";
import { resolveSessionGeneratedRecoveryRoot } from "../../session/session-generated-data.js";

async function recoveryRecordRoot(intent, { mutationRoot, sessionScope }) {
  const currentRoot = await canonicalFilePath(mutationRoot);
  if (path.dirname(intent.recordFile) === currentRoot) return currentRoot;
  const trustedRoot = await resolveSessionGeneratedRecoveryRoot(
    sessionScope,
    path.dirname(intent.recordFile),
    "fileMutations",
  );
  return canonicalFilePath(trustedRoot);
}

async function assertRecoveryRecordFile(file) {
  let stats;
  try {
    stats = await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (!stats.isFile() || stats.nlink !== 1)
    throw new TypeError("Recovery record must be a regular file with one link");
}

export async function recoverFileMutationTarget(file, scope) {
  const intentFile = fileMutationRecoveryFile(file);
  let intent;
  try {
    intent = await readStorageReplacementIntent(intentFile);
  } catch (cause) {
    throw createFileMutationError(
      FILE_MUTATION_ERROR_CODE.COMMIT_FAILED,
      "file mutation commit failed: recovery intent could not be read",
      { cause },
    );
  }
  if (intent === null) return;
  const recordRoot = await recoveryRecordRoot(intent, scope);
  assertFileMutationRecoveryScope(file, intent, recordRoot);
  await assertRecoveryRecordFile(intent.recordFile);
  try {
    await recoverStorageReplacement(intentFile, intent);
  } catch (cause) {
    if (!(cause instanceof StorageReplacementConflict)) throw cause;
    throw createFileMutationError(FILE_MUTATION_ERROR_CODE.CONFLICT, cause.message, { cause });
  }
}

export async function publishFileMutation({
  root,
  id,
  filePath,
  before,
  after,
  previousRecord,
  record,
  stageBytes,
}) {
  root = path.resolve(root);
  await ensureDurableStorageDirectory(root);
  root = await canonicalFilePath(root);
  await ensureDurableStorageDirectory(path.dirname(filePath));
  try {
    await commitStorageReplacement({
      intentFile: fileMutationRecoveryFile(filePath),
      target: path.resolve(filePath),
      stage: path.join(path.dirname(path.resolve(filePath)), `.noobot-mutation-${randomUUID()}`),
      recordFile: path.join(root, `${id}.json`),
      before,
      after,
      previousRecord: previousRecord === null ? null : Buffer.from(JSON.stringify(previousRecord)),
      record: record === null ? null : Buffer.from(JSON.stringify(record)),
      stageBytes,
    });
  } catch (error) {
    if (error instanceof StorageReplacementConflict)
      throw createFileMutationError(FILE_MUTATION_ERROR_CODE.CONFLICT, error.message, {
        cause: error,
      });
    if (!(error instanceof StorageReplacementFailure)) throw error;
    const failedRecovery = error.recoveryError !== undefined;
    throw createFileMutationError(
      failedRecovery
        ? FILE_MUTATION_ERROR_CODE.COMMIT_AND_ROLLBACK_FAILED
        : FILE_MUTATION_ERROR_CODE.COMMIT_FAILED,
      `file mutation commit failed: ${error.message}`,
      {
        cause:
          error.cause instanceof StorageReplacementConflict
            ? createFileMutationError(FILE_MUTATION_ERROR_CODE.CONFLICT, error.cause.message, {
                cause: error.cause,
              })
            : error.cause,
        details: {
          targetState: error.targetState,
          ...(failedRecovery
            ? { rollbackError: describeFileMutationFailure(error.recoveryError) }
            : {}),
        },
      },
    );
  }
}

export { stageStorageReplacementBytes };
