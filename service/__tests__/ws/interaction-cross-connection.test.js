/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_COMMAND_RECEIPT_OUTCOME,
  createInteractionResponseCommand,
} from "@noobot/agent-transport-protocol";

import { createUserInteractionBridge } from "../../ws/chat-websocket/user-interaction-bridge.js";
import { writeServiceRuntimeEvent } from "../../services/session-runtime-event-writer.js";
import { createMessageQueryHandlers } from "../../ws/chat-websocket/message-query-handlers.js";
import { findPendingInteraction } from "../../ws/chat-websocket/pending-interaction-registry.js";
import { useProvisionedRuntimeEventsWorkspace } from "../runtime-events-root.test-helpers.js";

const OWNER = "user-cross";

useProvisionedRuntimeEventsWorkspace([OWNER], {
  [OWNER]: ["session-cross", "session-foreign", "session-abort"],
});

function responseCommand(sessionId, turnScopeId, requestId, response) {
  return createInteractionResponseCommand({
    identity: { sessionId, dialogProcessId: `dialog-${turnScopeId}`, turnScopeId },
    interaction: { requestId, response },
  });
}

function authority(sessionId, turnScopeId) {
  return {
    session: { userId: OWNER, sessionId, parentSessionId: "" },
    turn: { dialogProcessId: `dialog-${turnScopeId}`, turnScopeId },
    persistenceScope: null,
  };
}

function createOriginConnection() {
  const committed = [];
  const bridge = createUserInteractionBridge({
    ownerUserId: OWNER,
    writeRuntimeEvent: writeServiceRuntimeEvent,
    translateText: (key) => key,
    async commitInteractionRequest(request) {
      committed.push(request);
      return { identity: { eventId: `event-${committed.length}` } };
    },
  });
  return { ...bridge, committed };
}

async function waitForCommit(committed) {
  const deadline = Date.now() + 1000;
  while (!committed.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const requestId = committed[0]?.payload?.requestId;
  assert.ok(requestId, "interaction request was not committed");
  return requestId;
}

test("synchronous publication failure releases the registration and permits retry", async () => {
  const commits = [];
  const { userInteractionBridge } = createUserInteractionBridge({
    ownerUserId: OWNER,
    writeRuntimeEvent: writeServiceRuntimeEvent,
    translateText: (key) => key,
    commitInteractionRequest({ payload }) {
      commits.push(payload);
      if (commits.length === 1) throw new Error("publication failed");
      return Promise.resolve();
    },
  });
  const input = { interactionId: "retry", authority: authority("session-cross", "turn-cross") };
  await assert.rejects(userInteractionBridge.requestUserInteraction(input), /publication failed/);
  assert.equal(
    findPendingInteraction({ requestId: commits[0].requestId, ownerUserId: OWNER }),
    null,
  );
  const retry = userInteractionBridge.requestUserInteraction(input);
  findPendingInteraction({ requestId: commits[1].requestId, ownerUserId: OWNER }).resolve({
    ok: true,
  });
  assert.deepEqual(await retry, { ok: true });
});

test("a late publication failure cannot unregister a replacement interaction", async () => {
  const firstCommit = Promise.withResolvers();
  const commits = [];
  const { userInteractionBridge, rejectTurnInteractions } = createUserInteractionBridge({
    ownerUserId: OWNER,
    writeRuntimeEvent: writeServiceRuntimeEvent,
    translateText: (key) => key,
    async commitInteractionRequest({ payload }) {
      commits.push(payload);
      if (commits.length === 1) await firstCommit.promise;
    },
  });
  const input = { interactionId: "retry", authority: authority("session-cross", "turn-cross") };
  const first = userInteractionBridge.requestUserInteraction(input);
  const turn = { sessionId: "session-cross", turnScopeId: "turn-cross" };
  rejectTurnInteractions(turn, new Error("cancelled"));
  await assert.rejects(first, /cancelled/);
  const second = userInteractionBridge.requestUserInteraction(input);
  firstCommit.reject(new Error("late publication failure"));
  await new Promise((resolve) => setImmediate(resolve));
  const duplicate = userInteractionBridge.requestUserInteraction(input);
  for (const { requestId } of commits) {
    findPendingInteraction({ requestId, ownerUserId: OWNER })?.resolve({ confirmed: true });
  }
  await Promise.all([second, duplicate]);
  assert.equal(commits.length, 2);
  assert.equal(duplicate, second);
});

test("failed terminal publication cannot acknowledge a desktop approval", async () => {
  const receipts = [];
  let requestId;
  const { userInteractionBridge } = createUserInteractionBridge({
    ownerUserId: OWNER,
    writeRuntimeEvent: writeServiceRuntimeEvent,
    translateText: (key) => key,
    commitInteractionRequest({ payload }) {
      if (payload.lifecycle !== "pending") throw new Error("terminal failed");
      requestId = payload.requestId;
    },
  });
  const pending = userInteractionBridge.requestUserInteraction({
    interactionId: "terminal-error",
    authority: authority("session-cross", "turn-cross"),
    presentation: {
      signal: new AbortController().signal,
      present: () => assert.fail("already answered"),
    },
  });
  const { handleInteractionResponse } = createMessageQueryHandlers({
    state: {},
    authInfo: { userId: OWNER },
    canonicalRunOwnerId: OWNER,
    sendEvent: (event, data) => receipts.push(data),
    translateText: (key) => key,
    resolveBot: () => ({}),
  });
  const response = handleInteractionResponse(
    responseCommand("session-cross", "turn-cross", requestId, { confirmed: true }),
  );
  await Promise.all([
    assert.rejects(pending, /terminal failed/),
    assert.rejects(response, /terminal failed/),
  ]);
  assert.deepEqual(receipts, []);
});

test("a new connection answers an interaction registered by a detached connection", async () => {
  const origin = createOriginConnection();
  const pending = origin.userInteractionBridge.requestUserInteraction({
    interactionId: "cross-connection",
    authority: authority("session-cross", "turn-cross"),
    toolName: "user_interaction",
    content: "confirm?",
  });
  const requestId = await waitForCommit(origin.committed);

  const receipts = [];
  const { handleInteractionResponse } = createMessageQueryHandlers({
    state: {},
    authInfo: { userId: OWNER },
    sendEvent: (event, data) => receipts.push({ event, data }),
    translateText: (key) => key,
    resolveBot: () => ({}),
    canonicalRunOwnerId: OWNER,
  });
  handleInteractionResponse(responseCommand("session-cross", "wrong-turn", requestId, {}));
  assert.equal(receipts.pop().data.outcome, AGENT_COMMAND_RECEIPT_OUTCOME.FAILED);
  assert.ok(findPendingInteraction({ requestId, ownerUserId: OWNER }));
  await handleInteractionResponse(
    responseCommand("session-cross", "turn-cross", requestId, { value: "yes" }),
  );

  assert.deepEqual(await pending, { value: "yes" });
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].data.outcome, AGENT_COMMAND_RECEIPT_OUTCOME.COMPLETED);
  assert.equal(findPendingInteraction({ requestId, ownerUserId: OWNER }), null);
});

test("the same tool call ID in separate turns has independent requests and responses", async () => {
  const origin = createOriginConnection();
  const requests = ["turn-a", "turn-b"].map((turnScopeId) =>
    origin.userInteractionBridge.requestUserInteraction({
      interactionId: "same-call",
      authority: authority("session-cross", turnScopeId),
      content: "confirm?",
    }),
  );
  const ids = origin.committed.map(({ payload }) => payload.requestId);
  for (const requestId of ids) {
    findPendingInteraction({ requestId, ownerUserId: OWNER }).resolve({ requestId });
  }
  assert.deepEqual(
    await Promise.all(requests),
    ids.map((requestId) => ({ requestId })),
  );
  assert.equal(new Set(ids).size, 2);
});

test("another owner cannot answer the interaction", async () => {
  const origin = createOriginConnection();
  const pending = origin.userInteractionBridge.requestUserInteraction({
    interactionId: "foreign-owner",
    authority: authority("session-foreign", "turn-foreign"),
    toolName: "user_interaction",
  });
  const requestId = await waitForCommit(origin.committed);
  const receipts = [];
  const { handleInteractionResponse } = createMessageQueryHandlers({
    state: {},
    authInfo: { userId: "intruder" },
    sendEvent: (event, data) => receipts.push({ event, data }),
    translateText: (key) => key,
    resolveBot: () => ({}),
    canonicalRunOwnerId: "intruder",
  });
  handleInteractionResponse(responseCommand("session-foreign", "turn-foreign", requestId, {}));
  assert.equal(receipts.length, 1);
  assert.equal(JSON.stringify(receipts[0]).includes("interaction_not_found"), true);
  assert.ok(findPendingInteraction({ requestId, ownerUserId: OWNER }));
  origin.rejectTurnInteractions(
    { sessionId: "session-foreign", turnScopeId: "turn-foreign" },
    new Error("cleanup"),
  );
  await assert.rejects(pending, /cleanup/);
});

test("aborting a turn rejects only that turn's pending interactions", async () => {
  const origin = createOriginConnection();
  const aborted = origin.userInteractionBridge.requestUserInteraction({
    interactionId: "abort-target",
    authority: authority("session-abort", "turn-abort"),
    toolName: "user_interaction",
  });
  const abortedId = await waitForCommit(origin.committed);
  const survivor = createOriginConnection();
  const kept = survivor.userInteractionBridge.requestUserInteraction({
    interactionId: "abort-survivor",
    authority: authority("session-abort", "turn-other"),
    toolName: "user_interaction",
  });
  const keptId = await waitForCommit(survivor.committed);

  origin.rejectTurnInteractions(
    { sessionId: "session-abort", turnScopeId: "turn-abort" },
    new Error("socket closed"),
  );
  await assert.rejects(aborted, /socket closed/);
  assert.equal(findPendingInteraction({ requestId: abortedId, ownerUserId: OWNER }), null);
  const keptItem = findPendingInteraction({ requestId: keptId, ownerUserId: OWNER });
  assert.ok(keptItem);
  keptItem.resolve({ ok: true });
  assert.deepEqual(await kept, { ok: true });
});
