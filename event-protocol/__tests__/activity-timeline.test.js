/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVITY_TIMELINE_ERROR_CODE,
  isCanonicalActivityTimelineFact,
  mergeCanonicalActivityTimelines,
  projectCanonicalActivityTimelineEvent,
  reduceCanonicalActivityTimeline,
  resolveStoredActivityTimelineFact,
} from "../src/activity-timeline.js";
import { projectThinkingEventTimeline } from "../src/thinking-detail-projection.js";
import { createEventEnvelope, validateEventEnvelope } from "../src/envelope.js";
import { EVENT_FAMILY, getEventFamily, validateProtocolEvent } from "../src/event-registry.js";
import {
  ACTIVITY_KIND,
  MESSAGE_EVENT_TYPE,
  MESSAGE_EVENT_WIRE_EVENT,
  validateMessageEventPayload,
} from "../src/message-event.js";

function activityEnvelope(overrides = {}, envelopeOverrides = {}) {
  return createEventEnvelope({
    family: EVENT_FAMILY.MESSAGE_TIMELINE,
    schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
    identity: {
      eventId: "activity-1",
      eventType: MESSAGE_EVENT_WIRE_EVENT,
      sessionId: "session-1",
      turnScopeId: "turn-1",
      ...(envelopeOverrides.identity || {}),
    },
    causality: {},
    ordering: {
      domain: "message-event",
      scopeId: "presentation-1",
      sequence: 1,
      ...(envelopeOverrides.ordering || {}),
    },
    producer: { type: "agent", id: "agent-1" },
    occurredAt: "2026-09-05T03:39:01.897Z",
    payload: {
      eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      presentationMessageId: "presentation-1",
      dialogProcessId: "dialog-1",
      activityId: "activity-1",
      activityKind: ACTIVITY_KIND.MAIN_MODEL_ANALYSIS,
      text: "先确认当前真实状态。",
      ...overrides,
    },
  });
}

test("authority positions order scopes and versions independently of local sequence or wall clock", () => {
  const oldEnvelope = activityEnvelope(
    { text: "old" },
    { ordering: { sequence: 80, scopeId: "old-scope", authorityPosition: 9 } },
  );
  const newEnvelope = activityEnvelope(
    { text: "new" },
    {
      identity: { eventId: "new-event" },
      ordering: { sequence: 1, scopeId: "new-scope", authorityPosition: 10 },
    },
  );
  const old = projectCanonicalActivityTimelineEvent(oldEnvelope);
  const current = projectCanonicalActivityTimelineEvent(newEnvelope);
  for (const facts of [
    [old, current],
    [current, old],
  ]) {
    assert.deepEqual(mergeCanonicalActivityTimelines(facts), [current]);
    assert.deepEqual(
      projectThinkingEventTimeline(facts.map((fact) => ({ activityTimeline: [fact] })))
        .activityTimeline,
      [current],
    );
  }
  assert.deepEqual(reduceCanonicalActivityTimeline([current], oldEnvelope), [current]);
  const other = { ...current, activityId: "another", eventId: "another" };
  assert.deepEqual(mergeCanonicalActivityTimelines([other], [old]), [old, other]);
  const { authorityPosition: _position, ...unpositioned } = other;
  assert.throws(
    () => mergeCanonicalActivityTimelines([old], [unpositioned]),
    /requires authority positions/,
  );
});

test("stored activity retains its local sequence and acquires a global position only from its own committed event", () => {
  const envelope = activityEnvelope();
  const fact = projectCanonicalActivityTimelineEvent(envelope);
  const message = { sessionId: fact.sessionId, turnScopeId: fact.turnScopeId };
  const event = { envelope, ordinal: 9 };
  assert.equal(resolveStoredActivityTimelineFact(fact, message, null), fact);
  const positioned = resolveStoredActivityTimelineFact(fact, message, event);
  assert.deepEqual(positioned, { ...fact, authorityPosition: 9 });
  const invalid = { code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID };
  assert.throws(() => resolveStoredActivityTimelineFact(positioned, message, null), invalid);
  assert.throws(
    () => resolveStoredActivityTimelineFact(positioned, message, { ...event, ordinal: 10 }),
    invalid,
  );
  assert.throws(
    () => resolveStoredActivityTimelineFact({ ...fact, eventId: "other" }, message, event),
    invalid,
  );
  assert.throws(
    () => resolveStoredActivityTimelineFact(fact, { ...message, turnScopeId: "other" }, null),
    invalid,
  );
});

test("late activity deltas cannot replace completed analysis in live reduction", () => {
  const completed = projectCanonicalActivityTimelineEvent(
    activityEnvelope({}, { ordering: { authorityPosition: 10 } }),
  );
  const lateDelta = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
      activityEventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      text: "late",
    },
    { identity: { eventId: "late-delta" }, ordering: { sequence: 0 } },
  );
  assert.deepEqual(reduceCanonicalActivityTimeline([completed], lateDelta), [completed]);
});

test("authority positions reject nonpositive, fractional and unsafe values at the envelope boundary", () => {
  const envelope = activityEnvelope();
  for (const authorityPosition of [null, 0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(
      validateEventEnvelope({ ...envelope, ordering: { ...envelope.ordering, authorityPosition } })
        .errors,
      ["invalid_authority_position"],
    );
  }
});

test("long-turn activity projection keeps canonical versions and order without argument expansion", () => {
  const current = projectCanonicalActivityTimelineEvent(
    activityEnvelope({ text: "current" }, { ordering: { sequence: 3 } }),
  );
  const stale = projectCanonicalActivityTimelineEvent(activityEnvelope());
  const other = projectCanonicalActivityTimelineEvent(
    activityEnvelope({ activityId: "other" }, { ordering: { sequence: 2 } }),
  );
  const messages = Array(200000).fill({});
  messages[0] = { activityTimeline: [current] };
  messages[messages.length - 1] = { activityTimeline: [stale, other] };

  assert.deepEqual(projectThinkingEventTimeline(messages), {
    toolTimeline: [],
    activityTimeline: [other, current],
  });
});

test("projects one exact canonical activity fact from an authoritative envelope", () => {
  const fact = projectCanonicalActivityTimelineEvent(activityEnvelope());

  assert.deepEqual(fact, {
    eventId: "activity-1",
    eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
    text: "先确认当前真实状态。",
    activityKind: ACTIVITY_KIND.MAIN_MODEL_ANALYSIS,
    purpose: "",
    pluginFlow: "",
    chain: "",
    relayCorrelationId: "",
    sequence: 1,
    sequenceScopeId: "presentation-1",
    sequenceDomain: "message-event",
    authority: "authoritative",
    timestamp: "2026-09-05T03:39:01.897Z",
    sessionId: "session-1",
    dialogProcessId: "dialog-1",
    turnScopeId: "turn-1",
    presentationMessageId: "presentation-1",
    activityId: "activity-1",
  });
  assert.equal(isCanonicalActivityTimelineFact(fact), true);
  assert.deepEqual(Object.keys(fact).sort(), [
    "activityId",
    "activityKind",
    "authority",
    "chain",
    "dialogProcessId",
    "eventId",
    "eventType",
    "pluginFlow",
    "presentationMessageId",
    "purpose",
    "relayCorrelationId",
    "sequence",
    "sequenceDomain",
    "sequenceScopeId",
    "sessionId",
    "text",
    "timestamp",
    "turnScopeId",
  ]);
});

test("rejects incomplete envelopes and noncanonical activity records", () => {
  assert.deepEqual(
    validateEventEnvelope({
      ...activityEnvelope(),
      ordering: { domain: "message-event", scopeId: "", sequence: 0 },
    }).errors,
    ["missing_ordering_scope"],
  );
  assert.equal(
    isCanonicalActivityTimelineFact({
      eventId: "synthetic-1",
      event: "legacy_alias",
      type: "legacy_alias",
      text: "duplicate",
    }),
    false,
  );
  assert.deepEqual(
    validateMessageEventPayload({
      eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      presentationMessageId: "presentation-1",
      dialogProcessId: "dialog-1",
      activityId: "activity-1",
      activityKind: ACTIVITY_KIND.MAIN_MODEL_ANALYSIS,
    }).errors,
    ["missing_text"],
  );
});

test("reduces repeated event identity to one fact and excludes legacy aliases", () => {
  const first = activityEnvelope();
  const repeated = activityEnvelope({ text: "authoritative replacement" });
  const timeline = reduceCanonicalActivityTimeline(
    reduceCanonicalActivityTimeline([], first),
    repeated,
  );

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].text, "authoritative replacement");
  assert.throws(
    () =>
      mergeCanonicalActivityTimelines(timeline, [
        {
          eventId: "synthetic-1",
          event: "legacy_alias",
          type: "legacy_alias",
          text: "duplicate",
        },
      ]),
    /noncanonical fact/,
  );
});

test("aggregates activity deltas by activity identity without losing token boundaries", () => {
  const first = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
      activityId: "activity-stream-1",
      activityKind: "guidance_analysis",
      activityEventType: MESSAGE_EVENT_TYPE.THINKING,
      text: "先确认 ",
    },
    { identity: { eventId: "delta-1" }, ordering: { sequence: 0 } },
  );
  const second = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
      activityId: "activity-stream-1",
      activityKind: "guidance_analysis",
      activityEventType: MESSAGE_EVENT_TYPE.THINKING,
      text: "当前状态。",
    },
    { identity: { eventId: "delta-2" }, ordering: { sequence: 0 } },
  );

  const timeline = reduceCanonicalActivityTimeline(
    reduceCanonicalActivityTimeline([], first),
    second,
  );
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].activityId, "activity-stream-1");
  assert.equal(timeline[0].text, "先确认 当前状态。");
  assert.equal(timeline[0].eventType, MESSAGE_EVENT_TYPE.THINKING);
});

test("a standalone activity event replaces the fragments streamed under the same activityId", () => {
  const delta = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
      activityId: "activity-main-1",
      activityKind: "main_model_analysis",
      activityEventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      text: "partial ",
    },
    { identity: { eventId: "delta-1" }, ordering: { sequence: 0 } },
  );
  const completed = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      activityId: "activity-main-1",
      activityKind: "main_model_analysis",
      text: "final analysis",
    },
    { identity: { eventId: "completed-1" }, ordering: { sequence: 2 } },
  );

  const timeline = reduceCanonicalActivityTimeline(
    reduceCanonicalActivityTimeline([], delta),
    completed,
  );
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].text, "final analysis");
  assert.equal(timeline[0].eventId, "completed-1");
  assert.equal(timeline[0].eventType, MESSAGE_EVENT_TYPE.MODEL_ANALYSIS);
});

test("merging snapshots keeps one fact per activityId with the latest sequence", () => {
  const streaming = projectCanonicalActivityTimelineEvent(
    activityEnvelope(
      {
        eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
        activityId: "activity-main-1",
        activityKind: "main_model_analysis",
        activityEventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
        text: "partial",
      },
      { identity: { eventId: "delta-1" }, ordering: { sequence: 0 } },
    ),
  );
  const completed = projectCanonicalActivityTimelineEvent(
    activityEnvelope(
      {
        eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
        activityId: "activity-main-1",
        activityKind: ACTIVITY_KIND.MAIN_MODEL_ANALYSIS,
        text: "final analysis",
      },
      { identity: { eventId: "completed-1" }, ordering: { sequence: 2 } },
    ),
  );

  assert.deepEqual(mergeCanonicalActivityTimelines([completed], [streaming]), [completed]);
  assert.deepEqual(mergeCanonicalActivityTimelines([streaming], [completed]), [completed]);
});

test("activity deltas without activity identity are rejected at the protocol entry", () => {
  const invalidDelta = activityEnvelope(
    {
      eventType: MESSAGE_EVENT_TYPE.ACTIVITY_DELTA,
      activityId: "",
      activityKind: "main_model_analysis",
      activityEventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      text: "orphan",
    },
    { identity: { eventId: "delta-invalid" }, ordering: { sequence: 0 } },
  );
  assert.deepEqual(validateProtocolEvent(invalidDelta).errors, ["missing_activity_id"]);
});

test("only standalone activity events are durable; activity deltas are transport fragments", async () => {
  const { isCanonicalActivityMessageEvent, isDurableActivityMessageEvent } =
    await import("../src/activity-timeline.js");
  const { createEventEnvelope, EVENT_FAMILY } = await import("../src/index.js");
  const { MESSAGE_EVENT_WIRE_EVENT, isTransientMessageEventType } =
    await import("../src/message-event.js");
  const envelope = (eventId, eventType, payload = {}) =>
    createEventEnvelope({
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
      schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
      identity: {
        eventId,
        eventType: MESSAGE_EVENT_WIRE_EVENT,
        sessionId: "session-1",
        turnScopeId: "turn-1",
      },
      causality: {},
      ordering: {
        domain: "message-event",
        scopeId: "p-1",
        sequence: isTransientMessageEventType(eventType) ? 0 : 1,
      },
      producer: { type: "agent", id: "agent-1" },
      occurredAt: "2026-09-05T03:39:01.000Z",
      payload: { eventType, presentationMessageId: "p-1", dialogProcessId: "d-1", ...payload },
    });
  const delta = envelope("d", "activity_delta", {
    activityId: "a",
    activityKind: "main_model_analysis",
    activityEventType: "model_analysis_delta",
    text: "x",
  });
  assert.equal(isCanonicalActivityMessageEvent(delta), true);
  assert.equal(isDurableActivityMessageEvent(delta), false);
  assert.equal(
    isDurableActivityMessageEvent(
      envelope("c", "model_analysis_delta", {
        activityId: "a",
        activityKind: "main_model_analysis",
        text: "x",
      }),
    ),
    true,
  );
  assert.equal(
    isDurableActivityMessageEvent(
      envelope("t", "thinking", {
        activityId: "t",
        activityKind: "guidance_analysis",
        text: "x",
      }),
    ),
    true,
  );
  assert.equal(
    isDurableActivityMessageEvent(envelope("u", "tool_call_end", { toolCallId: "c" })),
    false,
  );
});

test("canonical activity facts require an integer sequence", () => {
  const fact = projectCanonicalActivityTimelineEvent(activityEnvelope());

  assert.equal(isCanonicalActivityTimelineFact({ ...fact, sequence: "1" }), false);
  assert.equal(isCanonicalActivityTimelineFact({ ...fact, sequence: 1.5 }), false);
  assert.throws(
    () => mergeCanonicalActivityTimelines([{ ...fact, sequence: "1" }]),
    /noncanonical fact/,
  );
});

test("invalid activity facts expose a protocol error without repairing the input", () => {
  const valid = projectCanonicalActivityTimelineEvent(activityEnvelope());
  const { activityId: _activityId, ...missingIdentity } = valid;
  for (const fact of [missingIdentity, { ...valid, sequence: "1" }, null]) {
    const before = structuredClone(fact);
    assert.throws(() => mergeCanonicalActivityTimelines([fact]), {
      name: "TypeError",
      code: ACTIVITY_TIMELINE_ERROR_CODE.FACT_INVALID,
      message: "activity timeline contains a noncanonical fact",
    });
    assert.deepEqual(fact, before);
  }
});
