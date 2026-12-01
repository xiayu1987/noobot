/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import {
  STORAGE_REPLACEMENT_INTENT_VERSION,
  requireStorageReplacementIntent,
} from "@noobot/storage-protocol";
import { renameFileAtomic } from "@noobot/platform-compatibility/atomic-file-write";
import { fsOpen, fsReadFile, fsRename, fsRm, fsWriteFile } from "./fs-adapter.js";
import {
  recoverDurableJsonPublication,
  syncStorageDirectory,
  withStorageCleanup,
  writeDurableJsonFile,
} from "./durable-file.js";
import { discardStorageStage } from "./recovery-cleanup.js";

const encode = (bytes) => (bytes === null ? null : Buffer.from(bytes).toString("base64"));
const decode = (bytes) => (bytes === null ? null : Buffer.from(bytes, "base64"));
const digest = (bytes) =>
  bytes === null ? null : createHash("sha256").update(bytes).digest("hex");

async function readOptional(file) {
  try {
    return await fsReadFile(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

export class StorageReplacementConflict extends Error {}

export class StorageReplacementFailure extends Error {
  constructor(cause, targetState, recoveryError) {
    super(`Storage replacement failed: ${cause.message}`, { cause });
    this.targetState = targetState;
    this.recoveryError = recoveryError;
  }
}

function replacementFailureState(error) {
  if (error instanceof StorageReplacementFailure) return error.targetState;
  if (error instanceof StorageReplacementConflict) return "conflict";
  return "restore_failed";
}

async function assertDigest(file, expected) {
  const actual = digest(await readOptional(file));
  if (actual !== expected)
    throw new StorageReplacementConflict(`Storage replacement conflict: ${file}`);
}

async function publishBytes(file, bytes) {
  if (bytes === null) await discardStorageStage(file);
  else await writeDurableJsonFile(file, bytes);
}

async function finishIntent(intentFile, intent) {
  await fsRm(intent.stage, { force: true });
  await discardStorageStage(intentFile);
}

async function finishRecovery(intentFile, intent, state) {
  try {
    await discardStorageStage(intent.stage);
    await recoverDurableJsonPublication(intent.target);
    await recoverDurableJsonPublication(intent.recordFile);
    await finishIntent(intentFile, intent);
  } catch (cause) {
    throw new StorageReplacementFailure(cause, state);
  }
}

export async function readStorageReplacementIntent(intentFile) {
  const bytes = await readOptional(intentFile);
  return bytes === null ? null : requireStorageReplacementIntent(JSON.parse(bytes));
}

export async function recoverStorageReplacement(intentFile, intent) {
  requireStorageReplacementIntent(intent);
  const currentRecord = digest(await readOptional(intent.recordFile));
  if (currentRecord === intent.recordSha256) {
    await syncStorageDirectory(path.dirname(intent.recordFile));
    await finishRecovery(intentFile, intent, "committed");
    return "committed";
  }
  if (currentRecord !== intent.previousRecordSha256)
    throw new StorageReplacementConflict(`Storage record changed: ${intent.recordFile}`);
  const before = decode(intent.before);
  const currentDigest = digest(await readOptional(intent.target));
  if (currentDigest !== digest(before)) {
    if (currentDigest !== intent.afterSha256)
      throw new StorageReplacementConflict(`Storage target changed: ${intent.target}`);
    await publishBytes(intent.target, before);
  }
  await syncStorageDirectory(path.dirname(intent.target));
  await finishRecovery(intentFile, intent, "restored");
  return "restored";
}

async function recoverFailedReplacement(intentFile, intent, targetInstalled, cause) {
  let targetState;
  try {
    if (targetInstalled) targetState = await recoverStorageReplacement(intentFile, intent);
    else {
      targetState = "not_committed";
      await finishRecovery(intentFile, intent, targetState);
    }
  } catch (recoveryError) {
    throw new StorageReplacementFailure(
      cause,
      replacementFailureState(recoveryError),
      recoveryError,
    );
  }
  throw new StorageReplacementFailure(cause, targetState);
}

export async function commitStorageReplacement({
  intentFile,
  target,
  stage,
  recordFile,
  before,
  after,
  previousRecord,
  record,
  stageBytes,
}) {
  const intent = requireStorageReplacementIntent({
    version: STORAGE_REPLACEMENT_INTENT_VERSION,
    target,
    stage,
    recordFile,
    before: encode(before),
    afterSha256: digest(after),
    previousRecordSha256: digest(previousRecord),
    recordSha256: digest(record),
  });
  await assertDigest(target, digest(before));
  await assertDigest(recordFile, digest(previousRecord));
  try {
    await recoverDurableJsonPublication(intentFile);
    await writeDurableJsonFile(intentFile, JSON.stringify(intent), 0o600);
  } catch (cause) {
    throw new StorageReplacementFailure(cause, "not_committed");
  }
  let targetInstalled = false;
  try {
    if (after !== null) {
      await stageBytes(stage, after);
      await assertDigest(stage, intent.afterSha256);
      const handle = await fsOpen(stage, "r+");
      await withStorageCleanup(
        () => handle.sync(),
        () => handle.close(),
      );
    }
    await assertDigest(target, digest(before));
    if (after === null) await fsRm(target);
    else await renameFileAtomic({ source: stage, filePath: target, rename: fsRename });
    targetInstalled = true;
    await syncStorageDirectory(path.dirname(target));
    await assertDigest(target, intent.afterSha256);
    await publishBytes(recordFile, record);
  } catch (cause) {
    await recoverFailedReplacement(intentFile, intent, targetInstalled, cause);
  }
  try {
    await finishIntent(intentFile, intent);
  } catch (cause) {
    throw new StorageReplacementFailure(cause, "committed");
  }
}

export const stageStorageReplacementBytes = (file, bytes) =>
  fsWriteFile(file, bytes, { flag: "wx" });
