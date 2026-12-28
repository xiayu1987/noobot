/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createReplayBatch } from "@noobot/event-protocol";
import { text } from "@noobot/shared/value";

export function createReconnectTransaction(snapshotRequests) {
  const transaction = {
    eventBuffer: [],
    channelStateBaseline: [],
    snapshotRequests,
    cancelled: false,
    cancel(reason) {
      if (transaction.cancelled) return;
      transaction.cancelled = true;
      for (const request of snapshotRequests) {
        request.cancel(reason);
      }
    },
  };
  return transaction;
}

export async function settleSnapshotRequests(snapshotRequests) {
  return Promise.all(
    snapshotRequests.map(async (request) => ({
      ...request,
      result: await request.promise,
    })),
  );
}

function mergeResolvedSnapshot(sessionEntry, snapshot) {
  const snapshotSequence = snapshot.ordering.sequence;
  const { replayBatch } = sessionEntry;
  sessionEntry.replayBatch = createReplayBatch({
    sessionId: replayBatch.sessionId,
    snapshot,
    snapshotSequence,
    events: replayBatch.events.filter((event) => event.ordering.sequence > snapshotSequence),
    pendingInteractions: replayBatch.pendingInteractions,
  });
  return snapshotSequence;
}

function logResolvedSnapshot(manager, channel, request, snapshotSequence) {
  manager.logSessionEvent(channel, {
    category: "transport",
    event: "agentProxy.reconnect.snapshot.resolved",
    sessionId: request.sessionId,
    data: {
      sessionId: request.sessionId,
      commandId: request.commandId,
      snapshotSequence,
      activeTurnScopeId: text(request.result.snapshot?.payload?.activeTurnScopeId),
      replacedTurnScopeIds: (Array.isArray(request.result.snapshot?.payload?.replacedTurns)
        ? request.result.snapshot.payload.replacedTurns
        : []
      )
        .map((replacement) => text(replacement?.turnScopeId))
        .filter(Boolean),
    },
  });
}

function verifyChannelGroup(manager, channels, deleted, removals) {
  for (const channel of channels) {
    const current = manager.channelStore.get(channel.key);
    if (!current && deleted) continue;
    if (current !== channel)
      throw new Error(`reconnect_channel_changed:${channel.identity.sessionId}`);
    if (deleted) removals.push(channel.key);
  }
}

export function applySnapshotResults({
  manager,
  sessionsMap,
  channelsBySessionId,
  snapshotResults,
  transaction,
}) {
  const deletedSessionIds = new Set();
  for (const request of snapshotResults) {
    const sessionEntry = sessionsMap.get(request.sessionId);
    if (request.result?.ok === true && request.result.snapshot) {
      const snapshotSequence = mergeResolvedSnapshot(sessionEntry, request.result.snapshot);
      logResolvedSnapshot(manager, request.channel, request, snapshotSequence);
      continue;
    }
    const { reason } = request.result;
    manager.logSessionEvent(request.channel, {
      category: "transport",
      level: "warn",
      event: "agentProxy.reconnect.snapshot.failed",
      sessionId: request.sessionId,
      data: { sessionId: request.sessionId, commandId: request.commandId, reason },
    });
    if (reason === "session_not_found") {
      sessionsMap.delete(request.sessionId);
      deletedSessionIds.add(request.sessionId);
      continue;
    }
    throw new Error(`authoritative_snapshot_failed:${request.sessionId}:${reason}`);
  }
  const removals = [];
  for (const [sessionId, channels] of channelsBySessionId) {
    verifyChannelGroup(manager, channels, deletedSessionIds.has(sessionId), removals);
  }
  if (!deletedSessionIds.size) return;
  for (const key of removals) manager.deleteChannel(key);
  transaction.channelStateBaseline = transaction.channelStateBaseline.filter(
    ({ channel }) => !deletedSessionIds.has(channel.identity.sessionId),
  );
}
