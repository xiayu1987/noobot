/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isCanonicalText, isPlainObject, text } from "@noobot/shared/value";
import {
  ACTIVITY_EVENT_TYPES,
  MESSAGE_EVENT_TYPE,
  isTransientMessageEvent,
} from "./message-event.js";

const ACTIVITY_WIRE_EVENT_TYPES = Object.freeze(
  new Set([...ACTIVITY_EVENT_TYPES, MESSAGE_EVENT_TYPE.ACTIVITY_DELTA]),
);

export const ACTIVITY_TIMELINE_ERROR_CODE = Object.freeze({
  FACT_INVALID: "ACTIVITY_TIMELINE_FACT_INVALID",
});

export const ACTIVITY_TIMELINE_FACT_FIELDS = Object.freeze(
  new Set([
    "eventId",
    "eventType",
    "text",
    "activityKind",
    "purpose",
    "pluginFlow",
    "chain",
    "relayCorrelationId",
    "sequence",
    "sequenceScopeId",
    "sequenceDomain",
    "authority",
    "timestamp",
    "sessionId",
    "dialogProcessId",
    "turnScopeId",
    "presentationMessageId",
    "activityId",
    "authorityPosition",
  ]),
);

export function isCanonicalActivityMessageEvent(envelope) {
  return ACTIVITY_WIRE_EVENT_TYPES.has(envelope.payload.eventType);
}

export function isDurableActivityMessageEvent(envelope) {
  return isCanonicalActivityMessageEvent(envelope) && !isTransientMessageEvent(envelope);
}

export function projectCanonicalActivityTimelineEvent(
  envelope,
  { position = 1, authorityPosition = envelope.ordering.authorityPosition } = {},
) {
  if (!isCanonicalActivityMessageEvent(envelope)) return null;
  const { identity, ordering, payload } = envelope;
  const isDelta = isTransientMessageEvent(envelope);
  const fact = {
    eventId: text(identity.eventId),
    eventType: text(isDelta ? payload.activityEventType : payload.eventType),
    text: payload.text,
    activityKind: text(payload.activityKind),
    purpose: text(payload.purpose),
    pluginFlow: text(payload.pluginFlow),
    chain: text(payload.chain),
    relayCorrelationId: text(payload.relayCorrelationId),
    sequence: isDelta ? Math.max(1, position) : Number(ordering.sequence),
    sequenceScopeId: text(ordering.scopeId),
    sequenceDomain: text(ordering.domain),
    authority: "authoritative",
    timestamp: text(envelope.occurredAt),
    sessionId: text(identity.sessionId),
    dialogProcessId: text(payload.dialogProcessId),
    turnScopeId: text(identity.turnScopeId),
    presentationMessageId: text(payload.presentationMessageId),
  };
  if (isDelta) fact.authorityPosition = null;
  else if (authorityPosition !== undefined) fact.authorityPosition = authorityPosition;
  const activityId = text(payload.activityId);
  if (activityId) fact.activityId = activityId;
  return Object.freeze(fact);
}

export function compareCanonicalActivityOrder(left, right) {
  if (left.authorityPosition === null || right.authorityPosition === null) {
    if (left.authorityPosition === right.authorityPosition) return 0;
    return left.authorityPosition === null ? 1 : -1;
  }
  if (Number.isSafeInteger(left.authorityPosition) && Number.isSafeInteger(right.authorityPosition))
    return left.authorityPosition - right.authorityPosition;
  if (
    left.sequenceDomain === right.sequenceDomain &&
    left.sequenceScopeId === right.sequenceScopeId
  )
    return left.sequence - right.sequence;
  throw Object.assign(new TypeError("cross-scope activity order requires authority positions"), {
    code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID,
  });
}

function insertBySequence(timeline, fact) {
  let index = timeline.length;
  while (index > 0 && compareCanonicalActivityOrder(timeline[index - 1], fact) > 0) {
    index -= 1;
  }
  timeline.splice(index, 0, fact);
  return timeline;
}

function replaceSameEventFact(next, sameEventIndex, envelope, isDelta) {
  if (isDelta) return next;
  next.splice(sameEventIndex, 1);
  return insertBySequence(next, projectCanonicalActivityTimelineEvent(envelope));
}

function mergeActivityFact(next, envelope, isDelta) {
  const activityId = text(envelope.payload.activityId);
  const activityIndex = activityId ? next.findIndex((item) => item.activityId === activityId) : -1;
  const previous = activityIndex >= 0 ? next[activityIndex] : null;
  if (isDelta && envelope.payload.reset === true) {
    if (previous?.authorityPosition === null) next.splice(activityIndex, 1);
    return next;
  }
  const tail = next.length ? next[next.length - 1].sequence : 0;
  const fact = projectCanonicalActivityTimelineEvent(envelope, {
    position: previous ? previous.sequence : tail,
  });
  if (!previous) return insertBySequence(next, fact);
  if (isDelta && previous.authorityPosition !== null) return next;
  if (
    !isDelta &&
    previous.authorityPosition !== null &&
    compareCanonicalActivityOrder(fact, previous) < 0
  )
    return next;

  next.splice(activityIndex, 1);
  return insertBySequence(
    next,
    isDelta ? Object.freeze({ ...fact, text: `${previous.text}${fact.text}` }) : fact,
  );
}

export function reduceCanonicalActivityTimeline(timeline, envelope) {
  const next = [...timeline];
  if (!isCanonicalActivityMessageEvent(envelope)) return next;
  const eventId = envelope.identity.eventId;
  const isDelta = isTransientMessageEvent(envelope);
  const sameEventIndex = next.findIndex((item) => item.eventId === eventId);
  if (sameEventIndex >= 0) return replaceSameEventFact(next, sameEventIndex, envelope, isDelta);
  return mergeActivityFact(next, envelope, isDelta);
}

export function isCanonicalActivityTimelineFact(value) {
  return Boolean(
    isPlainObject(value) &&
    text(value.eventId) &&
    ACTIVITY_EVENT_TYPES.has(text(value.eventType)) &&
    typeof value.text === "string" &&
    isCanonicalText(value.activityId) &&
    isCanonicalText(value.activityKind) &&
    (value.authorityPosition === undefined ||
      value.authorityPosition === null ||
      (Number.isSafeInteger(value.authorityPosition) && value.authorityPosition > 0)) &&
    Number.isInteger(value.sequence) &&
    value.sequence > 0 &&
    text(value.sequenceScopeId) &&
    text(value.sequenceDomain) &&
    text(value.authority) === "authoritative" &&
    text(value.timestamp) &&
    text(value.sessionId) &&
    text(value.turnScopeId) &&
    text(value.presentationMessageId) &&
    Object.keys(value).every((field) => ACTIVITY_TIMELINE_FACT_FIELDS.has(field)),
  );
}

export function resolveStoredActivityTimelineFact(fact, message, committedEvent) {
  if (
    !isCanonicalActivityTimelineFact(fact) ||
    fact.sessionId !== message.sessionId ||
    fact.turnScopeId !== message.turnScopeId
  )
    throw Object.assign(new TypeError("Invalid stored message activity"), {
      code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID,
    });
  if (committedEvent === null && !Number.isSafeInteger(fact.authorityPosition)) return fact;
  if (committedEvent !== null) {
    const { envelope, ordinal } = committedEvent;
    const projected = projectCanonicalActivityTimelineEvent(envelope, {
      authorityPosition: ordinal,
    });
    if (
      Number.isSafeInteger(ordinal) &&
      ordinal > 0 &&
      projected?.eventId === fact.eventId &&
      projected.sessionId === fact.sessionId &&
      projected.turnScopeId === fact.turnScopeId &&
      projected.activityId === fact.activityId &&
      (fact.authorityPosition === undefined || fact.authorityPosition === ordinal)
    )
      return projected;
  }
  throw Object.assign(new TypeError("Activity projection does not match its committed event"), {
    code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID,
  });
}

export function collectCanonicalActivityVersions(facts) {
  const byIdentity = new Map();
  for (const fact of facts) {
    if (!isCanonicalActivityTimelineFact(fact)) {
      throw Object.assign(new TypeError("activity timeline contains a noncanonical fact"), {
        code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID,
      });
    }
    const identity = fact.activityId;
    const previous = byIdentity.get(identity);
    const completesStream = previous?.authorityPosition === null && fact.authorityPosition !== null;
    const resumesStream =
      previous && previous.authorityPosition !== null && fact.authorityPosition === null;
    if (
      !previous ||
      completesStream ||
      (!resumesStream && compareCanonicalActivityOrder(fact, previous) >= 0)
    ) {
      byIdentity.set(identity, fact);
    }
  }
  return [...byIdentity.values()];
}

export function mergeCanonicalActivityTimelines(...timelines) {
  return collectCanonicalActivityVersions(timelines.flat()).sort(compareCanonicalActivityOrder);
}

export function selectMessageActivityTimeline(message) {
  return message.activityTimeline ?? [];
}

export function displayThinkingEventKey(envelope) {
  if (envelope.protocol.family !== "message.timeline") return null;
  const { eventType, activityKind } = envelope.payload;
  if (eventType === MESSAGE_EVENT_TYPE.USER_INTERJECTION) return JSON.stringify([eventType]);
  return isDurableActivityMessageEvent(envelope) ? JSON.stringify([eventType, activityKind]) : null;
}

export function selectCanonicalActivityTimeline(message) {
  return mergeCanonicalActivityTimelines(selectMessageActivityTimeline(message));
}
