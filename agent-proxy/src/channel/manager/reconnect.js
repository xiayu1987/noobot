/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { CHANNEL_ACTIVITY_PHASE, UPSTREAM_TRANSPORT_PHASE } from "../../shared/constants.js";
import { createChannelKey } from "../../shared/utils.js";
import { writeAgentProxyRouteLifecycleEvent } from "../../runtime-events/ws-runtime-events.js";
import {
  groupReconnectChannels,
  logPreparedAuthorityBatches,
  prepareSessionReplays,
} from "./reconnect/session-replay.js";
import {
  applySnapshotResults,
  createReconnectTransaction,
  settleSnapshotRequests,
} from "./reconnect/snapshot-transaction.js";
import { publishReconnectTransaction } from "./reconnect/reconnect-publisher.js";

function cancelSupersededReconnect(manager, socket) {
  manager.clearPendingLifecycleDeliveries(socket);
  manager.cancelReconnectTransaction(socket, "reconnect_superseded");
}

function provisionReconnectChannel(manager, socket, session) {
  const userId = socket.__agentProxyUserId;
  const channelKey = createChannelKey({
    userId,
    sessionId: session.sessionId,
    parentSessionId: session.parentSessionId,
  });
  const channel = manager.ensureChannel(channelKey, { sessionId: session.sessionId, userId });
  const { promise, resolve } = Promise.withResolvers();
  const connection = manager.connectUpstreamChannel(
    channel,
    socket.__agentProxyApiKey,
    socket.__agentProxyLocale,
    {
      initialCommands: [],
      purpose: "reconnect_session",
      onConnect: resolve,
    },
  );
  if (!connection) {
    manager.deleteChannel(channelKey);
    throw new Error("reconnect_upstream_connect_failed");
  }
  const { generation } = connection;
  const timeout = setTimeout(resolve, TIME_THRESHOLDS.agentProxy.reconnectSnapshotTimeoutMs, false);
  channel.reconnectProvision = promise.then((opened) => {
    clearTimeout(timeout);
    channel.reconnectProvision = null;
    if (generation !== channel.transport.generation) return false;
    if (
      opened &&
      channel.subscribers.size &&
      channel.transport.phase === UPSTREAM_TRANSPORT_PHASE.OPEN
    )
      return true;
    if (manager.channelStore.get(channelKey) === channel) manager.deleteChannel(channelKey);
    return false;
  });
  return channelKey;
}

function attachReconnectBaselines(manager, socket, channelKeys, transaction) {
  const provisions = [];
  for (const channelKey of channelKeys) {
    const channel = manager.channelStore.get(channelKey);
    if (!channel) continue;
    manager.attachSubscriber(channel, socket, { sendStateSnapshot: false });
    if (channel.reconnectProvision) provisions.push(channel.reconnectProvision);
    for (const envelope of manager.buildChannelStateSnapshot(channel)) {
      transaction.channelStateBaseline.push({ channel, envelope });
    }
  }
  return provisions;
}

async function settleReconnect(snapshotRequests, provisions) {
  const [snapshotResults] = await Promise.all([
    settleSnapshotRequests(snapshotRequests),
    ...provisions.map(async (provision) => {
      if (!(await provision)) throw new Error("reconnect_upstream_connect_failed");
    }),
  ]);
  return snapshotResults;
}

function isReconnectChannelCandidate(channel, currentSessionId) {
  if (!channel) return false;
  if (!currentSessionId) return true;
  if (channel.identity.sessionId === currentSessionId) return true;
  return (
    channel.activity.phase === CHANNEL_ACTIVITY_PHASE.RUNNING ||
    channel.transport.phase === UPSTREAM_TRANSPORT_PHASE.CONNECTING ||
    channel.pendingInteractionRequests.size > 0
  );
}

class ReconnectMethods {
  releaseSocket(socket) {
    this.cancelReconnectTransaction(socket, "requester_disconnected");
    this.commandRegistry.cancelSocket(socket);
    this.detachSocketFromAllChannels(socket);
  }

  cancelReconnectTransaction(socket, reason) {
    const transaction = socket.__agentProxyReconnectTransaction;
    socket.__agentProxyReconnectTransaction = null;
    if (transaction) transaction.cancel(reason);
  }

  async handleReconnect(socket, control) {
    const { identity } = control;
    const currentSessionId = identity.sessionId;
    cancelSupersededReconnect(this, socket);
    const reconnectChannelKeys = this._resolveReconnectChannelKeys(socket, identity);
    void writeAgentProxyRouteLifecycleEvent({
      event: "agentProxy.route.reconnect.started",
      socket,
      data: {
        currentSessionIdPresent: Boolean(currentSessionId),
        channelCount: reconnectChannelKeys.length,
      },
    });
    const snapshotRequests = [];
    const reconnectTransaction = createReconnectTransaction(snapshotRequests);
    socket.__agentProxyReconnectTransaction = reconnectTransaction;
    try {
      const channelsBySessionId = groupReconnectChannels(this, reconnectChannelKeys);
      const { sessionsMap } = prepareSessionReplays({
        manager: this,
        socket,
        channelsBySessionId,
        control,
        snapshotRequests,
      });
      const provisions = attachReconnectBaselines(
        this,
        socket,
        reconnectChannelKeys,
        reconnectTransaction,
      );
      const snapshotResults =
        snapshotRequests.length || provisions.length
          ? await settleReconnect(snapshotRequests, provisions)
          : [];
      if (reconnectTransaction.cancelled) return;
      applySnapshotResults({
        manager: this,
        sessionsMap,
        channelsBySessionId,
        snapshotResults,
        transaction: reconnectTransaction,
      });
      const authoritativeSessions = Array.from(sessionsMap.values());
      logPreparedAuthorityBatches(this, authoritativeSessions, channelsBySessionId);
      publishReconnectTransaction({
        manager: this,
        socket,
        transaction: reconnectTransaction,
        control,
        sessions: authoritativeSessions,
      });
    } catch (error) {
      if (reconnectTransaction.cancelled) return;
      this.cancelReconnectTransaction(socket, "reconnect_failed");
      throw error;
    }
  }

  _resolveReconnectChannelKeys(socket, identity) {
    const currentSessionId = identity.sessionId;
    const resolvedChannelKeys = [];
    let hasCurrentSession = false;
    for (const [channelKey, channel] of this.channelStore.entries()) {
      if (!this.hasChannelPermission(channel, socket)) continue;
      if (channel.identity.sessionId === currentSessionId) hasCurrentSession = true;
      if (
        !socket.__agentProxyChannelKeys.has(channelKey) &&
        !isReconnectChannelCandidate(channel, currentSessionId)
      )
        continue;
      resolvedChannelKeys.push(channelKey);
    }
    if (currentSessionId && !hasCurrentSession) {
      resolvedChannelKeys.push(provisionReconnectChannel(this, socket, identity));
    }
    return resolvedChannelKeys;
  }
}

export const reconnectMethods = Object.getOwnPropertyDescriptors(ReconnectMethods.prototype);
delete reconnectMethods.constructor;
