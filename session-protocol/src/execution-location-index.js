/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { validateExecutionIdentity } from "./execution-lifecycle.js";
import {
  EXECUTION_LOCATION_PUBLICATION,
  requireExecutionSessionDirectory,
} from "./execution-location-publication.js";
import { isPartitionEpoch } from "./partition-epoch.js";
import { partitionJournalError } from "./partition-journal.js";

export const EXECUTION_LOCATION_COLLECTIONS = Object.freeze({
  claims: "claims",
  execution: "by-execution",
  parent: "by-parent",
  root: "by-root",
  session: "by-session",
});

export const EXECUTION_LOCATION_STORE = Object.freeze({
  relativePath: WORKSPACE_LAYOUT.EXECUTION_LOCATIONS_DIR,
  collections: Object.freeze([
    EXECUTION_LOCATION_PUBLICATION.collection,
    ...Object.values(EXECUTION_LOCATION_COLLECTIONS),
  ]),
});

export function executionLocationClaimKey(sessionDirectory, turnScopeId) {
  return JSON.stringify([sessionDirectory, turnScopeId]);
}

function invalidClaim() {
  return partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid execution location claim");
}

export function requireExecutionLocationClaim(claim, key) {
  if (!isPlainObject(claim) || Object.keys(claim).length !== 7) throw invalidClaim();
  const {
    sessionDirectory,
    sessionId,
    epoch,
    turnScopeId,
    executionId,
    parentExecutionId,
    rootExecutionId,
  } = claim;
  requireExecutionSessionDirectory(sessionDirectory);
  if (
    !isPartitionEpoch(epoch) ||
    ![sessionId, turnScopeId, executionId, rootExecutionId].every(isCanonicalText) ||
    !(parentExecutionId === "" || isCanonicalText(parentExecutionId)) ||
    executionLocationClaimKey(sessionDirectory, turnScopeId) !== key
  )
    throw invalidClaim();
  return claim;
}

export function projectExecutionLocationClaim(sessionDirectory, snapshot, turn) {
  const { sessionId, epoch } = snapshot;
  const { valid, identity } = validateExecutionIdentity({ ...turn, sessionId });
  if (!valid) throw invalidClaim();
  const { turnScopeId, executionId, parentExecutionId, rootExecutionId } = identity;
  return requireExecutionLocationClaim(
    {
      sessionDirectory,
      sessionId,
      epoch,
      turnScopeId,
      executionId,
      parentExecutionId,
      rootExecutionId,
    },
    executionLocationClaimKey(sessionDirectory, turnScopeId),
  );
}

export function assertExecutionLocationTurn(claim, snapshot, turn) {
  const projected = projectExecutionLocationClaim(claim.sessionDirectory, snapshot, turn);
  if (Object.keys(projected).some((field) => projected[field] !== claim[field]))
    throw partitionJournalError(
      "SESSION_STORAGE_IDENTITY",
      "Execution location disagrees with journal turn",
    );
}

export function executionLocationSelectors({
  executionId,
  parentExecutionId,
  rootExecutionId,
  sessionDirectory,
}) {
  const { execution, parent, root, session } = EXECUTION_LOCATION_COLLECTIONS;
  return [
    [session, sessionDirectory],
    [execution, executionId],
    ...(parentExecutionId ? [[parent, parentExecutionId]] : []),
    ...[...new Set([rootExecutionId, executionId])].map((id) => [root, id]),
  ];
}
