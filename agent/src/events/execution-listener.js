/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { createExecutionLogQueue } from "./execution-log-queue.js";
import { classifyExecutionEvent } from "../observability/event-log/log-normalizer.js";
import {
  projectExecutionTransportPayload,
  requireExecutionRouteIdentity,
} from "./transport-payload.js";
import { AGENT_RUN_EVENT, AGENT_RUN_EVENTS } from "./run-event.js";
import { EVENT_FAMILY, validateProtocolEvent } from "@noobot/event-protocol";
import { isTransientMessageEvent } from "@noobot/event-protocol/message-event";
import { text, isFunction } from "@noobot/shared/value";

function projectExecutionLogRecord(event = "", data = {}) {
  if (event !== AGENT_RUN_EVENT.AUTHORITY_EVENT_COMMITTED) return { event, data };
  const envelope = data?.envelope;
  const validation = validateProtocolEvent(envelope);
  if (!validation.valid) {
    throw new TypeError(`invalid committed authority event: ${validation.errors.join(",")}`);
  }
  if (validation.descriptor?.family !== EVENT_FAMILY.MESSAGE_TIMELINE) return { event, data };
  if (!Number.isFinite(data.persistDurationMs) || data.persistDurationMs < 0) {
    throw new TypeError("committed message event requires persistDurationMs");
  }
  return {
    event: envelope.payload.eventType,
    data: {
      ...envelope.payload,
      persistDurationMs: data.persistDurationMs,
      eventId: envelope.identity.eventId,
      executionId: envelope.identity.executionId,
      sequence: envelope.ordering.sequence,
      sequenceDomain: envelope.ordering.domain,
      sequenceScopeId: envelope.ordering.scopeId,
      timestamp: envelope.occurredAt,
      authority: "authoritative",
    },
  };
}

function summarizeTiming(values = []) {
  if (!values.length) return { n: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (ratio) =>
    Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))].toFixed(2));
  return {
    n: sorted.length,
    p50: pick(0.5),
    p90: pick(0.9),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    totalMs: Number(sorted.reduce((sum, value) => sum + value, 0).toFixed(1)),
  };
}

function summarizeDelivery(event, data, deliveryRoute) {
  const { attachments, transferEnvelopes } = data;
  return {
    sourceEvent: event,
    eventId: text(data?.envelope?.identity?.eventId),
    eventType: text(data?.envelope?.identity?.eventType || event),
    route: {
      sessionId: deliveryRoute.sessionId,
      parentSessionId: deliveryRoute.parentSessionId,
      dialogProcessId: deliveryRoute.dialogProcessId,
      turnScopeId: deliveryRoute.turnScopeId,
    },
    presentationMessageId: text(data?.presentationMessageId),
    sequence: Number(data?.envelope?.ordering?.sequence || 0),
    contentLength: String(data?.text || data?.content || "").length,
    attachmentCount: Array.isArray(attachments) ? attachments.length : 0,
    transferEnvelopeCount: Array.isArray(transferEnvelopes) ? transferEnvelopes.length : 0,
  };
}

function requireSuccessfulFlush(deliveryFailures, persistenceFailures) {
  const errors = [];
  if (deliveryFailures.length > 0) {
    const error = new Error(`event upstream delivery failed: ${deliveryFailures[0].error}`);
    error.code = "EVENT_UPSTREAM_DELIVERY_FAILED";
    error.failures = [...deliveryFailures];
    errors.push(error);
  }
  if (persistenceFailures.length > 0) {
    const error = new Error(`execution log persistence failed: ${persistenceFailures[0].error}`, {
      cause: persistenceFailures[0].cause,
    });
    error.code = "EXECUTION_LOG_PERSISTENCE_FAILED";
    error.failures = persistenceFailures.map(({ cause: _cause, ...failure }) => failure);
    errors.push(error);
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    const error = new AggregateError(errors, "execution event delivery and persistence failed");
    error.code = "EXECUTION_EVENT_FLUSH_FAILED";
    throw error;
  }
}

function recordDeliveryFailure(persistence, diagnostic, error, now) {
  const failure = { ...diagnostic, error: error?.message || String(error || "") };
  if (!diagnostic.eventId && !diagnostic.presentationMessageId) return failure;
  const event = "execution_upstream_forward_failed";
  try {
    persistence.append({ event, category: "system", type: event, data: failure, ts: now() });
  } catch (cause) {
    persistence.recordFailure(event, cause);
  }
  return failure;
}

export function createExecutionEventListener({
  sessionManager,
  userId,
  sessionId,
  parentSessionId,
  turnScopeId,
  dialogProcessId,
  persistenceScope,
  upstream = null,
  now,
}) {
  if (!isFunction(sessionManager?.appendExecutionLogs)) {
    throw new TypeError("sessionManager.appendExecutionLogs is required");
  }
  if (!isFunction(now)) {
    throw new TypeError("execution event listener requires now function");
  }
  if (upstream !== null && !isFunction(upstream.onEvent)) {
    throw new TypeError("execution event upstream requires an onEvent port");
  }

  if (persistenceScope === undefined) {
    throw new TypeError("execution event listener requires an explicit persistenceScope");
  }
  const route = requireExecutionRouteIdentity({
    userId,
    sessionId,
    parentSessionId,
    dialogProcessId,
    turnScopeId,
  });
  const persistence = createExecutionLogQueue({ sessionManager, route, persistenceScope });
  const appendExecutionLog = persistence.append;
  const persistenceFailures = persistence.failures;
  let deliveryTail = Promise.resolve();
  let timingTail = Promise.resolve();
  const deliveryFailures = [];
  const deliveryTiming =
    upstream && isFunction(upstream.onDeliveryTiming) ? { queueWaitMs: [], runMs: [] } : null;

  const stampExecutionLogTime = () => now();

  const forwardsSourceRoute = isFunction(upstream?.forwardEvent);
  const forwardUpstream = ({ event, data, route: deliveryRoute }) => {
    const delivery = forwardsSourceRoute
      ? { event, data, route: deliveryRoute }
      : { event, data: projectExecutionTransportPayload({ data, route: deliveryRoute }) };
    const diagnostic = summarizeDelivery(event, data, deliveryRoute);
    const enqueuedAt = deliveryTiming ? performance.now() : 0;
    const task = deliveryTail.then(async () => {
      const startedAt = deliveryTiming ? performance.now() : 0;
      deliveryTiming?.queueWaitMs.push(startedAt - enqueuedAt);
      try {
        if (!upstream) return undefined;
        const result = forwardsSourceRoute
          ? await upstream.forwardEvent(delivery)
          : await upstream.onEvent(delivery);
        if (result === false) {
          const error = new Error("upstream rejected event delivery");
          error.code = "EVENT_UPSTREAM_DELIVERY_REJECTED";
          throw error;
        }
        return result;
      } catch (error) {
        deliveryFailures.push(recordDeliveryFailure(persistence, diagnostic, error, now));
        return false;
      } finally {
        deliveryTiming?.runMs.push(performance.now() - startedAt);
      }
    });
    deliveryTail = task;
    return task;
  };

  const forwardEvent = (evt = {}) => {
    return forwardUpstream({
      event: evt?.event || "",
      data: evt?.data || {},
      route: requireExecutionRouteIdentity(evt?.route),
    });
  };

  return {
    flush: async () => {
      let delivery;
      let persisted;
      let timing;
      do {
        delivery = deliveryTail;
        await delivery;
        persisted = persistence.tail;
        await persistence.flush();
        if (deliveryTiming && deliveryTiming.queueWaitMs.length > 0) {
          const summary = {
            sessionId: route.sessionId,
            turnScopeId: route.turnScopeId,
            dialogProcessId: route.dialogProcessId,
            queueWaitMs: summarizeTiming(deliveryTiming.queueWaitMs),
            runMs: summarizeTiming(deliveryTiming.runMs),
          };
          deliveryTiming.queueWaitMs = [];
          deliveryTiming.runMs = [];
          timingTail = timingTail.then(async () => {
            try {
              await upstream.onDeliveryTiming(summary);
            } catch (cause) {
              deliveryFailures.push({
                sourceEvent: "execution_delivery_timing",
                error: cause?.message || String(cause),
              });
            }
          });
        }
        timing = timingTail;
        await timing;
      } while (
        delivery !== deliveryTail ||
        persisted !== persistence.tail ||
        timing !== timingTail
      );

      requireSuccessfulFlush(deliveryFailures, persistenceFailures);
    },
    forwardEvent,
    onEvent: (evt = {}) => {
      const event = evt?.event || "";
      const data = evt?.data || {};
      const transient = isTransientMessageEvent(data?.envelope);
      const waitForPersistence = !transient && persistence.backpressured;

      if (!transient) {
        const executionRecord = projectExecutionLogRecord(event, data);
        const { category, type } = classifyExecutionEvent(executionRecord.event);
        appendExecutionLog({
          event: executionRecord.event,
          category,
          type,
          data: executionRecord.data,
          ts: stampExecutionLogTime(),
        });
      }

      const delivery = AGENT_RUN_EVENTS.has(event)
        ? forwardUpstream({ event, data, route })
        : undefined;
      if (!waitForPersistence) return delivery;
      return Promise.all([persistence.flush(), delivery]).then(([, result]) => result);
    },
  };
}
