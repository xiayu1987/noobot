/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { directTransfer, TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import test from "node:test";
import assert from "node:assert/strict";

import { createCurrentTurnMessagesStore } from "../../../src/runtime/turn/current-turn-ledger.js";
import { initializeCurrentTurnMessageEventProjection } from "../../../src/events/current-turn-message-event-projection.js";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { MESSAGE_EVENT_WIRE_EVENT } from "@noobot/event-protocol/message-event";
import { reduceCanonicalToolTimeline } from "@noobot/event-protocol/tool-timeline";

function messageEvent(eventId, eventType, sequence, payload = {}) {
  return createEventEnvelope({
    family: EVENT_FAMILY.MESSAGE_TIMELINE,
    schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
    identity: {
      eventId,
      eventType: MESSAGE_EVENT_WIRE_EVENT,
      sessionId: "session-1",
      turnScopeId: "turn-1",
    },
    causality: {},
    ordering: { domain: "message-event", scopeId: "presentation-1", sequence },
    producer: { type: "agent", id: "agent-1" },
    occurredAt: `2026-09-05T03:39:0${sequence}.000Z`,
    payload: {
      eventType,
      presentationMessageId: "presentation-1",
      dialogProcessId: "dialog-1",
      modelMessageId: "model-message-1",
      ...payload,
    },
  });
}

test("message event projection locates its owner without reading the committed message prefix", async () => {
  const store = createCurrentTurnMessagesStore(
    Array.from({ length: 1024 }, (_, index) => ({
      messageUid: `old-${index}`,
      role: "assistant",
      modelMessageId: `old-model-${index}`,
    })),
  );
  store.push({ messageUid: "owner", role: "assistant", modelMessageId: "model-message-1" });
  store.readSnapshot = () => assert.fail("full message snapshot was read");
  store.updateWhere = () => assert.fail("full message collection was updated");
  let persisted = 0;
  const runtime = {
    currentTurnMessages: store,
    persistCurrentTurnMessages: async () => {
      persisted += 1;
    },
  };
  initializeCurrentTurnMessageEventProjection(runtime);
  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("activity-1", "model_analysis_delta", 1, { text: "analysis" }),
  );
  assert.equal(persisted, 1);
  assert.equal(store.readByUid("owner").activityTimeline.length, 1);
  assert.equal(store.readByUid("old-0").activityTimeline, undefined);
});

test("tool result transfer envelopes project onto the canonical assistant turn", async () => {
  const store = createCurrentTurnMessagesStore([
    {
      role: "assistant",
      modelMessageId: "model-message-1",
      messageUid: "assistant-1",
      toolTimeline: [],
    },
  ]);
  const runtime = {
    currentTurnMessages: store,
    systemRuntime: {},
    persistCurrentTurnMessages: async () => {},
  };
  initializeCurrentTurnMessageEventProjection(runtime);
  const transferEnvelope = directTransfer({
    transferId: "transfer-1",
    presentationMessageId: "presentation-1",
    identity: {
      sessionId: "session-1",
      turnScopeId: "turn-1",
      producer: { type: "tool", id: "call-1" },
    },
    direction: "output",
    content: "done",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
  });

  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("event-1", "tool_call_end", 1, {
      toolCallId: "call-1",
      result: "done",
      success: true,
      transferEnvelopes: [transferEnvelope],
    }),
  );
  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("event-2", "tool_call_end", 2, {
      toolCallId: "call-1",
      result: "done",
      success: true,
      transferEnvelopes: [transferEnvelope],
    }),
  );

  assert.deepEqual(store.toArray()[0].transferEnvelopes, [transferEnvelope]);
});

test("model analysis activity projects once and awaits its durable checkpoint", async () => {
  const store = createCurrentTurnMessagesStore([
    {
      role: "assistant",
      modelMessageId: "model-message-1",
      messageUid: "assistant-1",
      activityTimeline: [],
    },
  ]);
  let persisted = 0;
  const runtime = {
    currentTurnMessages: store,
    systemRuntime: {},
    persistCurrentTurnMessages: async () => {
      persisted += 1;
    },
  };
  initializeCurrentTurnMessageEventProjection(runtime);
  const envelope = messageEvent("activity-1", "model_analysis_delta", 1, {
    text: "先确认当前真实状态。",
  });

  await runtime.projectCurrentTurnMessageEvent(envelope);
  await runtime.projectCurrentTurnMessageEvent(envelope);

  assert.equal(persisted, 1);
  assert.equal(store.toArray()[0].activityTimeline.length, 1);
  assert.deepEqual(store.toArray()[0].activityTimeline[0], {
    eventId: "activity-1",
    eventType: "model_analysis_delta",
    text: "先确认当前真实状态。",
    activityKind: "",
    purpose: "",
    pluginFlow: "",
    chain: "",
    relayCorrelationId: "",
    sequence: 1,
    sequenceScopeId: "presentation-1",
    sequenceDomain: "message-event",
    authority: "authoritative",
    timestamp: "2026-09-05T03:39:01.000Z",
    sessionId: "session-1",
    dialogProcessId: "dialog-1",
    turnScopeId: "turn-1",
    presentationMessageId: "presentation-1",
  });
});

test("streamed activity deltas update the live projection and persist once on completion", async () => {
  const store = createCurrentTurnMessagesStore([
    {
      role: "assistant",
      modelMessageId: "model-message-1",
      messageUid: "assistant-1",
      activityTimeline: [],
    },
  ]);
  let persisted = 0;
  const runtime = {
    currentTurnMessages: store,
    systemRuntime: {},
    persistCurrentTurnMessages: async () => {
      persisted += 1;
    },
  };
  initializeCurrentTurnMessageEventProjection(runtime);
  const fragments = ["先确认", "当前", "真实状态。"];
  for (const [index, fragment] of fragments.entries()) {
    await runtime.projectCurrentTurnMessageEvent(
      messageEvent(`delta-${index + 1}`, "activity_delta", 0, {
        activityId: "activity-a",
        activityKind: "main_model_analysis",
        activityEventType: "model_analysis_delta",
        text: fragment,
      }),
    );
  }

  assert.equal(persisted, 0);
  assert.equal(store.toArray()[0].activityTimeline.length, 1);
  assert.equal(store.toArray()[0].activityTimeline[0].text, "先确认当前真实状态。");

  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("complete-1", "model_analysis_delta", 4, {
      activityId: "activity-a",
      text: "先确认当前真实状态。",
    }),
  );

  assert.equal(persisted, 1);
  assert.equal(store.toArray()[0].activityTimeline.length, 1);
  assert.equal(store.toArray()[0].activityTimeline[0].eventId, "complete-1");
  assert.equal(store.toArray()[0].activityTimeline[0].text, "先确认当前真实状态。");
});

test("a completed activity attaches to its own model message, not the latest assistant", async () => {
  const store = createCurrentTurnMessagesStore([
    {
      role: "assistant",
      modelMessageId: "model-message-1",
      messageUid: "assistant-1",
      activityTimeline: [],
    },
  ]);
  const runtime = {
    currentTurnMessages: store,
    systemRuntime: {},
    persistCurrentTurnMessages: async () => {},
  };
  initializeCurrentTurnMessageEventProjection(runtime);

  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("analysis-2", "model_analysis_delta", 1, {
      activityId: "activity-2",
      modelMessageId: "model-message-2",
      text: "第二次调用的分析。",
    }),
  );
  assert.deepEqual(store.toArray()[0].activityTimeline, []);

  const own = runtime.materializePendingCurrentTurnMessageEvents({
    modelMessageId: "model-message-2",
  });
  assert.equal(own.activityTimeline.length, 1);
  assert.equal(own.activityTimeline[0].text, "第二次调用的分析。");
});

test("pending tool batches preserve protocol reduction, ownership and independent indexes", async () => {
  const runtime = initializeCurrentTurnMessageEventProjection({
    currentTurnMessages: createCurrentTurnMessagesStore([]),
    persistCurrentTurnMessages: async () => assert.fail("pending events must not persist"),
  });
  const facts = [
    messageEvent("result-a", "tool_call_end", 1, {
      toolCallId: "call-a",
      result: "done",
      success: true,
    }),
    messageEvent("call-b", "tool_call_start", 2, { toolCallId: "call-b", args: { value: 2 } }),
    messageEvent("call-a", "tool_call_start", 3, { toolCallId: "call-a", args: { value: 1 } }),
    messageEvent("result-b", "tool_call_end", 4, {
      toolCallId: "call-b",
      result: "failed",
      success: false,
    }),
  ];
  const other = messageEvent("other-call", "tool_call_start", 5, {
    modelMessageId: "model-message-2",
    toolCallId: "call-a",
    args: { value: 3 },
  });
  for (const fact of [facts[0], other, ...facts.slice(1), facts[0]]) {
    await runtime.projectCurrentTurnMessageEvent(fact);
  }
  const first = runtime.materializePendingCurrentTurnMessageEvents({
    modelMessageId: "model-message-1",
  });
  assert.deepEqual(first.toolTimeline, facts.reduce(reduceCanonicalToolTimeline, []));
  assert.equal(first.toolTimeline.length, 2);
  assert.equal(first.toolTimeline[0].call.eventId, "call-a");
  assert.equal(first.toolTimeline[0].resultEvent.eventId, "result-a");
  assert.equal(first.toolTimeline[1].status, "failed");
  const snapshot = structuredClone(first);
  const second = runtime.materializePendingCurrentTurnMessageEvents({
    modelMessageId: "model-message-2",
  });
  assert.deepEqual(second.toolTimeline, reduceCanonicalToolTimeline([], other));
  assert.equal(second.toolTimeline.length, 1);
  assert.equal(second.toolTimeline[0].call.eventId, "other-call");
  assert.deepEqual(first, snapshot);
  assert.deepEqual(runtime.materializeUnownedCurrentTurnMessageEvents(), {
    activityTimeline: [],
    toolTimeline: [],
  });
});

test("pending materialization keeps events owned by another invocation pending", async () => {
  const store = createCurrentTurnMessagesStore([]);
  const runtime = {
    currentTurnMessages: store,
    systemRuntime: {},
    persistCurrentTurnMessages: async () => {},
  };
  initializeCurrentTurnMessageEventProjection(runtime);

  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("unowned-1", "thinking", 1, { modelMessageId: "", text: "调度前思考" }),
  );
  await runtime.projectCurrentTurnMessageEvent(
    messageEvent("owned-2", "model_analysis_delta", 2, {
      modelMessageId: "model-message-2",
      text: "第二次调用",
    }),
  );

  const first = runtime.materializePendingCurrentTurnMessageEvents({
    modelMessageId: "model-message-1",
  });
  assert.deepEqual(
    first.activityTimeline.map((item) => item.eventId),
    ["unowned-1"],
  );
  const second = runtime.materializePendingCurrentTurnMessageEvents({
    modelMessageId: "model-message-2",
  });
  assert.deepEqual(
    second.activityTimeline.map((item) => item.eventId),
    ["owned-2"],
  );
  assert.throws(
    () => runtime.materializePendingCurrentTurnMessageEvents(),
    /requires modelMessageId/,
  );
});
