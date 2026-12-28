/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { collectTaskCalls } from "../../src/session/partition-storage/partition-task-calls.js";

function task(turnScopeId) {
  return {
    taskId: turnScopeId,
    turnScopeId,
    sessionId: "session",
    dialogProcessId: "dialog",
    toolName: "execute_script",
    toolCallId: "call",
  };
}

function event(turnScopeId, ordinal, toolCallId = "call") {
  return {
    ordinal,
    envelope: {
      identity: { turnScopeId, sessionId: "session" },
      payload: {
        dialogProcessId: "dialog",
        tool: "execute_script",
        toolCallId,
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
        args: { ordinal },
      },
    },
  };
}

test("interleaved turns share one reverse scan and exclude invisible, removed and unrelated calls", async () => {
  const turns = [
    ["first", 8, 2],
    ["second", 7, 2],
    ["hidden", 6, 1],
    ["retired", 5, 0],
    ["wrong", 4, 1],
    ["absent", 0, 0],
  ];
  const ranges = new Map(
    turns.map(([turnScopeId, lastOrdinal, eventCount]) => [
      turnScopeId,
      { turnScopeId, lastOrdinal, eventCount, removedThrough: eventCount ? 0 : lastOrdinal },
    ]),
  );
  const unrelated = event("wrong", 4);
  unrelated.envelope.payload.dialogProcessId = "other";
  const events = [
    event("first", 1),
    event("second", 2),
    event("other", 3),
    unrelated,
    event("retired", 5),
    event("hidden", 6),
    event("second", 7, "another"),
    event("first", 8, "another"),
  ];
  const pages = [];
  const calls = await collectTaskCalls(
    turns.map(([id]) => task(id)),
    {
      limit: 3,
      readRanges(ids) {
        assert.ok(ids.length <= 3);
        return new Map(ids.map((id) => [id, id === "absent" ? null : ranges.get(id)]));
      },
      readPage(after, end) {
        pages.push([after, end]);
        return events.slice(after, end);
      },
      visible: (records) => records.filter((record) => record.ordinal !== 6),
    },
  );
  assert.deepEqual(pages, [
    [5, 8],
    [2, 5],
    [0, 2],
  ]);
  assert.deepEqual(
    calls,
    new Map([
      ["first", { ordinal: 1 }],
      ["second", { ordinal: 2 }],
    ]),
  );
});
