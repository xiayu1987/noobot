/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { buildHistoryMessages } from "../../src/context/assembly/message-builder/history.js";
import { toLangChainToolCalls } from "../../src/models/adapters/langchain/context-message-adapter.js";
import {
  collectDialogScopedMessagesToSummarize,
  collectLatestCheckpointEvidenceMessageIndexes,
} from "@noobot/context-protocol/policy/summary";
import {
  FLOW_CONTROL_ROLE,
  createFlowControlContextPolicy,
  resolveContextMessageContextPolicy,
} from "@noobot/context-protocol/tool/context-policy";
import { projectSessionRecordToContextMessage } from "@noobot/context-protocol/message/session-projection";

const toContext = (records = []) =>
  records.map((record) => projectSessionRecordToContextMessage(record));

const checkpointEvidencePolicy = createFlowControlContextPolicy(
  FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE,
);

test("toLangChainToolCalls preserves canonical context policy for both tool-call shapes", () => {
  const calls = toLangChainToolCalls([
    {
      id: "direct",
      name: "task_check",
      args: { ok: true },
      contextPolicy: checkpointEvidencePolicy,
    },
    {
      id: "openai",
      function: { name: "task_check", arguments: '{"ok":true}' },
      contextPolicy: checkpointEvidencePolicy,
    },
  ]);

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].contextPolicy, checkpointEvidencePolicy);
  assert.deepEqual(calls[1].contextPolicy, checkpointEvidencePolicy);
});

test("restored task_check history remains checkpoint evidence after LangChain projection", () => {
  const history = buildHistoryMessages({
    effectiveHistoryMessages: toContext([
      {
        role: "assistant",
        content: "",
        messageUid: "sm_task_check_call",
        tool_calls: [
          {
            id: "task-check-1",
            function: { name: "task_check", arguments: '{"scope":"current"}' },
            contextPolicy: checkpointEvidencePolicy,
          },
        ],
      },
      {
        role: "tool",
        content: '{"ok":true}',
        messageUid: "sm_task_check_result",
        tool_call_id: "task-check-1",
      },
    ]),
  });

  assert.deepEqual(collectLatestCheckpointEvidenceMessageIndexes(history), new Set([0, 1]));
});

test("history associates tool results across message order without retaining orphan results", () => {
  const source = [
    { role: "tool", content: "result", messageUid: "result-1", tool_call_id: "call-1" },
    { role: "tool", content: "orphan", messageUid: "result-2", tool_call_id: "call-2" },
    {
      role: "assistant",
      content: "",
      messageUid: "assistant-1",
      tool_calls: [
        {
          id: "call-1",
          function: { name: "task_check", arguments: '{"scope":"current"}' },
          contextPolicy: checkpointEvidencePolicy,
        },
      ],
    },
  ];
  const [result, assistant, ...extra] = buildHistoryMessages({
    effectiveHistoryMessages: toContext(source),
  });

  assert.equal(result.tool_call_id, "call-1");
  assert.deepEqual(resolveContextMessageContextPolicy(result), checkpointEvidencePolicy);
  assert.deepEqual(assistant.tool_calls[0].args, { scope: "current" });
  assert.deepEqual(extra, []);
});

test("restored checkpoint tool results retain policy in history and close summary batches", () => {
  const boundaryPolicy = createFlowControlContextPolicy(FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE);
  const evidencePolicy = createFlowControlContextPolicy(FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE);
  const dialogProcessId = "dialog-1";
  const source = [
    { role: "user", content: "start", messageUid: "user-1", dialogProcessId },
    {
      role: "assistant",
      content: "",
      messageUid: "summary-call",
      dialogProcessId,
      tool_calls: [
        {
          id: "summary-1",
          name: "task_summary",
          args: {},
          contextPolicy: boundaryPolicy,
        },
      ],
    },
    {
      role: "tool",
      content: JSON.stringify({ toolName: "task_summary", ok: true }),
      messageUid: "summary-result",
      dialogProcessId,
      tool_call_id: "summary-1",
    },
    {
      role: "assistant",
      content: "",
      messageUid: "check-call",
      dialogProcessId,
      tool_calls: [
        {
          id: "check-1",
          name: "task_check",
          args: {},
          contextPolicy: evidencePolicy,
        },
      ],
    },
    {
      role: "tool",
      content: JSON.stringify({ toolName: "task_check", ok: true }),
      messageUid: "check-result",
      dialogProcessId,
      tool_call_id: "check-1",
    },
    { role: "assistant", content: "done", messageUid: "assistant-final", dialogProcessId },
  ];

  const history = buildHistoryMessages({ effectiveHistoryMessages: toContext(source) });
  assert.deepEqual(resolveContextMessageContextPolicy(history[2]), boundaryPolicy);
  assert.deepEqual(resolveContextMessageContextPolicy(history[4]), evidencePolicy);
  assert.deepEqual(
    collectDialogScopedMessagesToSummarize(history, {
      maxMessages: history.length,
      limitToProvidedMessagesOnly: true,
      retentionMessages: history,
    }),
    [],
  );
});
