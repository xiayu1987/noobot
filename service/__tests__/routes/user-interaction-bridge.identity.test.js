/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { flushJsonLineBatches } from "@noobot/runtime-events";

import { SESSION_STORE_ERROR } from "@noobot/workspace-protocol/session-store";
import { createUserInteractionBridge } from "../../ws/chat-websocket/user-interaction-bridge.js";
import { findPendingInteraction } from "../../ws/chat-websocket/pending-interaction-registry.js";
import {
  persistSession,
  sessionDirPath,
  useProvisionedRuntimeEventsWorkspace,
} from "../runtime-events-root.test-helpers.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { writeServiceRuntimeEvent } from "../../services/session-runtime-event-writer.js";
import { createServiceBotAccess } from "../../services/service-bot-access.js";

let childSessionDir;

useProvisionedRuntimeEventsWorkspace(
  ["user-1"],
  { "user-1": ["session-1", "session-timeout", "session-timeout-short", "root-session"] },
  async (workspaceRoot) => {
    await persistSession(workspaceRoot, "user-1", {
      sessionId: "child-session",
      parentSessionId: "root-session",
      caller: SESSION_CALLER.USER,
    });
    const originalDir = await sessionDirPath(workspaceRoot, "user-1", "child-session");
    childSessionDir = path.join(workspaceRoot, "user-1/runtime/agent/session/child-session");
    await fs.mkdir(path.dirname(childSessionDir), { recursive: true });
    await fs.rename(originalDir, childSessionDir);
  },
);

const bridgePorts = { ownerUserId: "user-1", writeRuntimeEvent: writeServiceRuntimeEvent };

function pendingRequest(committedRequest) {
  return findPendingInteraction({
    requestId: committedRequest?.payload?.requestId,
    ownerUserId: bridgePorts.ownerUserId,
  });
}

function interactionAuthority(overrides = {}) {
  return {
    ...overrides,
    session: {
      userId: "user-1",
      sessionId: "session-1",
      parentSessionId: "",
      ...(overrides.session || {}),
    },
    turn: {
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-1",
      ...(overrides.turn || {}),
    },
    persistenceScope: overrides.persistenceScope || null,
  };
}

test("requires the interaction authority commit port at composition time", () => {
  assert.throws(
    () => createUserInteractionBridge({ ...bridgePorts }),
    /commitInteractionRequest is required/,
  );
});

test("rejects legacy flat identity instead of inferring authority from root run state", () => {
  let commitCount = 0;
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest() {
      commitCount += 1;
    },
    ...bridgePorts,
  });

  assert.throws(
    () =>
      userInteractionBridge.requestUserInteraction({
        interactionId: "legacy-flat-request",
        userId: "user-1",
        sessionId: "child-session",
        parentSessionId: "root-session",
        dialogProcessId: "child-dialog",
        turnScopeId: "child-turn",
        content: "confirm child action",
      }),
    /invalid user interaction authority/,
  );
  assert.equal(commitCount, 0);
});

test("same canonical interaction identity reuses one authority commit before and after resolution", async () => {
  const committedRequests = [];
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest(request) {
      committedRequests.push(request);
      return { identity: { eventId: `event-${committedRequests.length}` } };
    },
    translateText: (key) => key,
    ...bridgePorts,
  });
  const payload = {
    authority: interactionAuthority(),
    interactionId: "call_oJrviXV4EN69KefLLl2406DH",
    toolName: "user_interaction",
    content: "confirm?",
  };

  const first = userInteractionBridge.requestUserInteraction(payload);
  const duplicatePending = userInteractionBridge.requestUserInteraction(payload);
  assert.equal(first, duplicatePending);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(committedRequests.length, 1);
  const requestItem = pendingRequest(committedRequests[0]);
  assert.ok(requestItem);
  const requestId = requestItem.requestId;
  requestItem.resolve({ confirmed: true });
  assert.equal(pendingRequest(committedRequests[0]), null);
  assert.deepEqual(await first, { confirmed: true });

  const duplicateResolved = userInteractionBridge.requestUserInteraction(payload);
  assert.equal(duplicateResolved, first);
  assert.deepEqual(await duplicateResolved, { confirmed: true });
  assert.equal(committedRequests.length, 1);
  assert.equal(committedRequests[0]?.payload?.interactionId, payload.interactionId);
  assert.equal(committedRequests[0]?.payload?.requestId, requestId);
});

test("timeout publishes the canonical failed interaction lifecycle and rejects the request", async () => {
  const committedRequests = [];
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest(request) {
      committedRequests.push(request);
      return { identity: { eventId: `event-${committedRequests.length}` } };
    },
    translateText: () => "interaction timed out",
    ...bridgePorts,
    interactionTimeoutMs: 1,
  });

  const request = userInteractionBridge.requestUserInteraction({
    interactionId: "timeout-call",
    authority: interactionAuthority({
      session: { sessionId: "session-timeout" },
      turn: { dialogProcessId: "dialog-timeout", turnScopeId: "turn-timeout" },
    }),
    toolName: "user_interaction",
  });
  await assert.rejects(request, /interaction timed out/);
  assert.equal(pendingRequest(committedRequests[0]), null);
  assert.equal(committedRequests.length, 2);
  assert.equal(committedRequests[1].payload.lifecycle, "failed");
  assert.equal(committedRequests[1].payload.resolvedBy, "system");
  assert.equal(committedRequests[1].payload.interactionData.reason, "timeout");
});

test("explicit per-request timeoutMs overrides the bridge default when shorter", async () => {
  const committedRequests = [];
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest(request) {
      committedRequests.push(request);
      return { identity: { eventId: `event-${committedRequests.length}` } };
    },
    translateText: () => "interaction timed out",
    ...bridgePorts,
    interactionTimeoutMs: 60000,
  });

  const request = userInteractionBridge.requestUserInteraction({
    interactionId: "timeout-call-short",
    authority: interactionAuthority({
      session: { sessionId: "session-timeout-short" },
      turn: { dialogProcessId: "dialog-timeout-short", turnScopeId: "turn-timeout-short" },
    }),
    toolName: "user_interaction",
    content: "confirm?",
    timeoutMs: 1,
  });
  await assert.rejects(request, /interaction timed out/);
  assert.equal(committedRequests[0].payload.timeoutMs, 1);
  assert.equal(committedRequests[1].payload.timeoutMs, 1);
});

test("child interaction commits with its explicit scoped authority instead of root run state", async () => {
  const committedRequests = [];
  const persistenceScope = Object.freeze({
    scopeId: "agent:child-execution",
    parentSessionId: "root-session",
    relativeDir: "runtime/agent/session/child-session",
    allowedRoot: "runtime/agent/session",
  });
  const locations = [];
  const bot = {
    session: {
      async locateSessionScope(identity) {
        assert.equal(serviceBotAccess.getRetainedBot(), bot);
        locations.push(identity);
        return { sessionDir: childSessionDir };
      },
    },
  };
  const serviceBotAccess = createServiceBotAccess({ getBot: () => bot });
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest(request) {
      committedRequests.push(request);
      return { identity: { eventId: "event-child" } };
    },
    translateText: (key) => key,
    ...bridgePorts,
    writeRuntimeEvent: (event) => writeServiceRuntimeEvent(event, { serviceBotAccess }),
  });

  const request = userInteractionBridge.requestUserInteraction({
    authority: interactionAuthority({
      session: { sessionId: "child-session", parentSessionId: "root-session" },
      turn: { dialogProcessId: "child-dialog", turnScopeId: "child-turn" },
      persistenceScope,
    }),
    interactionId: "child-interaction",
    content: "confirm child action",
    toolName: "user_interaction",
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(committedRequests.length, 1);
  assert.equal(committedRequests[0].userId, "user-1");
  assert.deepEqual(committedRequests[0].persistenceScope, persistenceScope);
  assert.equal(committedRequests[0].payload.sessionId, "child-session");
  assert.equal(committedRequests[0].payload.parentSessionId, "root-session");
  assert.equal(committedRequests[0].payload.turnScopeId, "child-turn");

  const requestItem = pendingRequest(committedRequests[0]);
  assert.equal(requestItem.ownerUserId, "user-1");
  assert.equal(requestItem.sessionId, "child-session");
  assert.equal(requestItem.turnScopeId, "child-turn");
  requestItem.resolve({ confirmed: true });
  assert.deepEqual(await request, { confirmed: true });
  await flushJsonLineBatches();
  assert.equal(locations.length, 3);
  for (const identity of locations) {
    assert.deepEqual(identity, { userId: "user-1", sessionId: "child-session", persistenceScope });
  }
  const records = (
    await fs.readFile(path.join(childSessionDir, "events/interaction.jsonl"), "utf8")
  )
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(records.length, 3);
  for (const record of records) assert.deepEqual(record.persistenceScope, persistenceScope);
});

test("lifecycle write failures reject the request with the outcome first", async () => {
  const committedRequests = [];
  const { userInteractionBridge } = createUserInteractionBridge({
    async commitInteractionRequest(request) {
      committedRequests.push(request);
      return { identity: { eventId: "event-unprovisioned" } };
    },
    translateText: (key) => key,
    ownerUserId: "user-unprovisioned",
    writeRuntimeEvent: writeServiceRuntimeEvent,
  });
  const request = userInteractionBridge.requestUserInteraction({
    interactionId: "unprovisioned-call",
    authority: interactionAuthority({ session: { userId: "user-unprovisioned" } }),
    toolName: "user_interaction",
  });
  await new Promise((resolve) => setImmediate(resolve));
  findPendingInteraction({
    requestId: committedRequests[0].payload.requestId,
    ownerUserId: "user-unprovisioned",
  }).resolve({ confirmed: true });
  await assert.rejects(request, (error) => {
    assert.ok(error instanceof AggregateError);
    assert.ok(
      error.errors.every((item) => item.code === SESSION_STORE_ERROR.WORKSPACE_NOT_INITIALIZED),
    );
    return true;
  });
});
