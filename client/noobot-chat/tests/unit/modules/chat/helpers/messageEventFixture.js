/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EVENT_FAMILY, EVENT_PROTOCOL_NAME, EVENT_PROTOCOL_VERSION } from "@noobot/event-protocol";
import {
  isTransientMessageEventType,
  MESSAGE_EVENT_SEQUENCE_DOMAIN,
  MESSAGE_EVENT_WIRE_EVENT,
  TRANSIENT_MESSAGE_EVENT_SEQUENCE,
} from "@noobot/event-protocol/message-event";
import { projectCanonicalActivityTimelineEvent } from "@noobot/event-protocol/activity-timeline";

const IDENTITY_FIELDS = new Set(["eventId", "sessionId", "turnScopeId"]);
const CAUSALITY_FIELDS = new Set(["commandId", "causationId", "correlationId"]);
const ORDERING_FIELDS = new Set([
  "sequence",
  "sequenceDomain",
  "sequenceScopeId",
  "authorityPosition",
]);
const FORBIDDEN_FIELDS = ["messageId", "revision", "aggregateVersion"];

export function canonicalMessageEvent(overrides = {}) {
  for (const field of FORBIDDEN_FIELDS) {
    if (Object.hasOwn(overrides, field)) {
      throw new Error(`canonicalMessageEvent: ${field} is not a message event field`);
    }
  }
  const eventType = overrides.eventType || "tool_call_start";

  const transient = isTransientMessageEventType(eventType);
  const values = {
    eventId: transient ? `evt-transient-${overrides.sequence ?? 1}` : "evt-1",
    eventType,
    sessionId: "session-1",
    presentationMessageId: "message-1",
    dialogProcessId: "dialog-1",
    sequence: 1,
    occurredAt: "2026-01-01T00:00:00.000Z",
    turnScopeId: "turn-1",
    ...(["thinking", "model_analysis_delta", "activity_delta"].includes(eventType)
      ? {
          activityId: `test-activity:${overrides.eventId ?? overrides.sequence ?? 1}`,
          activityKind: "model_analysis",
        }
      : {}),
    ...(["tool_call_start", "tool_call_end"].includes(eventType)
      ? {
          tool: "read_file",
          toolCallId: "call-1",
          ...(eventType === "tool_call_start" ? { args: {} } : {}),
          ...(eventType === "tool_call_end" ? { durationMs: 5 } : {}),
        }
      : {}),
    ...overrides,
  };
  const payload = {};
  for (const [key, value] of Object.entries(values)) {
    if (
      IDENTITY_FIELDS.has(key) ||
      CAUSALITY_FIELDS.has(key) ||
      ORDERING_FIELDS.has(key) ||
      key === "occurredAt"
    )
      continue;
    payload[key] = value;
  }
  return {
    protocol: {
      name: EVENT_PROTOCOL_NAME,
      version: EVENT_PROTOCOL_VERSION,
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
      schemaVersion: 1,
    },
    identity: {
      eventId: values.eventId,
      eventType: MESSAGE_EVENT_WIRE_EVENT,
      sessionId: values.sessionId,
      turnScopeId: values.turnScopeId,
    },
    causality: Object.fromEntries(
      [...CAUSALITY_FIELDS]
        .filter((field) => values[field] !== undefined)
        .map((field) => [field, values[field]]),
    ),
    ordering: {
      domain: values.sequenceDomain || MESSAGE_EVENT_SEQUENCE_DOMAIN,
      scopeId: values.sequenceScopeId || values.presentationMessageId,
      sequence: transient ? TRANSIENT_MESSAGE_EVENT_SEQUENCE : values.sequence,
      ...(values.authorityPosition === undefined
        ? {}
        : { authorityPosition: values.authorityPosition }),
    },
    producer: { type: "test", id: "client-message-event-fixture" },
    occurredAt: values.occurredAt,
    payload,
  };
}

export function canonicalActivityFact(overrides = {}) {
  const eventType = String(overrides.eventType || "thinking");
  return projectCanonicalActivityTimelineEvent(
    canonicalMessageEvent({
      eventType,
      eventId: "activity-1",
      text: "analysis",
      ...(eventType === "thinking" ? { activityKind: "analysis" } : {}),
      ...overrides,
    }),
  );
}
