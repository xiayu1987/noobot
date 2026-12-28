/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { nowMs, resolveMessageEventTrace } from "../../shared/utils.js";
import { localizeAgentProxyError } from "noobot-i18n/agent-proxy";
import {
  isTerminalTurnEvent,
  TURN_LIFECYCLE_WIRE_EVENT,
  validateTurnLifecycleReceipt,
} from "@noobot/session-protocol/turn-lifecycle";
import {
  AGENT_TRANSPORT_EVENT,
  createAgentChannelFrame,
  createAgentDirectFrame,
  createAgentTransportError,
} from "@noobot/agent-transport-protocol";
import { isTransientMessageEvent } from "@noobot/event-protocol/message-event";
import { INTERACTION_EVENT_TYPE, isTerminalInteractionLifecycle } from "@noobot/event-protocol";
import { text } from "@noobot/shared/value";

const LIFECYCLE_SUPERSEDED = "superseded";
const isAcceptedChannelDelivery = (result = {}) =>
  result.result === "sent" || result.result === "queued" || result.result === LIFECYCLE_SUPERSEDED;
const TERMINAL_LIFECYCLE_DELIVERY_EVENT = "agentProxy.channel.terminalLifecycle.delivery";

function resolveBroadcastContext(envelope) {
  const eventData = envelope?.data || {};
  const lifecycle = eventData?.payload || {};
  return {
    envelope,
    eventData,
    lifecycle,
    messageEventTrace: null,
    terminalLifecycle:
      envelope?.event === TURN_LIFECYCLE_WIRE_EVENT && isTerminalTurnEvent(lifecycle?.eventType),
  };
}

function terminalLogIdentity({ envelope, eventData, lifecycle }) {
  return {
    persistenceScope: envelope.persistenceScope,
    sessionId: eventData?.identity?.sessionId,
    dialogProcessId: lifecycle.dialogProcessId,
    turnScopeId: eventData?.identity?.turnScopeId,
  };
}

function terminalEventFields({ eventData, lifecycle }) {
  return {
    eventId: text(eventData?.identity?.eventId),
    eventType: text(lifecycle.eventType),
  };
}

function terminalSequences({ envelope, eventData }) {
  return {
    lifecycleSequence: Number(eventData?.ordering?.sequence || 0),
    transportSequence: Number(envelope?.sequence || 0),
  };
}

function logTerminalDeliveryDeferred(manager, channel, context) {
  manager.logSessionEvent(channel, {
    category: "transport",
    level: "warn",
    event: "agentProxy.channel.terminalLifecycle.deliveryDeferred",
    ...terminalLogIdentity(context),
    data: {
      channelKey: channel.key,
      ...terminalEventFields(context),
      sequence: Number(context.eventData?.ordering?.sequence || 0),
      reason: "no_subscriber",
    },
  });
}

function bufferForReconnect(manager, channel, subscriberSocket, context) {
  const transaction = subscriberSocket.__agentProxyReconnectTransaction;
  if (transaction === null) return false;
  transaction.eventBuffer.push({
    channelKey: channel.key,
    sequence: context.envelope.sequence,
    envelope: context.envelope,
  });
  if (context.terminalLifecycle) {
    manager.logSessionEvent(channel, {
      category: "transport",
      event: TERMINAL_LIFECYCLE_DELIVERY_EVENT,
      ...terminalLogIdentity(context),
      data: {
        channelKey: channel.key,
        connectionId: subscriberSocket.__agentProxySocketId,
        ...terminalEventFields(context),
        ...terminalSequences(context),
        result: "buffered_for_reconnect",
      },
    });
  }
  return true;
}

function logTerminalDelivery(manager, channel, delivery, context) {
  const { subscriberSocket, connectionId, sendResult, accepted } = delivery;
  manager.logSessionEvent(channel, {
    category: "transport",
    level: accepted ? "info" : "warn",
    event: TERMINAL_LIFECYCLE_DELIVERY_EVENT,
    ...terminalLogIdentity(context),
    data: {
      channelKey: channel.key,
      connectionId,
      ...terminalEventFields(context),
      ...terminalSequences(context),
      bufferedAmount: Number(subscriberSocket.bufferedAmount || 0),
      result: sendResult.result,
      reason: sendResult.reason,
    },
  });
}

function logBroadcastDrop(manager, channel, delivery, context) {
  const { envelope, eventData } = context;
  if (context.messageEventTrace === null)
    context.messageEventTrace = resolveMessageEventTrace(
      envelope.event,
      eventData,
      envelope.sequence,
    );
  manager.logChannelEvent(channel, {
    category: "transport",
    level: "warn",
    event: "agentProxy.channel.broadcast.delivery",
    data: {
      channelKey: channel.key,
      connectionId: delivery.connectionId,
      result: delivery.sendResult.result,
      dropReason: delivery.sendResult.reason,
      ...context.messageEventTrace,
    },
  });
}

function rememberDeliveredSequence(channel, subscriberSocket, envelope) {
  if (envelope.event === TURN_LIFECYCLE_WIRE_EVENT) return;
  if (isTransientMessageEvent(envelope.data)) return;
  subscriberSocket.__agentProxyLastSequenceByChannel[channel.key] = envelope.sequence;
}

function deliverBroadcastToSubscriber(manager, channel, subscriberSocket, context) {
  const connectionId = subscriberSocket.__agentProxySocketId;
  const sendResult = manager.sendChannelEvent(channel, subscriberSocket, context.envelope);
  const accepted = isAcceptedChannelDelivery(sendResult);
  const delivery = { subscriberSocket, connectionId, sendResult, accepted };
  if (context.terminalLifecycle) logTerminalDelivery(manager, channel, delivery, context);
  if (!accepted) {
    logBroadcastDrop(manager, channel, delivery, context);
    return;
  }
  manager.recordSuccessfulDataPlaneOperation("deliveries");
  rememberDeliveredSequence(channel, subscriberSocket, context.envelope);
}

class SubscriberBroadcastMethods {
  attachSubscriber(channel, socket, { sendStateSnapshot = true } = {}) {
    if (channel.subscribers.has(socket)) return;
    channel.subscribers.add(socket);
    socket.__agentProxyChannelKeys.add(channel.key);
    socket.__agentProxyLastSequenceByChannel[channel.key] = 0;
    if (sendStateSnapshot) this.sendChannelStateSnapshot(channel, socket);
  }

  detachSocketFromAllChannels(socket) {
    this.clearPendingLifecycleDeliveries(socket);
    for (const channelKey of socket.__agentProxyChannelKeys) {
      const channel = this.channelStore.get(channelKey);
      if (!channel) continue;
      channel.subscribers.delete(socket);
      channel.updatedAtMs = nowMs();
      if (!channel.subscribers.size && channel.retention.terminalStatus) {
        channel.retention.cleanupAfterMs = nowMs() + TIME_THRESHOLDS.agentProxy.channelRetentionMs;
      }
    }
    for (const channelKey of socket.__agentProxyChannelKeys) {
      delete socket.__agentProxyLastSequenceByChannel[channelKey];
    }
    socket.__agentProxyChannelKeys.clear();
  }

  clearChannelLifecycleDeliveries(socket, channelKey) {
    for (const delivery of [...socket.__agentProxyPendingLifecycleDeliveries.values()]) {
      if (delivery.channel.key === channelKey)
        this._removePendingLifecycleDelivery(socket, delivery);
    }
  }

  clearPendingLifecycleDeliveries(socket) {
    const pendingDeliveries = socket.__agentProxyPendingLifecycleDeliveries;
    for (const delivery of pendingDeliveries.values()) {
      clearTimeout(delivery.timer);
    }
    const cleared = pendingDeliveries.size;
    pendingDeliveries.clear();
    socket.__agentProxyLifecycleDeliveriesByTurn.clear();
    return cleared;
  }

  acknowledgeTurnLifecycleDelivery(socket, receipt) {
    const validation = validateTurnLifecycleReceipt(receipt);
    if (!validation.valid) {
      return { acknowledged: false, reason: validation.errors.join(",") };
    }
    const delivery = socket.__agentProxyPendingLifecycleDeliveries.get(receipt.eventId);
    if (!delivery) return { acknowledged: false, reason: "delivery_not_pending" };
    if (receipt.sessionId !== delivery.sessionId || receipt.turnScopeId !== delivery.turnScopeId) {
      return { acknowledged: false, reason: "delivery_scope_mismatch" };
    }
    this._removePendingLifecycleDelivery(socket, delivery);
    this.recordSuccessfulDataPlaneOperation("lifecycleReceipts");
    if (isTerminalTurnEvent(delivery.eventType)) {
      this.logSessionEvent(delivery.channel, {
        category: "transport",
        event: "agentProxy.channel.terminalLifecycle.receipt",
        persistenceScope: delivery.persistenceScope,
        sessionId: delivery.sessionId,
        dialogProcessId: delivery.dialogProcessId,
        turnScopeId: delivery.turnScopeId,
        data: {
          connectionId: socket.__agentProxySocketId,
          eventId: delivery.eventId,
          eventType: delivery.eventType,
          lifecycleSequence: delivery.lifecycleSequence,
          transportSequence: delivery.transportSequence,
          attempts: delivery.attempts,
          result: "acknowledged",
        },
      });
    }
    socket.__agentProxyLastSequenceByChannel[delivery.channel.key] = Math.max(
      socket.__agentProxyLastSequenceByChannel[delivery.channel.key],
      delivery.transportSequence,
    );
    return {
      acknowledged: true,
      reason: "",
      receipt: {
        channel: delivery.channel,
        eventId: delivery.eventId,
        eventType: delivery.eventType,
        sessionId: delivery.sessionId,
        dialogProcessId: delivery.dialogProcessId,
        turnScopeId: delivery.turnScopeId,
        lifecycleSequence: delivery.lifecycleSequence,
        transportSequence: delivery.transportSequence,
        attempts: delivery.attempts,
      },
    };
  }

  sendChannelEvent(channel, targetSocket, envelope) {
    const deliveryEnvelope = this.projectChannelEventForDelivery(channel, envelope);
    if (envelope.event !== TURN_LIFECYCLE_WIRE_EVENT) {
      return this._writeSocketFrame(targetSocket, deliveryEnvelope);
    }
    const eventEnvelope = envelope.data;
    const eventData = eventEnvelope.payload;
    const { eventId, sessionId, turnScopeId } = eventEnvelope.identity;
    const pendingDeliveries = targetSocket.__agentProxyPendingLifecycleDeliveries;
    if (pendingDeliveries.has(eventId)) return { result: "sent", reason: "awaiting_receipt" };
    const turnKey = `${channel.key}\u0000${sessionId}\u0000${turnScopeId}`;
    const lifecycleSequence = eventEnvelope.ordering.sequence;
    const inFlight = targetSocket.__agentProxyLifecycleDeliveriesByTurn.get(turnKey);
    if (inFlight && inFlight.lifecycleSequence >= lifecycleSequence) {
      return { result: LIFECYCLE_SUPERSEDED, reason: "newer_lifecycle_in_flight" };
    }
    if (inFlight) {
      this._removePendingLifecycleDelivery(targetSocket, inFlight);
      this.logSessionEvent(channel, {
        category: "transport",
        event: "agentProxy.channel.lifecycle.superseded",
        persistenceScope: envelope.persistenceScope,
        sessionId,
        dialogProcessId: text(eventData.dialogProcessId),
        turnScopeId,
        data: {
          connectionId: targetSocket.__agentProxySocketId,
          supersededEventId: inFlight.eventId,
          supersededEventType: inFlight.eventType,
          supersededLifecycleSequence: inFlight.lifecycleSequence,
          eventId,
          eventType: text(eventData.eventType),
          lifecycleSequence,
        },
      });
    }
    const delivery = {
      channel,
      envelope: deliveryEnvelope,
      eventId,
      eventType: text(eventData.eventType),
      persistenceScope: envelope.persistenceScope,
      sessionId,
      turnScopeId,
      dialogProcessId: text(eventData.dialogProcessId),
      lifecycleSequence,
      transportSequence: envelope.sequence,
      turnKey,
      attempts: 0,
      timer: null,
    };
    pendingDeliveries.set(eventId, delivery);
    targetSocket.__agentProxyLifecycleDeliveriesByTurn.set(turnKey, delivery);
    return this._deliverPendingLifecycle(targetSocket, delivery);
  }

  projectChannelEventForDelivery(channel, envelope) {
    return createAgentChannelFrame({
      event: envelope.event,
      data: envelope.data,
      channelSessionId: channel.identity.sessionId,
    });
  }

  _deliverPendingLifecycle(targetSocket, delivery) {
    delivery.attempts += 1;
    const sendResult = this._writeSocketFrame(targetSocket, delivery.envelope);
    if (sendResult.result !== "sent") {
      this._removePendingLifecycleDelivery(targetSocket, delivery);
      return sendResult;
    }
    if (targetSocket.__agentProxyPendingLifecycleDeliveries.get(delivery.eventId) !== delivery) {
      return sendResult;
    }
    delivery.timer = setTimeout(
      () => this._retryPendingLifecycleDelivery(targetSocket, delivery.eventId),
      TIME_THRESHOLDS.agentProxy.turnLifecycleReceiptTimeoutMs,
    );
    delivery.timer.unref?.();
    return sendResult;
  }

  _removePendingLifecycleDelivery(targetSocket, delivery) {
    if (delivery.timer) clearTimeout(delivery.timer);
    delivery.timer = null;
    targetSocket.__agentProxyPendingLifecycleDeliveries.delete(delivery.eventId);
    const byTurn = targetSocket.__agentProxyLifecycleDeliveriesByTurn;
    if (byTurn.get(delivery.turnKey) === delivery) {
      byTurn.delete(delivery.turnKey);
    }
  }

  _retryPendingLifecycleDelivery(targetSocket, eventId) {
    const delivery = targetSocket.__agentProxyPendingLifecycleDeliveries.get(eventId);
    if (!delivery) return false;
    if (delivery.timer) {
      clearTimeout(delivery.timer);
      delivery.timer = null;
    }
    if (delivery.attempts >= TURN_THRESHOLDS.transport.turnLifecycleDeliveryMaxAttempts) {
      this.logSessionEvent(delivery.channel, {
        category: "transport",
        level: "error",
        event: "agentProxy.channel.lifecycleReceipt.exhausted",
        persistenceScope: delivery.persistenceScope,
        sessionId: delivery.sessionId,
        dialogProcessId: delivery.dialogProcessId,
        turnScopeId: delivery.turnScopeId,
        data: {
          eventId: delivery.eventId,
          eventType: delivery.eventType,
          lifecycleSequence: delivery.lifecycleSequence,
          transportSequence: delivery.transportSequence,
          attempts: delivery.attempts,
          connectionId: targetSocket.__agentProxySocketId,
        },
      });
      this.clearPendingLifecycleDeliveries(targetSocket);
      try {
        targetSocket.close(1011, "lifecycle_receipt_timeout");
      } catch (error) {
        console.warn("[agent-proxy] lifecycle timeout socket close failed", error);
      }
      return false;
    }
    if (isTerminalTurnEvent(delivery.eventType)) {
      this.logSessionEvent(delivery.channel, {
        category: "transport",
        level: "warn",
        event: "agentProxy.channel.terminalLifecycle.receiptTimeout",
        persistenceScope: delivery.persistenceScope,
        sessionId: delivery.sessionId,
        dialogProcessId: delivery.dialogProcessId,
        turnScopeId: delivery.turnScopeId,
        data: {
          eventId: delivery.eventId,
          eventType: delivery.eventType,
          lifecycleSequence: delivery.lifecycleSequence,
          transportSequence: delivery.transportSequence,
          attempt: delivery.attempts,
          connectionId: targetSocket.__agentProxySocketId,
        },
      });
    }
    return this._deliverPendingLifecycle(targetSocket, delivery).result === "sent";
  }

  replayChannelEvents(channel, targetSocket, lastSequence) {
    for (const eventEnvelope of channel.eventJournal.after(lastSequence)) {
      if (
        eventEnvelope.event === INTERACTION_EVENT_TYPE.REQUEST &&
        !isTerminalInteractionLifecycle(eventEnvelope.data.payload.lifecycle) &&
        !channel.pendingInteractionRequests.has(eventEnvelope.data.payload.requestId)
      )
        continue;
      const sendResult = this.sendChannelEvent(channel, targetSocket, eventEnvelope);
      if (
        !isAcceptedChannelDelivery(sendResult) ||
        eventEnvelope.event === TURN_LIFECYCLE_WIRE_EVENT
      ) {
        continue;
      }
      targetSocket.__agentProxyLastSequenceByChannel[channel.key] = eventEnvelope.sequence;
    }
  }

  syncSocketToChannelTail(channel, targetSocket) {
    targetSocket.__agentProxyLastSequenceByChannel[channel.key] = channel.eventJournal.sequence;
  }

  broadcastChannelEvent(channel, envelope) {
    const context = resolveBroadcastContext(envelope);
    if (!channel.subscribers.size && context.terminalLifecycle) {
      logTerminalDeliveryDeferred(this, channel, context);
    }
    this.recordSuccessfulDataPlaneOperation("broadcasts");
    for (const subscriberSocket of channel.subscribers) {
      if (bufferForReconnect(this, channel, subscriberSocket, context)) continue;
      deliverBroadcastToSubscriber(this, channel, subscriberSocket, context);
    }
  }

  broadcastChannelState(channel, stateItem) {
    this.broadcastChannelEvent(channel, {
      sequence: channel.eventJournal.sequence,
      event: AGENT_TRANSPORT_EVENT.CHANNEL_STATE,
      data: stateItem,
    });
  }

  sendChannelStateSnapshot(channel, targetSocket) {
    for (const envelope of this.buildChannelStateSnapshot(channel)) {
      this.sendChannelEvent(channel, targetSocket, envelope);
    }
  }

  buildChannelStateSnapshot(channel) {
    const stateList = Array.from(channel.conversationStateByScope.values()).sort(
      (left, right) => left.updatedAtMs - right.updatedAtMs,
    );
    return stateList.map((stateItem) => ({
      event: AGENT_TRANSPORT_EVENT.CHANNEL_STATE,
      data: stateItem,
    }));
  }

  sendSocketEvent(targetSocket, envelope) {
    return this._writeSocketFrame(targetSocket, createAgentDirectFrame(envelope));
  }

  _writeSocketFrame(targetSocket, frame) {
    if (targetSocket.readyState !== this.WebSocket.OPEN) {
      return { result: "skipped", reason: "socket_not_open" };
    }
    if (
      Number(targetSocket.bufferedAmount || 0) >
      LENGTH_THRESHOLDS.agentProxy.webSocketMaxBufferedBytes
    ) {
      try {
        targetSocket.close(1008, "slow_consumer");
      } catch (error) {
        console.warn("[agent-proxy] slow consumer socket close failed", error);
      }
      return { result: "skipped", reason: "backpressure_limit" };
    }
    try {
      targetSocket.send(JSON.stringify(frame));
      return { result: "sent", reason: "" };
    } catch (error) {
      return {
        result: "failed",
        reason: text(error?.name) || "send_error",
      };
    }
  }

  sendSocketError(targetSocket, { code, params, identity }) {
    this.sendSocketEvent(targetSocket, {
      event: AGENT_TRANSPORT_EVENT.ERROR,
      data: createAgentTransportError({
        code,
        message: localizeAgentProxyError(code, targetSocket.__agentProxyLocale, params),
        identity,
        occurredAt: new Date().toISOString(),
      }),
    });
  }

  broadcastChannelError(channel, code) {
    const errorEnvelope = this.pushChannelEvent(
      channel,
      AGENT_TRANSPORT_EVENT.CHANNEL_ERROR,
      createAgentTransportError({
        code,
        message: localizeAgentProxyError(code, channel.locale),
        identity: { sessionId: channel.identity.sessionId },
        occurredAt: new Date().toISOString(),
      }),
    );
    this.broadcastChannelEvent(channel, errorEnvelope);
  }
}

export const subscriberbroadcastMethods = Object.getOwnPropertyDescriptors(
  SubscriberBroadcastMethods.prototype,
);
delete subscriberbroadcastMethods.constructor;
