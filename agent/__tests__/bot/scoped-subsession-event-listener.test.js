/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assertTurnCommittedEventData } from "@noobot/session-protocol/turn-commit";
import { createExecutionEventListener } from "../../src/events/execution-listener.js";
import { createScopedSubSessionEventListener } from "../../src/bot/session/detached-subsession-runner.js";

test("nested execution relays preserve the originating turn and its persistence owner", async () => {
  const persisted = [];
  const received = [];
  const route = (sessionId, parentSessionId) => ({
    userId: "u1",
    sessionId,
    parentSessionId,
    dialogProcessId: `dialog-${sessionId}`,
    turnScopeId: `turn-${sessionId}`,
  });
  const listen = (identity, upstream) =>
    createExecutionEventListener({
      ...identity,
      upstream,
      persistenceScope: null,
      now: () => "2026-01-01T00:00:00.000Z",
      sessionManager: { appendExecutionLogs: async ({ records }) => persisted.push(...records) },
    });
  const root = listen(route("root", ""), {
    onEvent({ data }) {
      received.push(assertTurnCommittedEventData(data));
      return true;
    },
  });
  const workflow = route("workflow", "root");
  const node = listen(workflow, createScopedSubSessionEventListener(root, workflow));
  const mcp = route("mcp", "root");
  const child = listen(mcp, createScopedSubSessionEventListener(node, mcp));
  const data = {
    aggregateVersion: 1,
    userMessage: {
      ...mcp,
      messageUid: "message-1",
      userMessageId: "user-message-1",
      role: "user",
      content: "inspect",
      ts: "2026-01-01T00:00:00.000Z",
    },
  };
  const delivered = await child.onEvent({ event: "turn_committed", data });
  for (const listener of [root, node, child]) await listener.flush();
  assert.equal(delivered, true);
  assert.deepEqual(received, [{ ...data, ...mcp }]);
  assert.deepEqual(
    persisted.map((record) => record.sessionId),
    ["mcp"],
  );

  const invalid = { ...data, userMessage: { ...data.userMessage, sessionId: "other" } };
  assert.equal(await child.onEvent({ event: "turn_committed", data: invalid }), false);
  await assert.rejects(root.flush(), /user_message_session_mismatch/);
  for (const listener of [node, child]) {
    await assert.rejects(listener.flush(), { code: "EVENT_UPSTREAM_DELIVERY_FAILED" });
  }
});

test("createScopedSubSessionEventListener injects child session coordinates", () => {
  const received = [];
  const listener = createScopedSubSessionEventListener(
    { onEvent() {}, forwardEvent: (event) => received.push(event) },
    {
      userId: "u1",
      sessionId: "sub1",
      parentSessionId: "parent1",
      dialogProcessId: "dialog1",
      turnScopeId: "turn1",
    },
  );
  listener.onEvent({ type: "model_delta", data: { content: "x" } });
  assert.deepEqual(received[0].data, { content: "x" });
  assert.deepEqual(received[0].route, {
    userId: "u1",
    sessionId: "sub1",
    parentSessionId: "parent1",
    dialogProcessId: "dialog1",
    turnScopeId: "turn1",
  });
});

test("createScopedSubSessionEventListener returns null without a listener", () => {
  assert.equal(createScopedSubSessionEventListener(null, { sessionId: "sub1" }), null);
});

test("createScopedSubSessionEventListener rejects a persistence-owning listener without a forwarding port", () => {
  assert.throws(
    () => createScopedSubSessionEventListener({ onEvent() {} }, { sessionId: "sub1" }),
    /forwardEvent port/,
  );
});

test("createScopedSubSessionEventListener rejects non-object events", () => {
  const listener = createScopedSubSessionEventListener(
    { onEvent() {}, forwardEvent() {} },
    { sessionId: "sub1" },
  );
  assert.throws(() => listener.onEvent(null), /must be an object/);
});
