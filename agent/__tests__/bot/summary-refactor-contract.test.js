/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { summaryCheckpointResult } from "../helpers/summary-checkpoint-result.js";
import test from "node:test";
import assert from "node:assert/strict";

import { ModelMessageRuntimeHelpers } from "../../src/bot/session/model-message-runtime-helpers.js";
import { commitSummaryCheckpoint } from "../../src/bot/session/summary-checkpoint-committer.js";
import { filterForModelContext } from "@noobot/context-protocol/policy/message";
import { resolveModelFinalMessages as resolveMainModelFinalMessages } from "@noobot/context-protocol/policy/window";
import {
  appendContextMessage as appendMessage,
  pruneContextSummarizedIncremental as pruneSummarizedIncrementalMessages,
} from "@noobot/context-protocol/mutation/context";
import { createModelContext } from "@noobot/context-protocol/assembly/hook-context";
import {
  resolveContextMessageSummarized,
  writeContextMessageMetadata,
} from "@noobot/context-protocol/message/codec";
import * as mainFlowControl from "../../src/runtime/main-flow-control.js";
import { createSummaryCheckpointInstruction } from "@noobot/context-protocol/policy/main-flow-control";

function message(id, value = {}) {
  return { ...value, messageUid: id };
}

function contextMessage(id, native = {}, metadata = {}) {
  return writeContextMessageMetadata({ ...native }, { messageUid: id, ...metadata });
}

test("plugin runtime exposes no direct summarized-message mutation port", () => {
  assert.equal(new ModelMessageRuntimeHelpers().createMarkMessagesSummarized, undefined);
});

test("model input after memory release equals the pre-refactor full-memory model input", async () => {
  const fullMemory = [
    contextMessage(
      "m1",
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", function: { name: "read_file" } }],
      },
      { summarized: true },
    ),
    contextMessage(
      "m2",
      { role: "tool", content: "old", tool_call_id: "c1" },
      { summarized: true },
    ),
    contextMessage("m3", { role: "user", content: "keep" }),
    contextMessage("m4", { role: "assistant", content: "answer" }),
  ];
  const reducedMemory = fullMemory.filter((item) => !resolveContextMessageSummarized(item));

  assert.equal(reducedMemory.length, 2);

  assert.deepEqual(filterForModelContext(reducedMemory), filterForModelContext(fullMemory));
});

test("model input remains deeply equal to pre-refactor block filtering across two checkpoints", () => {
  const holder = createModelContext({
    messageBlocks: {
      system: [
        contextMessage(
          "s1",
          { role: "system", content: "current-system" },
          { summarized: true, noobotInternalMessageType: "system_context" },
        ),
      ],
      history: [
        contextMessage(
          "h1",
          { role: "user", content: "history-keep" },
          { dialogProcessId: "old-dialog", turnScopeId: "old-turn" },
        ),
        contextMessage(
          "h2",
          { role: "assistant", content: "history-drop" },
          { summarized: true, dialogProcessId: "old-dialog", turnScopeId: "old-turn" },
        ),
      ],
      incremental: [
        contextMessage("i1", { role: "user", content: "current-user" }),
        contextMessage(
          "i2",
          {
            role: "assistant",
            content: "",
            tool_calls: [{ id: "call-1", function: { name: "read_file" } }],
          },
          { summarized: true },
        ),
        contextMessage(
          "i3",
          { role: "tool", content: "old-result", tool_call_id: "call-1" },
          { summarized: true },
        ),
        contextMessage("i4", { role: "assistant", content: "first-tail" }),
      ],
    },
  });
  const resolve = () =>
    resolveMainModelFinalMessages({
      systemMessages: holder.messageBlocks.system,
      historyMessages: holder.messageBlocks.history,
      incrementalMessages: holder.messageBlocks.incremental,
    }).messages;

  const preRefactorFirst = structuredClone(resolve());
  pruneSummarizedIncrementalMessages(holder);
  assert.deepEqual(resolve(), preRefactorFirst);

  appendMessage(
    holder,
    contextMessage(
      "i5",
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call-2", function: { name: "search" } }],
      },
      { summarized: true },
    ),
    { block: "incremental" },
  );
  appendMessage(
    holder,
    contextMessage(
      "i6",
      { role: "tool", content: "second-old-result", tool_call_id: "call-2" },
      { summarized: true },
    ),
    { block: "incremental" },
  );
  appendMessage(
    holder,
    contextMessage(
      "i7",
      { role: "user", content: "latest-summary-relay" },
      { injectedMessage: true, injectedBy: "harness-plugin", injectedMessageType: "summary" },
    ),
    { block: "incremental" },
  );

  const preRefactorSecond = structuredClone(resolve());
  pruneSummarizedIncrementalMessages(holder);
  assert.deepEqual(resolve(), preRefactorSecond);
  assert.deepEqual(
    resolve().map((item) => item.content),
    ["current-system", "history-keep", "current-user", "first-tail", "latest-summary-relay"],
  );
});

test("staged checkpoints plus final tail equal the pre-refactor one-shot turn sequence", async () => {
  const persistedStages = [];
  const runtime = createTestRuntimeContext({});
  runtime.activeMessageContext = createModelContext({
    messageBlocks: { system: [], history: [], incremental: [] },
  });
  runtime.currentTurnMessages.push(message("m1", { role: "assistant", content: "M1" }));
  runtime.currentTurnMessages.push(message("m2", { role: "assistant", content: "M2" }));
  const persist = {
    prepareAgentMessages({ messages }) {
      return messages;
    },
  };
  let checkpointRevision = 0;
  const session = {
    async commitTurnSummaryCheckpoint(payload) {
      const { messages } = payload;
      persistedStages.push(...structuredClone(messages));
      checkpointRevision += 1;
      return summaryCheckpointResult(payload, {
        committed: true,
        markedCount: 1,
        checkpointRevision,
      });
    },
  };

  await commitSummaryCheckpoint({
    session,
    turnPersister: persist,
    runtime,
    userId: "u1",
    sessionId: "s1",
    dialogProcessId: "dp-1",
    turnScopeId: "turn-1",
    summaryCompletion: createSummaryCheckpointInstruction({
      source: "plugin.summary",
      summarizedMessageUids: ["m1"],
    }),
  });
  runtime.currentTurnMessages.push(message("m3", { role: "assistant", content: "M3" }));
  runtime.currentTurnMessages.push(message("m4", { role: "assistant", content: "M4" }));
  await commitSummaryCheckpoint({
    session,
    turnPersister: persist,
    runtime,
    userId: "u1",
    sessionId: "s1",
    dialogProcessId: "dp-1",
    turnScopeId: "turn-1",
    summaryCompletion: createSummaryCheckpointInstruction({
      source: "plugin.summary",
      summarizedMessageUids: ["m3"],
    }),
  });
  runtime.currentTurnMessages.push(message("m5", { role: "assistant", content: "M5" }));
  persistedStages.push(
    ...runtime.currentTurnMessages.readPendingChanges().entries.map((entry) => entry.message),
  );

  assert.deepEqual(
    persistedStages.map((item) => item.content),
    ["M1", "M2", "M3", "M4", "M5"],
  );
});

test("summary notifications use the existing main-flow command channel", () => {
  assert.equal(typeof mainFlowControl.requestMainFlowSummaryCheckpoint, "function");
  assert.equal(typeof mainFlowControl.peekMainFlowSummaryCheckpoint, "function");
  assert.equal(typeof mainFlowControl.acknowledgeMainFlowSummaryCheckpoint, "function");
  const runtime = createTestRuntimeContext({ systemRuntime: {} });

  mainFlowControl.requestMainFlowSummaryCheckpoint(runtime, {
    source: "agent.phase_summary",
    summarizedMessageUids: ["m1", "m2", "phase-prompt"],
  });

  assert.deepEqual(mainFlowControl.peekMainFlowSummaryCheckpoint(runtime), {
    action: "summary_checkpoint",
    source: "agent.phase_summary",
    summarizedMessageUids: ["m1", "m2", "phase-prompt"],
  });
  assert.equal(mainFlowControl.acknowledgeMainFlowSummaryCheckpoint(runtime), true);
  assert.equal(mainFlowControl.peekMainFlowSummaryCheckpoint(runtime), null);
});

test("summary checkpoint and phase-summary requests retain separate acknowledgements", () => {
  const runtime = createTestRuntimeContext({ systemRuntime: {} });
  mainFlowControl.requestMainFlowSummaryCheckpoint(runtime, {
    source: "plugin.summary",
    summarizedMessageUids: ["m1"],
  });
  mainFlowControl.requestMainFlowPhaseSummary(runtime, {
    source: "plugin.summary",
    prompt: "summarize",
    messageKeys: ["m1"],
    onCommitted: () => {},
  });

  assert.equal(mainFlowControl.peekMainFlowPhaseSummary(runtime)?.action, "phase_summary");
  assert.deepEqual(mainFlowControl.peekMainFlowSummaryCheckpoint(runtime), {
    action: "summary_checkpoint",
    source: "plugin.summary",
    summarizedMessageUids: ["m1"],
  });
  assert.equal(mainFlowControl.acknowledgeMainFlowSummaryCheckpoint(runtime), true);
  assert.equal(mainFlowControl.peekMainFlowPhaseSummary(runtime)?.action, "phase_summary");
});
