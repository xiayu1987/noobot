/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";
import {
  requireCanonicalTurnScopeId,
  requireOptionalCanonicalTurnScopeId,
} from "@noobot/session-protocol/turn-scope-identity";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { tombstoneTurnRuntime } from "./turnRuntimeRegistryIdentity.js";
import {
  resolveLatestContinuableStoppedTurn,
  selectCurrentTurnRuntime,
  resolveTurnRuntimeByScope,
} from "./turnRuntimeSelectors.js";

const TERMINAL_RETAIN_PER_SESSION = 10;

function removeTurnRuntimeEntry(registry, turnScopeId, { sessionId }) {
  const scope = requireOptionalCanonicalTurnScopeId(turnScopeId);
  const expectedSessionId = text(sessionId);
  const turn = resolveTurnRuntimeByScope(registry, scope, { sessionId: expectedSessionId });
  if (!turn || (expectedSessionId && turn.sessionId !== expectedSessionId)) return false;
  const bucket = registry.sessions[turn.sessionId];
  delete bucket.turns[scope];
  if (turn.dialogProcessId && registry.routeIndex[turn.dialogProcessId]?.turnScopeId === scope) {
    delete registry.routeIndex[turn.dialogProcessId];
  }
  if (bucket.activeTurnScopeId === scope) bucket.activeTurnScopeId = "";
  return true;
}

function removeEmptySessionBucket(registry, sessionId) {
  const bucket = registry.sessions[sessionId];
  if (
    bucket &&
    bucket.authoritativeSnapshotSequence === undefined &&
    !Object.keys(bucket.turns).length
  )
    delete registry.sessions[sessionId];
}

export function removeTurnRuntime(registry, turnScopeId, { sessionId }) {
  const id = text(sessionId);
  const removed = removeTurnRuntimeEntry(registry, turnScopeId, { sessionId: id });
  if (removed) removeEmptySessionBucket(registry, id);
  return removed;
}

export function confirmTurnRuntimeDeletion(registry, turnScopeIds, { sessionId }) {
  const id = text(sessionId);
  const scopes = [...new Set(turnScopeIds.map(requireCanonicalTurnScopeId))];
  const confirmedTurnScopeIds = [];
  const removedTurnScopeIds = [];
  for (const scope of scopes) {
    if (tombstoneTurnRuntime(registry, id, scope)) confirmedTurnScopeIds.push(scope);
    if (removeTurnRuntimeEntry(registry, scope, { sessionId: id })) removedTurnScopeIds.push(scope);
  }
  if (removedTurnScopeIds.length) removeEmptySessionBucket(registry, id);
  return {
    applied: confirmedTurnScopeIds.length > 0 || removedTurnScopeIds.length > 0,
    confirmedTurnScopeIds,
    removedTurnScopeIds,
  };
}

export function removeSessionRuntime(registry, sessionId) {
  const id = text(sessionId);
  const bucket = registry.sessions[id];
  const hadTombstones = Boolean(registry.deletedTurnScopeIdsBySession[id]);
  if (!bucket && !hadTombstones) return false;
  for (const turn of bucket ? Object.values(bucket.turns) : []) {
    const route = registry.routeIndex[turn.dialogProcessId];
    if (route?.sessionId === id && route.turnScopeId === turn.turnScopeId) {
      delete registry.routeIndex[turn.dialogProcessId];
    }
  }
  delete registry.sessions[id];
  delete registry.deletedTurnScopeIdsBySession[id];
  return true;
}

export function pruneTerminalTurns(
  registry,
  {
    sessionId,
    referencedTurnScopeIds,
    retainCount = TERMINAL_RETAIN_PER_SESSION,
    maxAgeMs = TIME_THRESHOLDS.client.terminalTurnRetentionMs,
    nowMs = Date.now(),
  },
) {
  const id = text(sessionId);
  const bucket = registry.sessions[id];
  if (!bucket) return { removedTurnScopeIds: [] };
  const referenced = new Set(referencedTurnScopeIds.map(requireCanonicalTurnScopeId));
  const selectedScope = text(selectCurrentTurnRuntime(registry, id)?.turnScopeId);
  const latestStoppedScope = text(resolveLatestContinuableStoppedTurn(registry, id)?.turnScopeId);
  const terminalTurns = Object.values(bucket.turns)
    .filter((turn) => Boolean(turn.terminal))
    .sort((left, right) => right.finishedAtMs - left.finishedAtMs);
  const removedTurnScopeIds = [];
  let retainedUnprotectedCount = 0;
  for (const turn of terminalTurns) {
    const scope = text(turn.turnScopeId);
    if (scope === selectedScope || scope === latestStoppedScope || referenced.has(scope)) continue;
    const finishedAtMs = turn.finishedAtMs;
    const tooOld = maxAgeMs >= 0 && finishedAtMs > 0 && Number(nowMs) - finishedAtMs > maxAgeMs;
    const overCount = retainCount >= 0 && retainedUnprotectedCount >= retainCount;
    if (!tooOld && !overCount) {
      retainedUnprotectedCount += 1;
      continue;
    }
    if (removeTurnRuntimeEntry(registry, scope, { sessionId: id })) removedTurnScopeIds.push(scope);
  }
  if (removedTurnScopeIds.length) removeEmptySessionBucket(registry, id);
  return { removedTurnScopeIds };
}
