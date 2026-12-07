/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { buildSessionDisplayProjection } from "../../src/session/session-summary-builders/session-display-summary.js";
import { SessionCrudService } from "../../src/session/services/session-crud-service.js";
import {
  createMessageCase,
  message,
  openTestMessages,
  prepare,
} from "./partition-session-messages.test-helpers.js";
import { canonicalToolTimelineItem } from "./session-repository-boundary.summaries.fixtures.js";

test("lightweight display skips timeline-only sources but preserves thinking membership and full projection", async (t) => {
  const { journal, sessionId } = await createMessageCase(t, { pageRecords: 2 });
  const messages = openTestMessages(journal, sessionId);
  const answer = message(sessionId, "answer");
  const hidden = {
    ...message(sessionId, "timeline-only"),
    presentationMessageId: answer.presentationMessageId,
    type: "tool_call",
    tool_calls: [
      { id: "call-1", type: "function", function: { name: "read_file", arguments: "{}" } },
    ],
    chatPresentation: false,
    toolTimeline: [
      canonicalToolTimelineItem({
        toolCallId: "call-1",
        tool: "read_file",
        args: { path: "example.txt" },
        call: { eventId: "call-event", sequence: 1 },
      }),
    ],
  };
  await messages.commit(await prepare(journal, messages, "seed", { messages: [hidden, answer] }));
  const readSlots = journal.readRecordSlots.bind(journal);
  let hiddenReads = 0;
  journal.readRecordSlots = async (query) => {
    const slots = await readSlots(query);
    for (const { mutation } of slots.values())
      if (mutation.collection === "messages" && mutation.key === hidden.messageUid)
        hiddenReads += 1;
    return slots;
  };
  await using reader = await openPartitionSessionReader({
    journal,
    sessionId,
    parentSessionId: "",
  });
  const light = await reader.readDisplayProjection({ includeThinkingTimeline: false });
  assert.equal(hiddenReads, 0);
  assert.equal(light.messages.length, 1);
  assert.equal(light.messages[0].hasThinkingDetails, true);
  assert.equal(Object.hasOwn(light.messages[0], "toolTimeline"), false);
  const full = await reader.readDisplayProjection({ includeThinkingTimeline: true });
  assert.ok(hiddenReads > 0);
  assert.equal(full.messages[0].toolTimeline.length, 1);
  const exported = await reader.exportSession();
  for (const [actual, includeThinkingTimeline] of [
    [light, false],
    [full, true],
  ]) {
    const expected = buildSessionDisplayProjection(exported, { includeThinkingTimeline });
    Object.assign(expected.messages[0], {
      sessionOrdinal: 2,
      thinkingDetailCount: 1,
      thinkingDetailGeneration: reader.generation,
    });
    assert.deepEqual(actual, expected);
  }
});

test("session detail requests lightweight projection while retaining the separate thinking-detail reader", async (t) => {
  const { journal, sessionId } = await createMessageCase(t);
  await using reader = await openPartitionSessionReader({
    journal,
    sessionId,
    parentSessionId: "",
  });
  const calls = [];
  const summary = { ...(await reader.readDisplayProjection()), generation: reader.generation };
  const service = new SessionCrudService({
    now: () => "2026-11-28T00:00:00.000Z",
    sessionRepo: {
      treePersistenceContext: () => "context",
      async readSessionDisplaySummary(userId, sessionId, options) {
        calls.push({ userId, sessionId, ...options });
        return summary;
      },
      async readSessionThinkingDetail(userId, sessionId, options) {
        return { userId, sessionId, ...options };
      },
    },
  });
  await service._readSessionDetailEntry("admin", { sessionId: "session" });
  assert.deepEqual(calls, [
    {
      userId: "admin",
      sessionId: "session",
      persistenceContext: "context",
      includeThinkingTimeline: false,
    },
  ]);
  const detail = await service.getSessionThinkingDetail({
    userId: "admin",
    sessionId: "session",
    turnScopeId: "turn",
    dialogProcessId: "dialog",
    cursor: null,
    limit: 1,
  });
  assert.equal(detail.sessionId, "session");
  assert.equal(detail.lookupKey.turnScopeId, "turn");
});
