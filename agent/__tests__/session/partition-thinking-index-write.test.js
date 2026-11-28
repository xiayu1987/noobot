/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { partitionThinkingIndexKey } from "@noobot/session-protocol/partition-collections";
import { PARTITION_LIFECYCLE_HEADER } from "@noobot/session-protocol/partition-transaction";
import { preparePartitionAuthorityEvents } from "../../src/session/partition-storage/partition-artifact-events.js";

test("only thinking events access an existing thinking index; the first event initializes it", async () => {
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
  const staged = {
    async get(collection, key) {
      if (collection === "metadata" && key === indexKey) indexReads += 1;
      return values.get(address(collection, key)) ?? null;
    },
    async entries(collection, keys) {
      return new Map(
        keys.map((key) => {
          if (collection === "metadata" && key === indexKey) indexReads += 1;
          const value = values.get(address(collection, key));
          return [key, value === undefined ? null : { mutation: { value }, owner: null }];
        }),
      );
    },
    set(collection, key, value) {
      if (collection === "metadata" && key === indexKey) indexWrites += 1;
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
    );
  }
  const tool = {
    eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
    toolCallId: "call-1",
    tool: "read_file",
    args: {},
  };
  await admit(1, tool);
  assert.deepEqual(values.get(address("metadata", indexKey)), []);
  assert.equal(indexWrites, 1);
  indexReads = 0;
  indexWrites = 0;
  for (let sequence = 2; sequence <= 61; sequence += 1) await admit(sequence, tool);
  assert.equal(indexReads, 0, "tool history must not load or validate the thinking index");
  assert.equal(indexWrites, 0);
  await admit(62, {
    eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
    activityId: "analysis-1",
    activityKind: "main_model_analysis",
    text: "latest analysis",
  });
  assert.equal(indexWrites, 1);
  assert.deepEqual(values.get(address("metadata", indexKey)), [
    {
      key: JSON.stringify([MESSAGE_EVENT_TYPE.MODEL_ANALYSIS, "main_model_analysis"]),
      eventId: "event-62",
      ordinal: 62,
    },
  ]);
});
