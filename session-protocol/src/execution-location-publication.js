/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { isWorkspacePathSegment } from "@noobot/workspace-protocol";
import { isPartitionEpoch } from "./partition-epoch.js";
import { matchesPartitionTransactionRequest } from "./partition-transaction.js";
import { requireSessionOperationId } from "./session-changes.js";
import { requireSessionRequestDigest } from "./session-request-digest.js";
import { PARTITION_SESSION_PUBLICATION, partitionJournalError } from "./partition-journal.js";
import { PARTITION_MESSAGE_COLLECTIONS } from "./partition-session-messages.js";

export const EXECUTION_LOCATION_PUBLICATION = Object.freeze({
  collection: "publication",
  key: "pending",
});

function requireFields(value, fields) {
  if (
    !isPlainObject(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field))
  )
    throw new TypeError("Invalid execution location publication fields");
}

export function requireExecutionSessionDirectory(directory) {
  if (typeof directory !== "string" || !directory.split("/").every(isWorkspacePathSegment))
    throw new TypeError("Invalid workspace-relative execution session directory");
  return directory;
}

export function requireExecutionLocationPublication(intent) {
  requireFields(intent, [
    "sessionDirectory",
    "sessionId",
    "epoch",
    "previousSequence",
    "operations",
  ]);
  requireExecutionSessionDirectory(intent.sessionDirectory);
  const { sessionId, epoch, previousSequence, operations } = intent;
  if (
    !isCanonicalText(sessionId) ||
    !isPartitionEpoch(epoch) ||
    !Number.isSafeInteger(previousSequence) ||
    previousSequence < 0 ||
    !Array.isArray(operations) ||
    operations.length === 0 ||
    !Number.isSafeInteger(previousSequence + operations.length)
  )
    throw new TypeError("Invalid execution location publication boundary");
  const operationIds = new Set();
  for (const operation of operations) {
    requireFields(operation, ["operationId", "requestDigest"]);
    requireSessionOperationId(operation.operationId);
    requireSessionRequestDigest(operation.requestDigest);
    if (operationIds.has(operation.operationId))
      throw new TypeError("Duplicate operation in execution location publication");
    operationIds.add(operation.operationId);
  }
  return intent;
}

export function sameExecutionLocationPublication(left, right) {
  return (
    left.sessionDirectory === right.sessionDirectory &&
    left.sessionId === right.sessionId &&
    left.epoch === right.epoch &&
    left.previousSequence === right.previousSequence &&
    left.operations.length === right.operations.length &&
    left.operations.every(
      ({ operationId, requestDigest }, index) =>
        operationId === right.operations[index].operationId &&
        requestDigest === right.operations[index].requestDigest,
    )
  );
}

export function createExecutionLocationPublication(sessionDirectory, previous, requests) {
  return requireExecutionLocationPublication({
    sessionDirectory,
    sessionId: previous.sessionId,
    epoch: previous.epoch,
    previousSequence: previous.sequence,
    operations: requests.map(({ payload: { operationId, requestDigest } }) => ({
      operationId,
      requestDigest,
    })),
  });
}

function collectAffectedTurnKeys(turnScopeIds, mutations) {
  for (const { collection, key } of mutations) {
    if (collection === "lifecycle" || collection === PARTITION_MESSAGE_COLLECTIONS.turns)
      turnScopeIds.add(key);
  }
}

export async function resolveExecutionLocationPublication(intent, head, readReceiptAtHead) {
  const { sessionId, epoch, previousSequence, operations } =
    requireExecutionLocationPublication(intent);
  if (
    head.sessionId !== sessionId ||
    head.epoch !== epoch ||
    head.publication !== PARTITION_SESSION_PUBLICATION
  )
    throw partitionJournalError("SESSION_STORAGE_IDENTITY", "Execution publication owner changed");
  if (operations.length > head.limits.batchRecords)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Execution publication exceeds batch limit",
    );
  if (head.sequence === previousSequence) return null;
  if (head.sequence !== previousSequence + operations.length)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Invalid execution publication boundary",
    );

  const turnScopeIds = new Set();
  for (const [index, operation] of operations.entries()) {
    const sequence = previousSequence + index + 1;
    const receipt = await readReceiptAtHead(sequence);
    if (receipt?.sequence !== sequence || !matchesPartitionTransactionRequest(receipt, operation))
      throw partitionJournalError(
        "SESSION_STORAGE_IDENTITY",
        "Execution publication receipt mismatch",
      );
    collectAffectedTurnKeys(turnScopeIds, receipt.payload.mutations);
  }
  return [...turnScopeIds];
}
