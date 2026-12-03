/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { prepareCurrentUserTurn } from "../../../src/bot/execution/runner/current-user-turn.js";
import { createTestSessionRequiredFields } from "../../helpers/session-message-facts.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

function createInput(overrides = {}) {
  return {
    buildContextBuilder: () => ({ kind: "context-builder" }),
    normalizedMessage: "message with attachment",
    attachments: [{ name: "report.pdf" }],
    systemMessages: [],
    eventListener: null,
    userInteractionBridge: null,
    abortSignal: null,
    persistenceContext: null,
    runtimeIdentity: {
      userId: "u1",
      sessionId: "s1",
      parentSessionId: "",
      dialogProcessId: "dp1",
      turnScopeId: "t1",
      caller: SESSION_CALLER.USER,
    },
    userConfig: {},
    resolvedRunConfig: {},
    ...overrides,
  };
}

function committedUserMessage() {
  return {
    messageUid: "sm_1",
    userMessageId: "msg_1",
    role: "user",
    type: "message",
    content: "message with attachment",
    ts: "2026-01-01T00:00:00.000Z",
    userName: "u1",
    sessionId: "s1",
    parentSessionId: "",
    dialogProcessId: "dp1",
    parentDialogProcessId: "",
    turnScopeId: "t1",
    messageOrigin: "natural",
    attachments: [],
  };
}

test("attachment preprocessing failure consumes the already accepted user message", async () => {
  const calls = [];
  const userMessage = committedUserMessage();
  await assert.rejects(
    prepareCurrentUserTurn(
      createInput({
        turnAcceptance: {
          ...createTestSessionRequiredFields(),
          commandId: "command-1",
          sessionId: "s1",
          turnScopeId: "t1",
          dialogProcessId: "dp1",
          messageUid: "sm_1",
          aggregateVersion: 1,
          committedEventPublished: true,
        },
        assertReusedUserTurnIdentity: async () => {
          calls.push("assert");
          return { session: { sessionId: "s1" }, aggregateVersion: 1, userMessage };
        },
        prepareTurnInput: async () => {
          calls.push("prepare");
          throw new Error("attachment ingestion failed");
        },
        bindSessionTurnAttachments: async () => {
          calls.push("bind");
        },
      }),
    ),
    /attachment ingestion failed/,
  );

  assert.deepEqual(calls, ["assert", "prepare"]);
  assert.equal(userMessage.messageUid, "sm_1");
  assert.deepEqual(userMessage.attachments, []);
});

test("accepted user message binds canonical attachments before Context construction", async () => {
  const calls = [];
  const attachment = {
    attachmentId: "att_1",
    sessionId: "s1",
    attachmentSource: "user",
    name: "report.pdf",
    path: "/workspace/report.pdf",
  };
  const committed = committedUserMessage();
  const bound = { ...committed, attachments: [attachment] };
  const result = await prepareCurrentUserTurn(
    createInput({
      buildContextBuilder: (payload) => {
        calls.push("builder");
        assert.deepEqual(payload.userMessageAttachments, [attachment]);
        return { kind: "context-builder" };
      },
      turnAcceptance: {
        ...createTestSessionRequiredFields(),
        commandId: "command-1",
        sessionId: "s1",
        turnScopeId: "t1",
        dialogProcessId: "dp1",
        messageUid: "sm_1",
        aggregateVersion: 1,
        committedEventPublished: true,
      },
      assertReusedUserTurnIdentity: async () => {
        calls.push("assert");
        return { session: { sessionId: "s1" }, aggregateVersion: 1, userMessage: committed };
      },
      prepareTurnInput: async () => {
        calls.push("prepare");
        return { userMessageAttachments: [attachment] };
      },
      bindSessionTurnAttachments: async (payload) => {
        calls.push("bind");
        assert.equal(payload.messageUid, "sm_1");
        assert.equal(payload.expectedAggregateVersion, 1);
        return {
          messageUid: payload.messageUid,
          deduplicated: false,
          aggregateVersion: 2,
          attachments: [attachment],
        };
      },
    }),
  );

  assert.deepEqual(calls, ["assert", "prepare", "bind", "builder"]);
  assert.deepEqual(result.currentUserMessage, bound);
  assert.deepEqual(result.buildContextPayload.currentUserMessage, bound);
  assert.deepEqual(result.buildContextPayload.userMessageAttachments, [attachment]);
  assert.equal(result.buildContextPayload.runtimeIdentity.turnScopeId, "t1");
});

test("accepted turn identity mismatches stop before attachment ingestion and Context construction", async () => {
  for (const mismatch of ["sessionId", "turnScopeId", "dialogProcessId", "messageUid"]) {
    const calls = [];
    await assert.rejects(
      prepareCurrentUserTurn(
        createInput({
          turnAcceptance: {
            commandId: "command-1",
            sessionId: "s1",
            turnScopeId: "t1",
            dialogProcessId: "dp1",
            messageUid: "sm_1",
            aggregateVersion: 1,
            committedEventPublished: true,
            [mismatch]: "mismatch",
          },
          assertReusedUserTurnIdentity: async () => {
            calls.push("assert");
            return { userMessage: committedUserMessage() };
          },
          prepareTurnInput: async () => {
            calls.push("prepare");
          },
          buildContextBuilder: () => {
            calls.push("builder");
          },
        }),
      ),
      /does not match/,
    );
    assert.deepEqual(calls, mismatch === "messageUid" ? ["assert"] : []);
  }
});

test("reused user turn canonicalizes attachments once before Context construction", async () => {
  const calls = [];
  const attachment = {
    attachmentId: "att_1",
    sessionId: "s1",
    attachmentSource: "user",
    name: "report.pdf",
    path: "/workspace/report.pdf",
  };
  const userMessage = { ...committedUserMessage(), attachments: [attachment] };
  const result = await prepareCurrentUserTurn(
    createInput({
      attachments: [attachment],
      resolvedRunConfig: { reuseExistingUserTurn: true },
      buildContextBuilder: (payload) => {
        calls.push("builder");
        assert.deepEqual(payload.userMessageAttachments, [attachment]);
        return { kind: "context-builder" };
      },
      prepareTurnInput: async () => {
        calls.push("prepare");
        return { userMessageAttachments: [attachment] };
      },
      assertReusedUserTurnIdentity: async (payload) => {
        calls.push("assert");
        assert.deepEqual(payload.attachments, [attachment]);
        return { session: { sessionId: "s1" }, aggregateVersion: 3, userMessage };
      },
      bindSessionTurnAttachments: async () => {
        calls.push("bind");
      },
    }),
  );

  assert.deepEqual(calls, ["prepare", "assert", "builder"]);
  assert.deepEqual(result.buildContextPayload.contextBuilder, { kind: "context-builder" });
});
