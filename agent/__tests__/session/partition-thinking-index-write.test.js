/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { THINKING_TOOL_EVENT_LIMIT } from "@noobot/event-protocol/tool-timeline";
import {
  PARTITION_THINKING_TOOL_EVENT_KEY,
  partitionThinkingIndexKey,
} from "@noobot/session-protocol/partition-collections";
import { PARTITION_LIFECYCLE_HEADER } from "@noobot/session-protocol/partition-transaction";
import { preparePartitionAuthorityEvents } from "../../src/session/partition-storage/partition-artifact-events.js";
import {
  bindPartitionThinkingIndex,
  indexPartitionThinkingEvent,
} from "../../src/session/partition-storage/partition-thinking-index.js";

test("tool starts and results have separate references and unrelated events skip the thinking index", async () => {
  const scope = { sessionId: "session-1", parentSessionId: "" };
  const turnScopeId = "turn-1";
  const indexKey = partitionThinkingIndexKey(turnScopeId);
  const address = (collection, key) => JSON.stringify([collection, key]);
  const values = new Map([
    [
      address(PARTITION_LIFECYCLE_HEADER.collection, PARTITION_LIFECYCLE_HEADER.key),
      { outboxTail: 0 },
    ],
  ]);
  let indexReads = 0;
  let indexWrites = 0;
  const thinkingIndex = bindPartitionThinkingIndex({
    async get(collection, key) {
      indexReads += 1;
      return values.get(address(collection, key)) ?? null;
    },
    set(collection, key, value) {
      if (key === indexKey) indexWrites += 1;
      values.set(address(collection, key), value);
    },
  });
  const staged = {
    async get(collection, key) {
      return values.get(address(collection, key)) ?? null;
    },
    async entries(collection, keys) {
      return new Map(
        keys.map((key) => {
          const value = values.get(address(collection, key));
          return [key, value === undefined ? null : { mutation: { value }, owner: null }];
        }),
      );
    },
    set(collection, key, value) {
      values.set(address(collection, key), value);
    },
    async readVisibility(ids) {
      return new Map(ids.map((id) => [id, true]));
    },
  };
  async function admit(sequence, payload) {
    const eventId = `event-${sequence}`;
    const envelope = createEventEnvelope({
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
      schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
      identity: { eventId, eventType: "message_event", sessionId: scope.sessionId, turnScopeId },
      causality: {},
      ordering: { domain: "message-event", scopeId: "presentation-1", sequence },
      producer: { type: "agent", id: "test" },
      occurredAt: "2026-11-20T00:00:00.000Z",
      payload: { presentationMessageId: "presentation-1", dialogProcessId: "dialog-1", ...payload },
    });
    return preparePartitionAuthorityEvents(
      staged,
      [{ eventId, envelope, committedAt: envelope.occurredAt, deliveries: {} }],
      scope,
      { thinking: thinkingIndex, artifacts: { update: () => assert.fail("Not an artifact") } },
    );
  }
  const tool = { toolCallId: "call-1", tool: "read_file" };
  await admit(1, { ...tool, eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START, args: {} });
  assert.deepEqual(values.get(address("metadata", indexKey)), [
    { key: PARTITION_THINKING_TOOL_EVENT_KEY, eventId: "event-1", ordinal: 1 },
  ]);
  await admit(2, {
    ...tool,
    eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
    success: true,
    durationMs: 1,
    result: JSON.stringify({ ok: true }),
  });
  assert.deepEqual(values.get(address("metadata", indexKey)), [
    { key: PARTITION_THINKING_TOOL_EVENT_KEY, eventId: "event-1", ordinal: 1 },
    { key: PARTITION_THINKING_TOOL_EVENT_KEY, eventId: "event-2", ordinal: 2 },
  ]);
  assert.equal(indexWrites, 2);
  indexReads = 0;
  indexWrites = 0;
  for (let sequence = 3; sequence <= 62; sequence += 1)
    await admit(sequence, {
      eventType: MESSAGE_EVENT_TYPE.AUTHORITATIVE_FINAL_CONTENT,
      text: "message",
    });
  assert.equal(indexReads, 0);
  assert.equal(indexWrites, 0);
});

test("late messages enter the event window without resurrecting an evicted counterpart", async () => {
  const turnScopeId = "turn-1";
  const key = partitionThinkingIndexKey(turnScopeId);
  const entries = new Map();
  const index = bindPartitionThinkingIndex({
    get: (_collection, key) => entries.get(key) ?? null,
    set: (_collection, key, value) => entries.set(key, value),
  });
  function add(ordinal, eventType, toolCallId, removedThrough = 0) {
    return indexPartitionThinkingEvent(
      index,
      {
        eventId: `event-${ordinal}`,
        ordinal,
        envelope: {
          identity: { turnScopeId, eventId: `event-${ordinal}` },
          protocol: { family: EVENT_FAMILY.MESSAGE_TIMELINE },
          payload: { eventType, toolCallId, tool: "read_file" },
        },
      },
      ordinal === 1,
      removedThrough,
    );
  }
  const { TOOL_CALL_START, TOOL_CALL_END } = MESSAGE_EVENT_TYPE;
  await index.members(turnScopeId).initialize();
  await add(1, TOOL_CALL_END, "late");
  for (let ordinal = 2; ordinal <= THINKING_TOOL_EVENT_LIMIT + 1; ordinal += 1)
    await add(ordinal, TOOL_CALL_START, `other-${ordinal}`);
  assert.equal(await index.members(turnScopeId).count(), THINKING_TOOL_EVENT_LIMIT + 1);
  assert.equal(entries.get(key).length, THINKING_TOOL_EVENT_LIMIT);
  assert.equal(
    entries.get(key).some(({ eventId }) => eventId === "event-1"),
    false,
  );
  const nextOrdinal = THINKING_TOOL_EVENT_LIMIT + 2;
  await add(nextOrdinal, TOOL_CALL_START, "late");
  const start = {
    key: PARTITION_THINKING_TOOL_EVENT_KEY,
    eventId: `event-${nextOrdinal}`,
    ordinal: nextOrdinal,
  };
  assert.deepEqual(entries.get(key).at(-1), start);
  assert.equal(entries.get(key).length, THINKING_TOOL_EVENT_LIMIT);
  const retained = structuredClone(entries.get(key));
  await add(nextOrdinal - 1, TOOL_CALL_END, "late", nextOrdinal - 1);
  assert.deepEqual(entries.get(key), retained);

  entries.clear();
  entries.set(key, []);
  await index.members(turnScopeId).initialize();
  await add(nextOrdinal, TOOL_CALL_START, "late", nextOrdinal - 1);
  assert.deepEqual(entries.get(key), [start]);
  assert.equal(await index.members(turnScopeId).count(), 1);
});
