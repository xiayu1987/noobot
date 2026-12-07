/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isFunction } from "@noobot/shared/value";
import { filePath as path } from "@noobot/path-resolver";

export function requireStorageFileBatch(directory, entries) {
  if (typeof directory !== "string" || !directory || !Array.isArray(entries))
    throw new TypeError("Storage file batch requires a directory and entries");
  const files = new Set();
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry.file !== "string" ||
      !entry.file ||
      !(entry.bytes instanceof Uint8Array) ||
      path.dirname(path.resolve(entry.file)) !== path.resolve(directory) ||
      files.has(path.resolve(entry.file))
    )
      throw new TypeError("Storage file batch requires unique files and byte buffers");
    files.add(path.resolve(entry.file));
  }
  return entries;
}

export const STORAGE_FILESYSTEM_METHODS = Object.freeze([
  "access",
  "link",
  "mkdir",
  "readFile",
  "writeFile",
  "rename",
  "rm",
  "unlink",
  "stat",
  "readdir",
  "realpath",
  "lstat",
  "open",
  "syncDirectory",
]);

export function requireStorageFilesystem(adapter) {
  if (!adapter || STORAGE_FILESYSTEM_METHODS.some((key) => !isFunction(adapter[key])))
    throw new TypeError("Storage adapter must implement the complete filesystem contract");
  return Object.freeze(
    Object.fromEntries(STORAGE_FILESYSTEM_METHODS.map((key) => [key, adapter[key]])),
  );
}

export const STORAGE_REPLACEMENT_INTENT_VERSION = 1;

export function requireStorageReplacementIntent(intent) {
  const paths = ["target", "stage", "recordFile"];
  const bytes = ["before"];
  const digests = ["afterSha256", "previousRecordSha256", "recordSha256"];
  if (
    !intent ||
    intent.version !== STORAGE_REPLACEMENT_INTENT_VERSION ||
    paths.some((key) => typeof intent[key] !== "string" || !intent[key]) ||
    bytes.some(
      (key) =>
        intent[key] !== null &&
        (typeof intent[key] !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(intent[key])),
    ) ||
    digests.some(
      (key) =>
        intent[key] !== null &&
        (typeof intent[key] !== "string" || !/^[a-f0-9]{64}$/.test(intent[key])),
    ) ||
    intent.previousRecordSha256 === intent.recordSha256 ||
    intent.target === intent.recordFile ||
    intent.stage === intent.target ||
    intent.stage === intent.recordFile
  )
    throw new TypeError("Invalid recoverable replacement intent");
  return intent;
}

const SNAPSHOT_STORE_METHODS = Object.freeze([
  "assertCurrentPublication",
  "captureSnapshot",
  "decodeControl",
  "encodeControl",
  "error",
  "snapshotFailure",
  "isAcquisitionFailure",
  "requireSnapshotRecord",
  "sameIdentity",
  "capacityError",
  "withPublicationLock",
  "withRemovalLock",
  "assertOwnersDrained",
  "tryLockOwner",
  "discardFileStage",
  "replaceFile",
  "retentionsDirectory",
  "prepareDirectory",
  "readBytes",
  "readHead",
]);

export function requireSnapshotStore(contract) {
  if (!contract || SNAPSHOT_STORE_METHODS.some((key) => !isFunction(contract[key])))
    throw new TypeError("Snapshot store requires every protocol operation");
  const { layout } = contract;
  if (
    !layout ||
    !isFunction(layout.controlBytes) ||
    typeof layout.format !== "string" ||
    !layout.format ||
    typeof layout.publicationLock !== "string" ||
    !layout.publicationLock
  )
    throw new TypeError("Snapshot store requires an explicit retention layout");
  return Object.freeze({ ...contract, layout: Object.freeze({ ...layout }) });
}

export function requireJournalTransport({ frame, bodyDigest, corruptionError }) {
  if (
    !frame ||
    frame.lengthBytes !== Uint32Array.BYTES_PER_ELEMENT ||
    !Number.isSafeInteger(frame.headerBytes) ||
    frame.headerBytes <= frame.lengthBytes ||
    typeof frame.trailer !== "string" ||
    frame.trailer.length === 0 ||
    !/^[\x00-\x7f]+$/.test(frame.trailer) ||
    !isFunction(bodyDigest) ||
    !isFunction(corruptionError)
  )
    throw new TypeError("Invalid journal transport contract");
  return Object.freeze({
    frame: Object.freeze({
      lengthBytes: frame.lengthBytes,
      headerBytes: frame.headerBytes,
      trailer: frame.trailer,
    }),
    bodyDigest,
    corruptionError,
  });
}

const JOURNAL_COMMIT_METHODS = Object.freeze([
  "withPublicationLock",
  "readHead",
  "validateHead",
  "recoverReceipts",
  "plan",
  "publish",
  "hasAcknowledgements",
  "uncertainError",
]);

export function requireJournalCommitter(contract) {
  if (!contract || JOURNAL_COMMIT_METHODS.some((key) => !isFunction(contract[key])))
    throw new TypeError("Journal committer requires every protocol operation");
  return Object.freeze(
    Object.fromEntries(JOURNAL_COMMIT_METHODS.map((key) => [key, contract[key]])),
  );
}

export function requireStorageOperations(contract, methods) {
  if (!contract || methods.some((key) => !isFunction(contract[key])))
    throw new TypeError(`Storage contract requires operations: ${methods.join(", ")}`);
  return Object.freeze(Object.fromEntries(methods.map((key) => [key, contract[key]])));
}

export function requireStorageDirectoryPreparation(contract) {
  const operations = requireStorageOperations(contract, ["capacityError"]);
  if (!Number.isSafeInteger(contract.capacity) || contract.capacity < 1)
    throw new TypeError("Directory preparation requires a positive capacity");
  return Object.freeze({ ...operations, capacity: contract.capacity });
}

export function requireRecoverableAppend(contract) {
  return requireStorageOperations(contract, [
    "pendingFile",
    "encode",
    "decode",
    "describeIntent",
    "unconfirmedPublications",
    "maxRecordBytes",
  ]);
}

export function requireStorageAppendIntent(intent) {
  if (
    !intent ||
    !Number.isSafeInteger(intent.offset) ||
    intent.offset < 0 ||
    typeof intent.payload !== "string" ||
    !Array.isArray(intent.publications) ||
    !Number.isSafeInteger(intent.offset + Buffer.byteLength(intent.payload, "utf8"))
  )
    throw new TypeError("Invalid recoverable append intent");
  for (const publication of intent.publications)
    if (
      !publication ||
      typeof publication.file !== "string" ||
      !publication.file ||
      !(publication.bytes instanceof Uint8Array)
    )
      throw new TypeError("Invalid append publication");
  return intent;
}

export function requireStoragePublicationIndexes(indexes, count) {
  if (
    !Array.isArray(indexes) ||
    new Set(indexes).size !== indexes.length ||
    indexes.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= count)
  )
    throw new TypeError("Invalid unconfirmed append publication indexes");
  return indexes;
}

export function requireStorageRemovalRange({ first, end, directoryPath }) {
  if (
    !Number.isSafeInteger(first) ||
    first < 0 ||
    !Number.isSafeInteger(end) ||
    end < first ||
    !isFunction(directoryPath)
  )
    throw new TypeError("Invalid bounded storage removal range");
}

export function requireStorageLock(contract) {
  const operations = requireStorageOperations(contract, [
    "missingError",
    "busyError",
    "identityError",
  ]);
  for (const key of ["pollMs", "timeoutMs"])
    if (!Number.isFinite(contract[key]) || contract[key] <= 0)
      throw new TypeError(`Storage lock requires positive ${key}`);
  return Object.freeze({ ...operations, pollMs: contract.pollMs, timeoutMs: contract.timeoutMs });
}

export function requireJournalCommitOwner(owner) {
  if (
    !owner ||
    typeof owner.root !== "string" ||
    !owner.root ||
    typeof owner.lockPath !== "string" ||
    !owner.lockPath ||
    !owner.work ||
    !Number.isSafeInteger(owner.head?.sequence) ||
    owner.head.sequence < 0 ||
    !(owner.receipts === null || Array.isArray(owner.receipts)) ||
    !("failure" in owner)
  )
    throw new TypeError("Invalid journal commit owner");
  return owner;
}

export function requireJournalCommitPlan(plan) {
  if (
    !plan ||
    !Number.isSafeInteger(plan.head?.sequence) ||
    plan.head.sequence < 0 ||
    !Array.isArray(plan.receipts)
  )
    throw new TypeError("Invalid journal commit plan");
  return plan;
}

export function requireStorageReadBudget(readBudget) {
  if (readBudget !== undefined && !isFunction(readBudget?.consume))
    throw new TypeError("Storage read budget requires consume(bytes)");
}

export function requireStorageCounter(work, field) {
  if (!work || !Number.isSafeInteger(work[field]) || work[field] < 0)
    throw new TypeError(`Storage counter requires a nonnegative integer: ${field}`);
}

export function requireStorageRetentionLimit(head) {
  const limit = head?.limits?.retentionRecords;
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new TypeError("Snapshot retention limit must be a positive integer");
  return limit;
}

export function requireRetentionOwnership(contract) {
  return requireStorageOperations(contract, [
    "ownershipDirectory",
    "retentionsDirectory",
    "ownerFile",
    "retentionOwnerFile",
    "missingError",
    "busyError",
  ]);
}

export function requirePartitionRuntime(contract) {
  return requireStorageOperations(contract, [
    "openCommittedFile",
    "clampTail",
    "readBytes",
    "writeBytes",
    "corruptionError",
    "observeAppend",
  ]);
}

export function requireStoragePartitionAppend(head, frameBytes) {
  if (
    !head ||
    !Number.isSafeInteger(frameBytes) ||
    frameBytes <= 0 ||
    !Number.isSafeInteger(head.limits?.partitionBytes) ||
    frameBytes > head.limits.partitionBytes ||
    !Number.isSafeInteger(head.limits?.partitionRecords) ||
    head.limits.partitionRecords <= 0
  )
    throw new TypeError("Invalid partition append bounds");
}

export function requireStorageLineReader(contract) {
  const operations = requireStorageOperations(contract, ["decode", "error"]);
  for (const key of ["batchBytes", "batchRecords"])
    if (!Number.isSafeInteger(contract[key]) || contract[key] <= 0)
      throw new TypeError(`Line reader requires positive ${key}`);
  return Object.freeze({
    ...operations,
    batchBytes: contract.batchBytes,
    batchRecords: contract.batchRecords,
  });
}

export function requirePageRuntime(contract) {
  return requireStorageOperations(contract, [
    "openCommittedFile",
    "clampTail",
    "restoreDurableTail",
  ]);
}

export function requireStorageLineRange({ identity, revision, sourceBytes, offset }) {
  if (
    typeof identity !== "string" ||
    !identity ||
    typeof revision !== "string" ||
    !revision ||
    !Number.isSafeInteger(sourceBytes) ||
    sourceBytes < 0 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > sourceBytes
  )
    throw new TypeError("Invalid bounded line source range");
}

export function requireStorageOffsetRange({
  ordinal,
  count,
  records,
  committedBytes,
  offsetBytes,
  withFile,
}) {
  if (
    !Number.isSafeInteger(records) ||
    records < 0 ||
    !Number.isSafeInteger(ordinal) ||
    ordinal < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > records - ordinal
  )
    throw new RangeError("Sequence exceeds partition index bounds");
  if (
    !isFunction(withFile) ||
    offsetBytes !== BigUint64Array.BYTES_PER_ELEMENT ||
    !Number.isSafeInteger(committedBytes) ||
    committedBytes <= 0
  )
    throw new TypeError("Invalid committed offset index layout");
}

export const STORAGE_TEXT_LAYOUT = Object.freeze({
  version: 1,
  appendIntentSuffix: ".append-intent",
});

export const STORAGE_TARGET_LOCK_LAYOUT = Object.freeze({
  directoryPrefix: "noobot-storage-target-locks-",
  suffix: ".lock",
});

export function requireStorageTextAppendIntent(value) {
  if (!value || value.version !== STORAGE_TEXT_LAYOUT.version)
    throw new TypeError("Unsupported text append intent");
  requireStorageAppendIntent({ ...value, publications: [] });
  return value;
}

export const STORAGE_CONSOLIDATION_SUFFIX = ".consolidation-intent";

export function requireStorageConsolidationIntent(value, targetName) {
  if (
    !value ||
    value.version !== 1 ||
    !/^[a-f0-9]{64}$/.test(value.beforeSha256) ||
    typeof value.content !== "string" ||
    Buffer.from(value.content, "base64").toString("base64") !== value.content ||
    !Array.isArray(value.parts)
  )
    throw new TypeError("Invalid consolidation intent");
  const names = new Set([targetName, `${targetName}${STORAGE_CONSOLIDATION_SUFFIX}`]);
  for (const part of value.parts) {
    if (
      !part ||
      typeof part.name !== "string" ||
      !part.name ||
      part.name === "." ||
      part.name === ".." ||
      /[\\/]/.test(part.name) ||
      names.has(part.name) ||
      !/^[a-f0-9]{64}$/.test(part.sha256)
    )
      throw new TypeError("Invalid consolidation part");
    names.add(part.name);
  }
  return value;
}

export function requireStorageRotation({ file, archive, currentBytes, appendBytes, maxBytes }) {
  if (
    typeof file !== "string" ||
    !file ||
    !isFunction(archive) ||
    [currentBytes, appendBytes, maxBytes].some((n) => !Number.isSafeInteger(n) || n < 0)
  )
    throw new TypeError("Invalid file rotation contract");
}

export function requireStorageOrderedTree(contract) {
  return requireStorageOperations(contract, [
    "readNode",
    "validateNode",
    "describeChild",
    "shouldDescend",
    "readConcurrency",
    "error",
  ]);
}

export function requireStorageReadConcurrency(concurrency) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw new TypeError("Storage reads require positive concurrency");
  return concurrency;
}

export function requireStorageReadBatches(contract) {
  requireStorageOperations(contract, ["read", "accept"]);
  requireStorageReadConcurrency(contract.concurrency);
  if (!Array.isArray(contract.entries))
    throw new TypeError("Storage read batches require an entry array");
  return contract;
}

export function requireStorageKeyRanges(ranges) {
  if (
    !Array.isArray(ranges) ||
    ranges.some(
      (range) =>
        !range ||
        typeof range.start !== "string" ||
        typeof range.end !== "string" ||
        range.start >= range.end,
    )
  )
    throw new TypeError("Ordered tree requires half-open string key ranges");
  return ranges;
}
export * from "./record-store.js";

export function requireStorageCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("Invalid storage count");
  return value;
}

export const EMPTY_STORAGE_COUNTED_MEMBERSHIP_ROOT = 0;

export function requireStorageCountedMembershipRoot(stored) {
  if (stored === EMPTY_STORAGE_COUNTED_MEMBERSHIP_ROOT)
    return { count: 0, referenced: 0, floor: 0, tail: 0, first: null };
  if (!Array.isArray(stored) || stored.length !== 5)
    throw new TypeError("Invalid counted membership root");
  const [count, referenced, floor, tail, first] = stored;
  for (const value of [count, referenced, floor, tail]) requireStorageCount(value);
  if (referenced > count) throw new TypeError("Invalid counted membership cardinality");
  return { count, referenced, floor, tail, first };
}
